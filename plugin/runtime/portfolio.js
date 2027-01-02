"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.location = void 0;
exports.migrated = migrated;
exports.portfolio = portfolio;
exports.runEngineering = runEngineering;
const node_crypto_1 = require("node:crypto");
const promises_1 = require("node:fs/promises");
const repository_view_1 = require("./repository-view");
Object.defineProperty(exports, "location", { enumerable: true, get: function () { return repository_view_1.location; } });
const node_os_1 = require("node:os");
const workspace_store_1 = require("./workspace-store");
const execution_1 = require("./execution");
const session_adapter_1 = require("./session-adapter");
const knowledge_1 = require("./knowledge");
const hash = (s) => (0, node_crypto_1.createHash)('sha256').update(s).digest('hex');
const local = () => new workspace_store_1.WorkspaceStore((0, node_os_1.homedir)());
async function optional(store, file) {
    try {
        return await store.read(file);
    }
    catch (e) {
        if (e.code !== 'ENOENT')
            throw e;
        return null;
    }
}
async function read(g) {
    const dir = await (0, repository_view_1.location)(g), file = dir + '/project.json', store = local();
    const raw = await optional(store, file), board = await optional(g, '.governance/board.json');
    const p = raw === null ? (0, execution_1.empty)() : JSON.parse(raw);
    if (raw !== null && (!p.legacy || hash(board ?? '') !== p.legacy.hash))
        throw Error('Legacy board changed after migration; reconcile before continuing');
    const revision = (data) => hash(JSON.stringify([dir, g.expected, board, data]));
    return { p, raw, board, dir, file, store, revision };
}
async function migrated(g) { return (await read(g)).raw !== null; }
// Caller holds the current worktree lock. Peers are read-only atomic snapshots.
async function portfolio(g, checkSources = false) {
    const { p, raw, revision } = await read(g);
    const view = await (0, repository_view_1.repositoryView)(g, p, raw !== null, revision(raw), true);
    if (!view.initialized)
        return null;
    const stale = [];
    if (checkSources)
        for (const [file, expected] of Object.entries(p['fingerprints'] ?? {})) {
            try {
                if (hash(await g.read(file)) !== expected)
                    stale.push(file);
            }
            catch {
                stale.push(file);
            }
        }
    return { ...view, sourcesChecked: checkSources, stale };
}
function brief(view) {
    const { ready, recovery, tasks } = view;
    return { ready, recovery, requirements: view.requirements.map(({ code, title, status }) => ({ code, title, status })),
        tasks: tasks.filter(t => !['accepted', 'cancelled'].includes(t.status)).map(t => ({ code: t.code, version: t.version, status: t.status, current: t.current, reason: t.reason })) };
}
async function runEngineering(g, command, collection) {
    const op = command.operation, input = command.input ?? {};
    if (op === 'knowledge')
        return { documents: (await (0, knowledge_1.knowledge)(g.root))(input.files) };
    if (op === 'collect' && !collection)
        throw Error('collect needs an authenticated PI tool invocation');
    const execute = async () => {
        const { p, raw, board, dir, file, store, revision } = await read(g);
        if (op === 'snapshot') {
            if (input.localOnly === true)
                return { ...(input.compact ? brief((0, execution_1.projectView)(p)) : (0, execution_1.projectView)(p)), initialized: raw !== null, revision: revision(raw) };
            const view = await (0, repository_view_1.repositoryView)(g, p, raw !== null, revision(raw));
            if (input.compact !== true)
                return view;
            const { initialized, localInitialized, worktrees, warnings, viewRevision } = view;
            return { ...brief(view), initialized, localInitialized, worktrees, warnings, viewRevision, revision: view.revision };
        }
        if (command.expectedRevision !== revision(raw))
            throw Error('Stale engineering revision');
        if (raw === null && op !== 'plan')
            throw Error('Start with a plan');
        const state = g.expected === undefined ? null : await g.state();
        if (state?.status === 'idle' && op === 'reserve' && p.tasks.find(t => t.code === input.task || t.id === input.task)?.writes.length)
            throw Error('No authorized write scope');
        if (raw === null) {
            const legacy = new (require('./project').ProjectData)(g).board(board);
            p.legacy = { hash: hash(board ?? ''), items: legacy.items };
        }
        const scope = state && state.status !== 'idle' ? state.scope : undefined;
        const requirement = op === 'deliver' ? p.requirements.find(r => r.code === input.requirement) : undefined;
        const tasks = requirement ? p.tasks.filter(t => t.requirement === requirement.id) : [];
        const commits = p.attempts.filter(a => a.status === 'accepted' && a.commit && tasks.some(t => t.current === a.id));
        const gitWrites = tasks.some(t => t.writes.length) && await (0, promises_1.stat)(require('node:path').join(g.root, '.git')).then(() => true, e => {
            if (e.code === 'ENOENT')
                return false;
            throw e;
        });
        if (op === 'deliver' && (input.gitTaskId || input.commit || commits.length || gitWrites)) {
            const report = await g.run({ action: 'git_status' });
            const entry = report.tasks.find(t => t.id === input.gitTaskId && t.worktree === g.root);
            if (!entry || entry.role !== 'coordinator' || entry.dirty || entry.mergeInProgress || !entry.verificationValid || entry.head !== input.commit || entry.verification?.head !== entry.head)
                throw Error('Delivery needs verified, clean coordinator HEAD');
            const git = new (require('./git').GitGovernance)(g.root);
            for (const a of commits)
                await git.git(g.root, ['merge-base', '--is-ancestor', a.commit, entry.head]);
            if (typeof input.evidence !== 'string' || !input.evidence.trim())
                throw Error('Final verification evidence required');
            input.evidence += ' · ' + entry.verification.evidence;
        }
        const lookup = ['advance', 'reserve'].includes(op) ? await (0, knowledge_1.knowledge)(g.root) : null;
        const route = (task) => lookup && task ? lookup([...(task.inputs ?? []), ...task.writes].slice(0, 200)) : [];
        let receipt;
        if (collection) {
            const collected = [], unavailable = [...collection.unavailable];
            for (const row of collection.receipts) {
                const a = p.attempts.find(a => a.sessionId === row.worker.sessionId && a.messageId === row.worker.messageId);
                if (!a)
                    throw Error('Unknown receipt');
                // A bad report cannot partially update its attempt or starve its peers.
                const draft = structuredClone(p);
                try {
                    (0, session_adapter_1.receive)(draft, row, g.root);
                    Object.assign(p, draft);
                    collected.push(a.id);
                }
                catch {
                    unavailable.push(a.id);
                }
            }
            receipt = { collected, unavailable, reason: collection.reason };
        }
        else if (op === 'advance')
            receipt = (0, session_adapter_1.advance)(p, input, g.root, scope, route);
        else if (op === 'receive')
            receipt = (0, session_adapter_1.receive)(p, input, g.root);
        else
            receipt = (0, execution_1.transition)(p, op, input, g.root, scope, route(p.tasks.find(t => t.code === input.task || t.id === input.task)));
        if (op === 'architecture') {
            const files = [...new Set(p.nodes.filter(n => n.kind === 'actual').flatMap(n => n.files))];
            const fingerprints = Object.create(null);
            for (const f of files)
                fingerprints[f] = hash(await g.read(f));
            p['fingerprints'] = fingerprints;
        }
        const localView = (0, execution_1.projectView)(p), view = input.compact === true ? brief(localView) : localView, data = JSON.stringify(p);
        if (Buffer.byteLength(data) > 1024 * 1024)
            throw Error('Engineering record exceeds 1 MiB; preserve original');
        if (raw === null)
            for (const [name, bytes] of [['board', board], ['state', g.expected]]) {
                if (bytes == null)
                    continue;
                const backup = `${dir}/${name}-${hash(bytes)}.bak`;
                if (await optional(store, backup) === null)
                    await store.write(backup, bytes, true);
                if (await store.read(backup) !== bytes)
                    throw Error('Backup mismatch');
            }
        if ((await optional(g, 'STATE.json')) !== (g.expected ?? null) || (await optional(g, '.governance/board.json')) !== board || (await optional(store, file)) !== raw)
            throw Error('Inputs changed during transaction');
        if (collection && !collection.valid())
            throw Error('Collection aborted');
        if (data !== raw)
            await store.write(file, data);
        if (collection)
            return { ...receipt, revision: revision(data), ready: view.ready, recovery: view.recovery,
                reports: p.attempts.filter(a => receipt.collected.includes(a.id)).map(({ input, ...a }) => ({ ...a, code: p.tasks.find(t => t.id === a.task)?.code })) };
        return { ...view, ...receipt, initialized: true, revision: revision(data) };
    };
    return op === 'snapshot' ? g.query(execute) : g.locked(execute);
}
