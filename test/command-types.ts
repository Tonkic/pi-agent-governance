// Compile-only tests for the public dispatcher. No repository operations run here.
import type { Governance } from '../plugin/core';
import type { Command } from '../plugin/governance-contract';

export function checkCommands(core: Governance, issued: Command) {
  const git = { id: 'direct', owner: 'lead', goal: 'test', criteria: ['checked'], allowedPaths: ['src/'], expectedHead: 'sha' };
  void core.run({ action: 'git_create', ...git, role: 'coordinator', directMain: true });
  // @ts-expect-error Only a coordinator can be registered on main.
  void core.run({ action: 'git_create', ...git, role: 'worker', parent: 'lead', directMain: true });
  void core.run(issued);
  void core.run({ action: 'start' }); // Approved follow-up
  void core.run({ action: 'start', id: 'task', goal: 'Goal', criteria: ['Done'] });
  void core.run({ action: 'project_snapshot', checkSources: true });
  // @ts-expect-error Explicit start must include the approved goal and criteria.
  void core.run({ action: 'start', id: 'task' });
  // @ts-expect-error Agent tools cannot approve a design.
  void core.run({ action: 'architecture_design_confirm' });
  // @ts-expect-error Revision is required even when moving to the same column.
  void core.run({ action: 'board_move', id: 'task', stage: 'done', position: 1 });
  // @ts-expect-error No automatic submission without a reviewed snapshot.
  void core.run({ action: 'git_commit', id: 'task', message: 'fix: task' });
  // @ts-expect-error A string is not a boolean assertion.
  void core.run({ action: 'project_snapshot', checkSources: 'true' });
  // @ts-expect-error Internal panel revisions are not part of the public command contract.
  void core.run({ action: 'init', expectedState: 'revision' });
}
