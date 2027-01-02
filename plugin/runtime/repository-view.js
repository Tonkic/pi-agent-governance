"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.location = location;
exports.repositoryView = repositoryView;
const node_crypto_1 = require("node:crypto");
const promises_1 = require("node:fs/promises");
const node_os_1 = require("node:os");
const path = __importStar(require("node:path"));
const workspace_store_1 = require("./workspace-store");
const execution_1 = require("./execution");
const hash = (s) => (0, node_crypto_1.createHash)('sha256').update(s).digest('hex');
const canonical = (s) => process.platform === 'win32' ? path.resolve(s).toLowerCase() : path.resolve(s);
async function location(g) {
    const root = await (0, promises_1.realpath)(g.root), info = await (0, promises_1.stat)(root, { bigint: true });
    return `.pi-agent-governance/${hash(`${canonical(root)}:${info.dev}:${info.ino}`)}`;
}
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
// No setup(), remote URL lookup or scanning the user's archive directory. Both
// sides must be registered Git roots pointing back to the same common directory.
async function identity(git, root) {
    const marker = await (0, promises_1.lstat)(path.join(root, '.git'));
    if (!marker.isFile() && !marker.isDirectory())
        throw Error('Invalid Git marker');
    const result = await git.git(root, ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir']);
    const [top, common, ...rest] = result.replace(/\r?\n$/, '').split(/\r?\n/);
    if (rest.length || !common || canonical(top) !== canonical(root))
        throw Error('Unexpected Git root');
    return canonical(await (0, promises_1.realpath)(common));
}
async function members(root) {
    const git = new (require('./git').GitGovernance)(root);
    const common = await identity(git, root);
    const list = await git.git(root, ['worktree', 'list', '--porcelain', '-z']);
    const trees = list.split('\0\0').flatMap(row => {
        const [first, ...fields] = row.split('\0');
        if (!first.startsWith('worktree ') || fields.includes('bare') || fields.some(f => /^prunable(?: |$)/.test(f)))
            return [];
        const dir = first.slice(9);
        if (!path.isAbsolute(dir) || /[\x00-\x1f]/.test(dir))
            return [];
        const branch = fields.find(f => f.startsWith('branch refs/heads/'))?.slice('branch refs/heads/'.length);
        return [{ root: path.resolve(dir), label: branch || `${path.basename(dir)} (detached)` }];
    });
    const current = trees.find(t => canonical(t.root) === canonical(root));
    if (!current)
        throw Error('Unregistered Git root');
    return { git, common, current, trees };
}
// Projection only: never pass the combined project to transition(), persist it,
// use it for legacy session collection or charge another worktree's budget.
async function repositoryView(g, local, initialized, revision, includeReference = false) {
    const view = (0, execution_1.projectView)({ ...local, requirements: [...local.requirements], attempts: [...local.attempts],
        events: [...local.events], deliveries: [...local.deliveries] });
    const warnings = [], stamps = [revision];
    const worktrees = [];
    // Browser-only fallback: never assign peer nodes or fingerprints to the local project.
    let reference;
    const finish = () => ({ ...view, initialized: initialized || view.requirements.length > 0, localInitialized: initialized,
        ...(reference ? { reference } : {}), worktrees, warnings, revision, viewRevision: hash(JSON.stringify([stamps, worktrees, warnings])) });
    let repo;
    try {
        repo = await members(await (0, promises_1.realpath)(g.root));
    }
    catch (e) {
        if (e.code !== 'ENOENT')
            warnings.push('无法核实 Git 工作树，仅显示当前目录');
        return finish();
    }
    if (repo.trees.length < 2)
        return finish();
    worktrees.push({ key: 'local', workspace: repo.current.root, label: repo.current.label, local: true });
    const store = new workspace_store_1.WorkspaceStore((0, node_os_1.homedir)());
    const ids = (p) => [...p.requirements, ...p.tasks, ...p.attempts].map(x => x.id);
    const used = new Set(ids(local));
    let bytes = 0;
    for (const tree of repo.trees) {
        if (tree === repo.current)
            continue;
        try {
            if (canonical(await (0, promises_1.realpath)(tree.root)) !== canonical(tree.root))
                throw Error('Linked worktree');
            const peer = new workspace_store_1.WorkspaceStore(tree.root), dir = await location(peer);
            const file = dir + '/project.json';
            // No Git subprocess for inactive worktrees; never open their records until verified.
            await (0, promises_1.stat)(await store.safe(file));
            if (await identity(repo.git, tree.root) !== repo.common)
                throw Error('Unrelated worktree');
            const raw = await store.read(file);
            bytes += Buffer.byteLength(raw);
            if (bytes > 8 * 1024 * 1024) {
                warnings.push('跨工作树记录超过 8 MiB，部分进度未显示');
                break;
            }
            const p = JSON.parse(raw);
            if (p.legacy?.hash !== hash(await optional(peer, '.governance/board.json') ?? ''))
                throw Error('Legacy board changed');
            const source = (0, execution_1.projectView)(p), key = dir.slice(-8);
            const foreignIds = ids(p);
            if (new Set(foreignIds).size !== foreignIds.length || foreignIds.some(id => used.has(id)) || worktrees.some(t => t.key === key))
                throw Error('Duplicate project identity');
            const codes = new Map([...source.requirements, ...source.tasks].map(x => [x.code, `${x.code}@${key}`]));
            const tag = (x) => ({ ...x, code: codes.get(x.code), worktree: key });
            const events = source.events.map(e => ({ ...e, worktree: key, target: codes.get(String(e.target)) ?? e.target }));
            const requirements = source.requirements.map(tag), tasks = source.tasks.map(tag);
            if (!Array.isArray(source.deliveries))
                throw Error('Invalid deliveries');
            for (const id of foreignIds)
                used.add(id);
            worktrees.push({ key, workspace: tree.root, label: tree.label, local: false });
            stamps.push(hash(raw));
            view.requirements.push(...requirements);
            view.tasks.push(...tasks);
            view.events.push(...events);
            view.attempts.push(...source.attempts);
            view.deliveries.push(...source.deliveries);
            source.stages.forEach((layer, i) => (view.stages[i] ??= []).push(...layer));
            if (includeReference && !local.nodes.length && !reference && Array.isArray(source.nodes) && source.nodes.length) {
                try {
                    const nodes = (0, execution_1.architecture)(source.nodes);
                    reference = { key, label: tree.label, nodes };
                }
                catch {
                    warnings.push(`无法展示 ${tree.label} 的分层参考图`);
                }
            }
        }
        catch (e) {
            if (e.code !== 'ENOENT')
                warnings.push(`未能核实工作树 ${tree.label} 的工程档案，已跳过`);
        }
    }
    return finish();
}
