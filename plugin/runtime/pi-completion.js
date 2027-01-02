"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PiCompletion = void 0;
const portfolio_1 = require("./portfolio");
const operation = 'session/collaboration/result';
// An event only wakes a live invocation. It is not a result and never starts a turn.
class PiCompletion {
    watchers = new Set();
    ended = (event) => {
        if (event?.sessionId && event.turnId)
            for (const w of this.watchers)
                w.wake(event);
    };
    reset() { for (const w of this.watchers)
        w.stop(); }
    async collect(g, args, ctx, host, current, confirmRoot) {
        const timeout = args.input?.timeoutMs ?? 40000;
        if (!Number.isInteger(timeout) || timeout < 0 || timeout > 45000)
            throw Error('collect timeout must be 0–45000 ms');
        const start = await g.run({ action: 'engineering', operation: 'snapshot', input: { localOnly: true } });
        if (!start.initialized || start.revision !== args.expectedRevision)
            throw Error('Stale engineering revision');
        const req = args.input?.requirement;
        const selected = start.requirements.find(r => r.code === req);
        if (req !== undefined && !selected)
            throw Error('Unknown requirement');
        const active = start.attempts.filter(a => a.provider === 'pi' && a.status === 'running' && a.sessionId && a.messageId &&
            start.tasks.some(t => t.current === a.id && t.version === a.version && (!selected || t.requirement === selected.id)));
        const live = () => current() && !ctx.signal?.aborted;
        if (!live())
            throw Error('Collection aborted');
        if (!active.length)
            return { revision: start.revision, collected: [], ready: start.ready, recovery: start.recovery, reason: 'idle' };
        let wake;
        const event = new Promise(resolve => { wake = resolve; });
        const cancel = new AbortController();
        const stop = () => cancel.abort();
        const watcher = { stop, wake: (e) => {
                if (active.some(a => a.sessionId === e.sessionId && (!a.turnId || a.turnId === e.turnId)))
                    wake('event');
            } };
        // Subscribe before probing to close the result / event race. No repository
        // lock is held while waiting. The deadlines never create a new model turn.
        this.watchers.add(watcher);
        ctx.signal?.addEventListener('abort', stop, { once: true });
        let deadline, expired = false;
        const timer = setTimeout(() => { expired = true; wake('deadline'); deadline?.(); }, timeout);
        const watchdog = setTimeout(stop, timeout + 18000);
        const aborted = new Promise((_, reject) => cancel.signal.addEventListener('abort', () => reject(Error('Collection aborted or host unavailable')), { once: true }));
        const valid = () => live() && !cancel.signal.aborted;
        const inspect = async (a) => {
            const selector = { sessionId: a.sessionId, messageId: a.messageId };
            const reply = await host.invoke({ operation, args: [selector] });
            if (reply?.ok === false || reply?.success === false || reply?.isError)
                throw Error('Host result unavailable');
            const result = reply?.result ?? reply, m = result?.message;
            if (typeof result?.ready !== 'boolean')
                throw Error('Invalid host result');
            if (!result.ready)
                return null;
            if (!m || m.pluginId !== 'pi.session-orchestrator' || m.kind !== 'task' || m.sourceSessionId !== ctx.sessionId ||
                m.targetSessionId !== a.sessionId || m.id !== a.messageId || (a.turnId && a.turnId !== m.turnId) ||
                typeof m.content !== 'string' || !m.content.includes(a.id))
                throw Error('Foreign or mismatched PI delivery');
            // Never persist the host envelope, prior conversation or model context.
            return { ready: true, worker: { ...selector, status: m.status, turnId: m.turnId }, message: { kind: m.kind, id: m.id,
                    targetSessionId: m.targetSessionId, turnId: m.turnId, status: m.status, result: m.result, error: m.error } };
        };
        const probe = async () => {
            const replies = await Promise.race([Promise.allSettled(active.map(inspect)), aborted]);
            const receipts = [], unavailable = [];
            replies.forEach((v, i) => { if (v.status === 'rejected')
                unavailable.push(active[i].id);
            else if (v.value)
                receipts.push(v.value); });
            return { receipts, unavailable };
        };
        try {
            let reason = 'snapshot', batch = await probe();
            if (timeout && !batch.receipts.length && batch.unavailable.length < active.length) {
                reason = await Promise.race([event, aborted]);
                batch = await probe();
                // turnEnded may precede durable message settlement. One final deadline
                // read covers that race without polling or interpreting reason as success.
                if (reason === 'event' && !batch.receipts.length && batch.unavailable.length < active.length) {
                    await Promise.race([new Promise(resolve => { deadline = resolve; if (expired)
                            resolve(); }), aborted]);
                    reason = 'deadline';
                    batch = await probe();
                }
            }
            if (!valid() || await Promise.race([confirmRoot(), aborted]) !== g.root || !valid())
                throw Error('Calling project changed');
            return await (0, portfolio_1.runEngineering)(g, args, { valid, reason, ...batch });
        }
        finally {
            clearTimeout(timer);
            clearTimeout(watchdog);
            this.watchers.delete(watcher);
            ctx.signal?.removeEventListener('abort', stop);
        }
    }
}
exports.PiCompletion = PiCompletion;
