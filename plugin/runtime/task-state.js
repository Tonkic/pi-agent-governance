"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.intentHash = exports.stateRevision = exports.hash = void 0;
exports.route = route;
exports.requireText = requireText;
exports.idle = idle;
exports.begin = begin;
exports.invalidate = invalidate;
exports.progress = progress;
exports.parseState = parseState;
const node_crypto_1 = require("node:crypto");
const governance_contract_1 = require("./governance-contract");
const hash = (text) => (0, node_crypto_1.createHash)('sha256').update(text).digest('hex');
exports.hash = hash;
const stateRevision = (root, raw) => (0, exports.hash)(JSON.stringify([root, raw ?? null]));
exports.stateRevision = stateRevision;
// Preserve v1 order and absent fields: old verification and archive bytes depend on it.
const intentHash = (s) => (0, exports.hash)(JSON.stringify([
    s.task, s.goal, s.criteria, s.scope, s.constraints, s.current, s.next, s.blocked, s.followUp, s.contextFiles
]));
exports.intentHash = intentHash;
function route(f = {}) {
    const level = f.research || f.architecture ? 3 :
        f.interfaceChange || f.unknownCause || (f.modules ?? 0) > 1 || (f.files ?? 0) > 5 ? 2 :
            (f.files ?? 0) > 1 || f.debugging ? 1 : 0;
    return { complexity: level, modelTier: ['small', 'medium', 'strong', 'strongest'][level],
        contextLevel: governance_contract_1.layers[level], reviewRequired: level >= 2, advisoryOnly: true };
}
function requireText(value, name) {
    if (typeof value !== 'string' || !value.trim() || value.length > 20000)
        throw Error(`${name}: nonempty text required (max 20000)`);
}
function list(value, name) {
    if (!Array.isArray(value))
        throw Error(`${name} must be an array`);
    for (const item of value)
        requireText(item, name);
}
const validId = (id) => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(id);
function validateTask(task) {
    if (!task || !validId(task.id))
        throw Error('Invalid task id');
    requireText(task.goal, 'goal');
    if (!Array.isArray(task.criteria) || !task.criteria.length)
        throw Error('Acceptance criteria required');
    list(task.criteria, 'criterion');
    for (const key of ['scope', 'constraints'])
        if (task[key] !== undefined)
            list(task[key], key);
}
function idle(followUp = null) {
    return { version: 1, task: null, status: 'idle', followUp,
        current: followUp ? 'Approved next task available; start it before working.' : 'Waiting for human direction; do not invent work.' };
}
function begin(state, input) {
    if (state.task !== null)
        throw Error('An active task already exists');
    const spec = input.id === undefined ? { ...state.followUp, ...input } : input;
    validateTask(spec);
    return { version: 1, task: spec.id, status: 'working', goal: spec.goal, criteria: spec.criteria,
        scope: spec.scope || [], constraints: spec.constraints || [], current: spec.goal, next: [], blocked: [],
        followUp: state.followUp && state.followUp.id !== spec.id ? state.followUp : null,
        change: `changes/active/${spec.id}`, layer: 'docs' };
}
function invalidate(s) {
    const { verification, gate, ...rest } = s;
    return { ...rest, status: 'working' };
}
function progress(s, input) {
    requireText(input.current, 'current');
    list(input.next, 'next');
    list(input.blocked, 'blocked');
    return { ...invalidate(s), current: input.current, next: input.next, blocked: input.blocked };
}
function parseState(raw) {
    const s = JSON.parse(raw);
    if (!s || s.version !== 1 || !['idle', 'working', 'verified', 'ready'].includes(s.status))
        throw Error('Invalid STATE schema');
    if (s.followUp != null)
        validateTask(s.followUp);
    if (s.status === 'idle') {
        if (s.task !== null)
            throw Error('Invalid task state');
        return s;
    }
    if (!validId(s.task) || s.change !== `changes/active/${s.task}` || !Array.isArray(s.criteria) ||
        !Array.isArray(s.blocked) || !governance_contract_1.layers.includes(s.layer))
        throw Error('Invalid task state');
    validateTask({ ...s, id: s.task });
    list(s.blocked, 'blocked');
    if (s.next !== undefined)
        list(s.next, 'next');
    if (s.contextFiles !== undefined)
        list(s.contextFiles, 'contextFiles');
    if (s.verification && s.verification.intentHash !== (0, exports.intentHash)(s))
        return invalidate(s);
    return s;
}
