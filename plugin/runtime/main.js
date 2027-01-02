'use strict';
Object.defineProperty(exports, "__esModule", { value: true });
const { Governance } = require('./core');
const { localSession } = require('./operations');
const { resolve, isAbsolute } = require('node:path');
const { BrowserWorkbench } = require('./workbench');
const { workbenchTool, invokeWorkbench } = require('./workbench-tool');
const tool = require('./tool');
const completion = new (require('./pi-completion').PiCompletion)();
let completionHooked = false;
const command = { id: 'governance.open', keywords: ['forge', '智能体工坊', 'Super Agent', 'governance', '治理', '任务', 'browser', '浏览器'] };
let workbench = null;
let loaded = false;
let workspaceHooked = false;
let epoch = 0;
async function isChinese() {
    try {
        return /^zh/i.test((await pi.app?.getLocale()) || 'en');
    }
    catch {
        return false;
    }
}
async function bounded(promise) {
    let timer;
    try {
        return await Promise.race([promise, new Promise((_, reject) => {
                timer = setTimeout(() => reject(Error('Host context query timed out; no project fallback')), 10000);
            })]);
    }
    finally {
        clearTimeout(timer);
    }
}
async function workspaceRoot(context) {
    if (context !== undefined) {
        const id = context.sessionId;
        if (typeof id !== 'string' || !id || id.length > 200 || context.signal?.aborted)
            throw Error('Host did not supply a valid live calling session; no project fallback');
        if (!pi.desktop?.invoke || !pi.desktop?.listOperations ||
            !(await bounded(pi.desktop.listOperations())).some(row => row.id === 'session/get'))
            throw Error('Host session binding is unavailable or not granted; reconnect a supported host');
        const reply = await bounded(pi.desktop.invoke({ operation: 'session/get', args: [{ id, messageLimit: 1, contentLimit: 1 }] }));
        if (reply?.ok === false || reply?.success === false || reply?.isError)
            throw Error('Calling session could not be verified');
        const session = (reply?.result ?? reply)?.session;
        if (session?.id !== id || typeof session.projectPath !== 'string' || !isAbsolute(session.projectPath) || session.projectPath.includes('\0') ||
            !localSession(session, resolve(session.projectPath)) || context.signal?.aborted)
            throw Error('Calling session has no supported local project; no project fallback');
        return resolve(session.projectPath);
    }
    const workspace = await bounded(pi.workspace.get());
    if (typeof workspace?.path !== 'string' || !isAbsolute(workspace.path) || workspace.path.includes('\0'))
        throw Error((await isChinese()) ? '请先在宿主打开项目' : 'Open a project in the host first');
    return resolve(workspace.path);
}
async function execute(fn, context) {
    try {
        return { ok: true, result: await fn(await workspaceRoot(context)) };
    }
    catch (error) {
        return { ok: false, error: error.message };
    }
}
async function uiAction(args, context, expected) {
    const owner = epoch;
    return execute(async (root) => {
        if (expected && (expected.workspace !== root || expected.epoch !== owner))
            throw Error('Project changed; refresh');
        if (!loaded || !workbench)
            throw Error('Browser workbench is unavailable');
        if (args?.action === 'open' && !workspaceHooked)
            throw Error('Host workspace lifecycle events are unavailable; browser startup refused');
        const current = async () => {
            const same = (await workspaceRoot(context)) === root;
            return loaded && owner === epoch && same;
        };
        return invokeWorkbench(workbench, root, args, current);
    }, context);
}
async function workspaceChanged() {
    // Revoke the previous capability instead of ever redirecting it to another project.
    epoch++;
    completion.reset();
    await workbench?.close();
}
async function onLoad() {
    if (loaded)
        return;
    loaded = true;
    epoch++;
    workbench = new BrowserWorkbench({
        assetRoot: resolve(__dirname, '..'), webAssetsRoot: resolve(__dirname, 'web'),
        openExternal: async (url) => {
            if (!pi.shell?.openExternal)
                throw Error('shell.openExternal is unavailable or not granted');
            await pi.shell.openExternal(url);
        }
    });
    try {
        if (pi.events?.on && pi.events?.off) {
            await pi.events.on('workspace:changed', workspaceChanged);
            try {
                await pi.events.on('session:turnEnded', completion.ended);
                completionHooked = true;
            }
            catch {
                completionHooked = false;
            } // Old hosts keep SessionTask.wait.
            workspaceHooked = true;
        }
        await pi.agent.registerTool({ ...tool,
            execute: (args, context) => {
                const owner = epoch;
                return execute(async (root) => {
                    const g = new Governance(root);
                    if (args?.action !== 'engineering' || args.operation !== 'collect')
                        return g.run(args);
                    const current = () => loaded && workspaceHooked && completionHooked && owner === epoch;
                    if (!current() || !(await bounded(pi.desktop.listOperations())).some(op => op.id === 'session/collaboration/result'))
                        throw Error('PI event collection unavailable; use one exact SessionTask.wait');
                    return completion.collect(g, args, context, pi.desktop, current, () => workspaceRoot(context));
                }, context ?? {});
            } });
        await pi.agent.registerTool({ ...workbenchTool,
            execute: (args, context) => uiAction(args, context ?? {}) });
        await pi.commands.register({ ...command,
            title: (await isChinese()) ? '智能体工坊：打开浏览器工作台' : 'Agent Forge: Open browser workbench',
            run: async () => {
                const reply = await uiAction({ action: 'open', confirmed: true });
                if (!reply.ok)
                    throw Error(reply.error);
                return reply.result;
            }
        });
    }
    catch (error) {
        await onUnload().catch(() => { });
        throw error;
    }
}
async function onUnload() {
    loaded = false;
    epoch++;
    completion.reset();
    const owned = workbench;
    workbench = null;
    const disposal = owned?.dispose();
    try {
        const cleanup = [() => pi.agent.unregisterTool(tool.name), () => pi.agent.unregisterTool(workbenchTool.name), () => pi.commands.unregister(command.id)];
        if (workspaceHooked)
            cleanup.push(async () => { await pi.events.off('workspace:changed', workspaceChanged); });
        workspaceHooked = false;
        if (completionHooked)
            cleanup.push(async () => { await pi.events.off('session:turnEnded', completion.ended); });
        completionHooked = false;
        const settled = await Promise.allSettled(cleanup.map(fn => Promise.resolve().then(fn)));
        const failed = settled.find(row => row.status === 'rejected');
        if (failed)
            throw failed.reason;
    }
    finally {
        await disposal;
    }
}
module.exports = { onLoad, onUnload, onPanelInvoke: require('./entry-bridge').entryBridge(uiAction, async () => ({ workspace: await workspaceRoot(), epoch })) };
