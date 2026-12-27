'use strict';
Object.defineProperty(exports, "__esModule", { value: true });
const core_1 = require("./core");
const task_state_1 = require("./task-state");
const { behaviorSnapshot } = require('./behaviors');
async function panelInvoke(root, channel, payload = {}) {
    const g = new core_1.Governance(root);
    if (channel === 'governance.documents')
        return require('./documents').documents(root, payload);
    if (channel === 'governance.gitHistory') {
        if (payload?.workspace !== undefined && payload.workspace !== g.root)
            throw Error('Git history workspace changed');
        const { workspace, ...request } = payload || {};
        return require('./git-history').gitHistory(root, request);
    }
    if (channel === 'governance.behaviors')
        return g.query(() => behaviorSnapshot(g));
    if (channel === 'governance.design') {
        const { ArchitectureDesign } = require('./design');
        const design = new ArchitectureDesign(g);
        if (payload.action === 'snapshot')
            return design.run({ action: 'architecture_design_snapshot' });
        if (payload.confirmed !== true)
            throw Error('请先确认设计操作 / Confirm design action');
        const expectedRevision = payload.revision;
        switch (payload.action) {
            case 'begin': return design.run({ action: 'architecture_design_begin', expectedRevision, reason: payload.reason });
            case 'confirm': return design.run({ action: 'architecture_design_confirm', expectedRevision,
                expectedProposal: payload.expectedProposal, reviewer: payload.reviewer, conclusion: payload.conclusion });
            case 'discard': return design.run({ action: 'architecture_design_discard', expectedRevision });
            default: throw Error('Design panel action not allowed');
        }
    }
    if (channel === 'governance.snapshot') {
        return g.query(async () => {
            const raw = g.expected;
            const state = raw === undefined ? null : await g.state();
            if (raw !== undefined && (await g.read('STATE.json')) !== raw)
                throw Error('状态读取期间发生变化，请刷新');
            return { workspace: g.root, state, revision: (0, task_state_1.stateRevision)(g.root, raw) };
        });
    }
    if (channel === 'governance.git')
        return { ...(await g.run({ action: 'git_status' })), workspace: g.root };
    if (channel === 'governance.project')
        return g.run({ action: 'project_snapshot', checkSources: payload.checkSources === true });
    if (channel === 'governance.workitem') {
        if (payload.confirmed !== true)
            throw Error('请先确认写入');
        const input = payload.args || {};
        const expectedRevision = payload.revision;
        switch (input.action) {
            case 'board_create': return g.run({ action: 'board_create', expectedRevision, id: input.id, title: input.title,
                description: input.description, criteria: input.criteria, gitTaskId: input.gitTaskId, architectureImpact: input.architectureImpact });
            case 'board_update': return g.run({ action: 'board_update', expectedRevision, id: input.id, title: input.title,
                description: input.description, criteria: input.criteria, blocker: input.blocker, architectureImpact: input.architectureImpact });
            case 'board_move': return g.run({ action: 'board_move', expectedRevision, id: input.id, stage: input.stage, position: input.position });
            default: throw Error('Panel action not allowed');
        }
    }
    if (channel !== 'governance.mutate')
        throw Error('Unsupported panel channel');
    if (payload.confirmed !== true)
        throw Error('请先确认写入');
    if (typeof payload.revision !== 'string' || !/^[a-f0-9]{64}$/.test(payload.revision))
        throw Error('请先刷新状态');
    const input = payload.args || {};
    const expectedState = payload.revision;
    let command;
    switch (input.action) {
        case 'init':
            command = { action: 'init', expectedState };
            break;
        case 'start':
            command = input.id === undefined ? { action: 'start', expectedState } :
                { action: 'start', expectedState, id: input.id, goal: input.goal, criteria: input.criteria,
                    scope: input.scope, constraints: input.constraints };
            break;
        case 'progress':
            command = { action: 'progress', expectedState, current: input.current, next: input.next, blocked: input.blocked };
            break;
        default: throw Error('Panel action not allowed');
    }
    return g.run(command);
}
module.exports = { panelInvoke };
