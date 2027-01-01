"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.number = void 0;
exports.topology = topology;
exports.closure = closure;
exports.text = text;
exports.list = list;
exports.paths = paths;
exports.covers = covers;
exports.overlap = overlap;
exports.plan = plan;
const node_crypto_1 = require("node:crypto");
function topology(tasks) {
    const children = new Map(tasks.map(t => [t.id, []]));
    if (children.size !== tasks.length)
        throw Error('Duplicate task');
    const count = new Map();
    for (const t of tasks) {
        if (new Set(t.deps).size !== t.deps.length)
            throw Error('Duplicate dependency');
        count.set(t.id, t.deps.length);
        for (const id of t.deps) {
            if (!children.has(id))
                throw Error(`Missing dependency: ${id}`);
            children.get(id).push(t.id);
        }
    }
    const stages = [];
    let layer = tasks.filter(t => !t.deps.length).map(t => t.id);
    while (layer.length) {
        stages.push(layer);
        const next = [];
        for (const id of layer)
            for (const child of children.get(id)) {
                const left = count.get(child) - 1;
                count.set(child, left);
                if (!left)
                    next.push(child);
            }
        layer = next;
    }
    if (stages.flat().length !== tasks.length)
        throw Error('Dependency cycle');
    return { stages, children };
}
function closure(id, links) {
    const result = new Set(links.get(id));
    for (const item of result)
        for (const other of links.get(item) ?? [])
            result.add(other);
    return [...result];
}
function text(value, max = 8000) {
    if (typeof value !== 'string' || !value.trim() || value.length > max || /\0|-----BEGIN .*PRIVATE KEY|(?:api[_-]?key|password|secret|access[_-]?token)\s*[:=]\s*\S+|Bearer\s+\S+|(?:gh[pousr]_|github_pat_|pi_pat_|sk-)[\w-]{10,}|:\/\/[^\s/]+:[^\s/]+@/i.test(value))
        throw Error('Invalid or sensitive text; redact first');
    return value;
}
function list(value = []) {
    if (!Array.isArray(value) || value.length > 200)
        throw Error('Expected a bounded list');
    return value.map(v => text(v, 1000));
}
function paths(value) {
    const items = list(value);
    for (const p of items)
        if (/[:\\*?<>|"\x00-\x1f]|^(?:\/|\s)|(?:^|\/)(?:\.{1,2}|\.git|\.governance|\.secrets|\.remote-local|\.ssh|\.env[^/]*|node_modules|[^/]*\.(?:pem|key)|[^/]*[. ])(?:\/|$)|\/\//i.test(p))
            throw Error('Unsafe scope');
    return items;
}
function covers(scope, file) {
    return scope.toLowerCase() === file.toLowerCase() || (scope.endsWith('/') && file.toLowerCase().startsWith(scope.toLowerCase()));
}
function overlap(a, b) {
    return a.some(p => b.some(q => covers(p, q) || covers(q, p)));
}
const number = (kind, n) => kind + String(n).padStart(3, '0');
exports.number = number;
function plan(input, previous = [], index = 1) {
    const created = new Date().toISOString();
    const request = text(input.request, 32000), title = text(input.title ?? request.slice(0, 100), 200);
    const criteria = list(input.criteria);
    if (!criteria.length || !Array.isArray(input.tasks) || !input.tasks.length || input.tasks.length > 200)
        throw Error('Provide acceptance and tasks');
    const requirement = { id: (0, node_crypto_1.randomUUID)(), code: (0, exports.number)('R', index), title, request, summary: text(input.summary ?? title),
        source: text(input.source ?? 'chat'), goal: text(input.goal ?? title), scope: paths(input.scope), nonGoals: list(input.nonGoals),
        criteria, analysis: text(input.analysis), modules: list(input.modules), priority: text(input.priority ?? 'normal'),
        created, updated: created, version: 1, status: 'active' };
    const ids = new Map(previous.map(t => [t.code, t.id]));
    for (const t of input.tasks) {
        const key = text(t.key, 64);
        if (!/^[a-z][a-z0-9_-]*$/i.test(key) || ids.has(key) || /^T\d+$/i.test(key))
            throw Error('Invalid or duplicate task key');
        ids.set(key, (0, node_crypto_1.randomUUID)());
    }
    const tasks = input.tasks.map((t, i) => {
        const writes = paths(t.writes), checks = list(t.criteria ?? criteria);
        if (!checks.length || writes.some(p => !requirement.scope.some(s => covers(s, p))))
            throw Error('Missing criteria or outside requirement scope');
        return { id: ids.get(t.key), code: (0, exports.number)('T', previous.length + i + 1), requirement: requirement.id, title: text(t.title, 200),
            description: text(t.description ?? t.title), role: text(t.role ?? 'developer', 80), inputs: list(t.inputs), constraints: list(t.constraints),
            modules: list(t.modules ?? requirement.modules), writes, criteria: checks, deliverable: text(t.deliverable),
            deps: list(t.deps).map(key => { if (!ids.has(key))
                throw Error(`Missing dependency: ${key}`); return ids.get(key); }),
            status: 'pending', version: 1, reason: '', owner: '', created };
    });
    const { stages } = topology([...previous, ...tasks]);
    return { requirement, tasks, stages };
}
