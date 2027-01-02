'use strict';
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
exports.Governance = exports.route = void 0;
const workspace_store_1 = require("./workspace-store");
const fs = __importStar(require("node:fs/promises"));
const path = __importStar(require("node:path"));
const governance_contract_1 = require("./governance-contract");
const task_state_1 = require("./task-state");
Object.defineProperty(exports, "route", { enumerable: true, get: function () { return task_state_1.route; } });
class Governance extends workspace_store_1.WorkspaceStore {
    async state() {
        return (0, task_state_1.parseState)(await this.read('STATE.json'));
    }
    async save(s) {
        if (this.expected !== undefined && (await this.read('STATE.json')) !== this.expected)
            throw Error('STATE changed externally; reload before retrying');
        await this.write('STATE.json', JSON.stringify(s, null, 2) + '\n');
        this.expected = await this.read('STATE.json');
        return s;
    }
    async init() {
        const templates = {
            'AGENTS.md': '# Agent workflow\n\n' +
                'Read STATE.json and README.md before work. Resume the active task or start its approved ' +
                'followUp; otherwise wait for human direction.\n' +
                'STATE records repository scope and intent. Use engineering for task progress; consult llmdoc/ when present.\n' +
                'Read further docs or relevant source only as needed; no mandatory layer traversal.\n' +
                'Run checks, update necessary usage docs, verify, then close with a knowledge summary.\n' +
                'Docs contain purpose and usage only. Notes and temporary findings are optional.\n' +
                'Re-read state before writing; human changes invalidate old verification. ' +
                'Never overwrite new human intent.\n' +
                'Use isolated branches unless authorized for coordinator-only directMain on clean main. Use git_status to resume, git_create to allocate ' +
                'a worktree before assigning a writing delegate; explicitly set its working directory and ' +
                'allowed paths. Read-only delegates need no branch.\n' +
                'Review git_diff, git_commit, then test and git_verify the exact commit. Integrate verified ' +
                'workers into the managed coordinator only; test the combined result again. ' +
                'Main merge/push requires human approval. Never stash/reset user changes automatically.\n',
            'README.md': '# Project\n\n## Purpose\nDescribe what this project does.\n\n## Usage\nDescribe how to use it.\n',
            'STATE.json': JSON.stringify((0, task_state_1.idle)(), null, 2) + '\n'
        };
        const created = [], preserved = [];
        for (const [p, text] of Object.entries(templates)) {
            try {
                await this.write(p, text, true);
                created.push(p);
            }
            catch (e) {
                if (e.code !== 'EEXIST')
                    throw e;
                preserved.push(p);
            }
        }
        return {
            created,
            preserved,
            instruction: 'If AGENTS.md already existed, manually merge the workflow from plugin documentation.'
        };
    }
    async start(a) {
        const next = (0, task_state_1.begin)(await this.state(), a);
        const base = next.change;
        try {
            await fs.access(await this.safe(`changes/archive/${next.task}`));
            throw Error('Task id already archived');
        }
        catch (e) {
            if (e.code !== 'ENOENT')
                throw e;
        }
        await fs.mkdir(path.dirname(await this.safe(base)), { recursive: true });
        await fs.mkdir(await this.safe(base));
        return this.save(next);
    }
    async fingerprints(files) {
        if (!Array.isArray(files) || !files.length || files.length > 100)
            throw Error('Provide 1–100 changed files');
        const result = Object.create(null);
        for (const p of files) {
            // STATE changes during the workflow; it must not invalidate its own evidence.
            if (p === 'STATE.json' || p.startsWith('changes/'))
                throw Error('Evidence must reference project files, not workflow state');
            result[p] = (0, task_state_1.hash)(await this.read(p));
        }
        return result;
    }
    async budgets(files) {
        for (const p of files) {
            const max = p === 'AGENTS.md'
                ? 60
                : p === 'README.md'
                    ? 150
                    : p === 'docs/overview.md'
                        ? 100
                        : p === 'docs/architecture.md' || p === 'docs/reference/architecture.md'
                            ? 200
                            : p.startsWith('docs/') || p.startsWith('llmdoc/')
                                ? 100
                                : null;
            if (max && (await this.read(p)).trimEnd().split('\n').length > max)
                throw Error(`${p} exceeds ${max} line budget`);
        }
    }
    progress(a, s) {
        return this.save((0, task_state_1.progress)(s, a));
    }
    async context(a, s) {
        const index = governance_contract_1.layers.indexOf(a.layer);
        if (index < 0)
            throw Error('Unknown context layer');
        if (a.layer !== 'docs')
            (0, task_state_1.requireText)(a.reason, 'uncertainty reason');
        if (!Array.isArray(a.files) || !a.files.length || a.files.length > 10)
            throw Error('Provide 1–10 context files');
        const contents = Object.create(null);
        let size = 0;
        for (const p of a.files) {
            if (index < 2 && !(p.startsWith('docs/') || /^llmdoc\/(?:[^/]+\/)?[^/]+\.mdx$/.test(p) || p === 'AGENTS.md' || p === 'README.md'))
                throw Error('Docs/contracts must come from README.md, docs/ or AGENTS.md or llmdoc topics');
            if (index === 2 && !p.startsWith('notes/'))
                throw Error('Notes must come from notes/');
            contents[p] = await this.read(p);
            size += contents[p].length;
            if (size > 40000)
                throw Error('Context exceeds 40000 characters; narrow the selection');
        }
        const updated = { ...s, layer: a.layer, contextFiles: [...new Set([...(s.contextFiles || []), ...a.files])] };
        const changed = updated.verification && updated.verification.intentHash !== (0, task_state_1.intentHash)(updated);
        const state = await this.save(changed ? (0, task_state_1.invalidate)(updated) : updated);
        return { state, contents };
    }
    async verify(a, s) {
        (0, task_state_1.requireText)(a.evidence, 'verification evidence');
        (0, task_state_1.requireText)(a.diffReview, 'diff review');
        if (a.passed !== true ||
            !Array.isArray(a.accepted) ||
            s.criteria.some((_, i) => a.accepted[i] !== true) ||
            a.accepted.length !== s.criteria.length)
            throw Error('All checks and acceptance criteria must pass');
        if (s.blocked.length)
            throw Error('Resolve blockers first');
        await this.budgets(a.files || []);
        const files = [
            ...new Set([
                ...(a.files || []),
                ...(s.contextFiles || []).filter((p) => p !== 'STATE.json' && !p.startsWith('changes/'))
            ])
        ];
        for (const p of ['README.md', 'AGENTS.md']) {
            try {
                await this.read(p);
                if (!files.includes(p))
                    files.push(p);
            }
            catch (e) {
                if (e.code !== 'ENOENT')
                    throw e;
            }
        }
        if (!a.files?.length)
            throw Error('Provide changed files');
        await this.budgets(files);
        s.verification = {
            evidence: a.evidence,
            diffReview: a.diffReview,
            intentHash: (0, task_state_1.intentHash)(s),
            fingerprints: await this.fingerprints(files),
            at: new Date().toISOString()
        };
        s.status = 'verified';
        delete s.gate;
        return this.save(s);
    }
    async gate(a, s) {
        if (s.status !== 'verified')
            throw Error('Verify before knowledge gate');
        (0, task_state_1.requireText)(a.delta, 'verified delta');
        const decisions = {};
        for (const key of governance_contract_1.decisionKeys) {
            const d = a.decisions?.[key];
            if (!d || typeof d.changed !== 'boolean')
                throw Error(`Gate decision required: ${key}`);
            (0, task_state_1.requireText)(d.reason, `${key} reason`);
            if (d.changed) {
                const prefix = ['pitfall', 'decision'].includes(key) ? 'notes/' : 'docs/';
                if (typeof d.path !== 'string' ||
                    !(d.path.startsWith(prefix) || (prefix === 'docs/' && (d.path === 'README.md' || /^llmdoc\/(?:[^/]+\/)?[^/]+\.mdx$/.test(d.path)))))
                    throw Error(`${key} requires ${prefix} or README reference`);
                const content = await this.read(d.path);
                (0, task_state_1.requireText)(content, 'knowledge document');
                await this.budgets([d.path]);
                decisions[key] = { ...d, changed: true, path: d.path, fingerprint: (0, task_state_1.hash)(content) };
            }
            else
                decisions[key] = { changed: false, reason: d.reason };
        }
        await this.write(`${s.change}/delta.md`, a.delta + '\n');
        s.gate = { decisions, deltaHash: (0, task_state_1.hash)(a.delta + '\n') };
        s.status = 'ready';
        return this.save(s);
    }
    async close(a, s) {
        if (s.status === 'verified' && a.knowledge !== undefined) {
            (0, task_state_1.requireText)(a.knowledge, 'knowledge summary');
            s.gate = { decisions: {}, summary: a.knowledge };
            s.status = 'ready';
        }
        if (s.status !== 'ready' || !s.gate || !s.verification)
            throw Error('Verification and knowledge gate required');
        const archived = `changes/archive/${s.task}`;
        try {
            const closure = await this.read(`${archived}/closure.json`);
            if (closure !== JSON.stringify(s, null, 2))
                throw Error('Archive conflicts with active state');
            try {
                await fs.access(await this.safe(s.change));
                throw Error('Both active and archived task exist; inspect manually');
            }
            catch (e) {
                if (e.code !== 'ENOENT')
                    throw e;
            }
            await this.save((0, task_state_1.idle)(s.followUp));
            return { status: 'closed', archive: archived, recovered: true };
        }
        catch (e) {
            if (e.code !== 'ENOENT')
                throw e;
        }
        for (const [p, h] of Object.entries(s.verification.fingerprints))
            if ((0, task_state_1.hash)(await this.read(p)) !== h)
                throw Error(`Changed after verification: ${p}`);
        for (const d of Object.values(s.gate.decisions))
            if (d.changed && (0, task_state_1.hash)(await this.read(d.path)) !== d.fingerprint)
                throw Error('Knowledge document changed after gate');
        if (s.gate.deltaHash && (0, task_state_1.hash)(await this.read(`${s.change}/delta.md`)) !== s.gate.deltaHash)
            throw Error('Delta changed after gate');
        const dest = `changes/archive/${s.task}`;
        await fs.mkdir(path.dirname(await this.safe(dest)), { recursive: true });
        if ((await this.read('STATE.json')) !== this.expected)
            throw Error('STATE changed externally; reload before retrying');
        await this.write(`${s.change}/closure.json`, JSON.stringify(s, null, 2));
        await fs.rename(await this.safe(s.change), await this.safe(dest));
        await this.save((0, task_state_1.idle)(s.followUp));
        return { status: 'closed', archive: dest };
    }
    async run(a) {
        if (!a || typeof a !== 'object' || Array.isArray(a))
            throw Error('Arguments required');
        if (!Object.hasOwn(a, 'action') || typeof a.action !== 'string' || !Object.hasOwn(governance_contract_1.targets, a.action))
            throw Error('Unknown action');
        if (!(0, governance_contract_1.isStateCommand)(a)) {
            switch (governance_contract_1.targets[a.action]) {
                case 'engineering': return require('./portfolio').runEngineering(this, a);
                case 'git': return new (require('./git').GitGovernance)(this.root).run(a);
                case 'design': return new (require('./design').ArchitectureDesign)(this).run(a);
                case 'project': return new (require('./project').ProjectData)(this).run(a);
                default: throw Error('Unknown action');
            }
        }
        if (a.action === 'route')
            return (0, task_state_1.route)(a.features);
        if (a.action === 'status')
            return this.state();
        return this.locked(async () => {
            if (a.expectedState !== undefined &&
                a.expectedState !== (0, task_state_1.stateRevision)(this.root, this.expected))
                throw Error('页面状态已过期或工作区已切换，请刷新后重试');
            if (a.action === 'init')
                return this.init();
            if (a.action === 'start')
                return this.start(a);
            const s = await this.state();
            if (s.status === 'idle')
                throw Error('No active task');
            switch (a.action) {
                case 'progress':
                    return this.progress(a, s);
                case 'context':
                    return this.context(a, s);
                case 'verify':
                    return this.verify(a, s);
                case 'gate':
                    return this.gate(a, s);
                case 'close':
                    return this.close(a, s);
                default:
                    throw Error('Unknown action');
            }
        });
    }
}
exports.Governance = Governance;
