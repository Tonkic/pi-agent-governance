"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.targets = exports.decisionKeys = exports.layers = void 0;
exports.isStateCommand = isStateCommand;
// The public tool and core share a closed action set. Panel-only design approval is not a tool.
exports.layers = ['docs', 'contract', 'notes', 'source'];
exports.decisionKeys = ['behavior', 'contract', 'stableFact', 'pitfall', 'decision'];
exports.targets = Object.freeze({
    init: 'state', status: 'state', start: 'state', progress: 'state', context: 'state', route: 'state',
    verify: 'state', gate: 'state', close: 'state',
    git_status: 'git', git_create: 'git', git_diff: 'git', git_commit: 'git', git_verify: 'git',
    git_integrate: 'git', git_recover: 'git',
    project_snapshot: 'project', architecture_sources: 'project', architecture_set: 'project',
    architecture_design_snapshot: 'design', architecture_design_begin: 'design', architecture_design_save: 'design',
    board_create: 'project', board_update: 'project', board_move: 'project', engineering: 'engineering'
});
function isStateCommand(command) {
    return exports.targets[command.action] === 'state';
}
