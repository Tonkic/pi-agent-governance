"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.advance = advance;
exports.receive = receive;
const execution_1 = require("./execution");
const engineering_1 = require("./engineering");
// This adapter produces calls for the current conversation. It does not own a
// worker process or subscribe to undocumented cross-plugin events.
function advance(p, input, root, scope) {
    if (!Number.isInteger(input.capacity) || input.capacity < 0 || input.capacity > 32)
        throw Error('Invalid PI capacity');
    const live = p.tasks.filter(t => ['reserved', 'running', 'unknown'].includes(t.status));
    const slots = Math.min(input.capacity, Math.max(0, p.limit - live.length));
    const dispatches = [];
    for (const code of (0, execution_1.projectView)(p).ready) {
        if (dispatches.length >= slots)
            break;
        const t = p.tasks.find(t => t.code === code);
        if (t.writes.length || (input.requirement && !p.requirements.some(r => r.code === input.requirement && r.id === t.requirement)))
            continue;
        if (p.budget !== null && (!input.estimate || (0, execution_1.projectView)(p).spent + input.estimate > p.budget))
            break;
        const { dispatch, attempt } = (0, execution_1.transition)(p, 'reserve', { task: code, provider: 'pi', model: input.model, estimate: input.estimate, capacity: slots }, root, scope);
        dispatches.push({ task: code, version: t.version, attempt, dispatch });
    }
    return { dispatches };
}
function receive(p, input, root) {
    if (input.action === 'wait') {
        if (!Array.isArray(input.results) || !Array.isArray(input.workers) || input.results.length !== 1 || input.workers.length !== 1)
            throw Error('Expected one pinned SessionTask.wait receipt');
        const result = input.results[0];
        if (!result?.ready && input.timedOut === true)
            return { pending: true };
        input = { ready: result?.ready, message: result?.message, worker: input.workers[0] };
    }
    const { ready, worker, message } = input;
    if (ready !== true || !worker || !message || message.kind !== 'task' || message.targetSessionId !== worker.sessionId ||
        message.id !== worker.messageId || message.status !== worker.status || (worker.turnId && message.turnId !== worker.turnId))
        throw Error('Unsettled or inconsistent PI receipt');
    const sessionId = (0, engineering_1.text)(worker.sessionId, 256), messageId = (0, engineering_1.text)(worker.messageId, 256);
    const a = p.attempts.find(a => a.sessionId === sessionId && a.messageId === messageId && a.provider === 'pi');
    if (!a || (a.turnId && message.turnId !== a.turnId))
        throw Error('Unbound PI receipt');
    const t = p.tasks.find(t => t.id === a.task);
    if (t.current !== a.id || t.version !== a.version)
        return { ignored: 'stale' };
    const outcome = message.status;
    const identity = { task: t.code, attempt: a.id, sessionId, messageId, version: a.version, turnId: message.turnId };
    if (outcome === 'interrupted') {
        if (a.status === 'unknown' || a.ended)
            return { ignored: 'duplicate' };
        return (0, execution_1.transition)(p, 'unknown', { ...identity, reason: 'PI interrupted; reconcile session and workspace' }, root);
    }
    if (!['completed', 'failed', 'cancelled'].includes(outcome))
        throw Error('Not a terminal delivery');
    const output = outcome === 'completed' ? (0, engineering_1.text)(message.result, 16000) : (0, engineering_1.text)(message.error?.message ?? message.error ?? outcome);
    if (worker.report && worker.report !== output)
        throw Error('Conflicting PI report');
    if (outcome === 'completed' && (!new RegExp(`\\b${t.code}\\b`).test(output) || !output.includes(a.id)))
        throw Error('Report lacks matching task or attempt; verify the delivery before review');
    return (0, execution_1.transition)(p, 'report', { ...identity, outcome, output, evidence: `SessionTask result: ${sessionId}/${messageId}` }, root);
}
