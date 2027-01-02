// The public tool and core share a closed action set. Panel-only design approval is not a tool.
export const layers = ['docs', 'contract', 'notes', 'source'] as const;
export const decisionKeys = ['behavior', 'contract', 'stableFact', 'pitfall', 'decision'] as const;
export type Layer = typeof layers[number];
export type DecisionKey = typeof decisionKeys[number];
export type Decision = { changed: boolean; reason: string; path?: string };
export type TaskSpec = { id: string; goal: string; criteria: string[]; scope?: string[]; constraints?: string[] };
export type Features = Partial<Record<'files' | 'modules', number> &
  Record<'research' | 'architecture' | 'interfaceChange' | 'unknownCause' | 'debugging', boolean>>;
type Evidence = { passed: boolean; accepted: boolean[]; evidence: string; diffReview: string };
type Revision = { expectedRevision: string };
type Head = { id: string; expectedHead: string };
type Graph = {
  title: string;
  nodes: { id: string; title: string; description: string; files: string[] }[];
  edges: { from: string; to: string; label: string }[];
};
type Item = Revision & { id: string; title: string; criteria?: string[]; architectureImpact?: 'unassessed' | 'none' | 'affects' };
type Fields = {
  engineering: { operation: string; expectedRevision?: string; input?: Record<string, unknown> };
  init: {}; status: {}; start: TaskSpec | { id?: never };
  progress: { current: string; next: string[]; blocked: string[] };
  context: { layer: Layer; reason?: string; files: string[] };
  route: { features?: Features };
  verify: Evidence & { files: string[] };
  gate: { delta: string; decisions: Record<DecisionKey, Decision> };
  close: { knowledge?: string };
  git_status: {};
  git_create: Head & { owner: string; goal: string; criteria: string[]; allowedPaths: string[] } &
    ({ role: 'coordinator'; directMain?: boolean; parent?: never } | { role: 'worker'; parent: string; directMain?: false });
  git_diff: { id: string };
  git_commit: { id: string; expectedDiff: string; message: string };
  git_verify: Head & Evidence;
  git_integrate: Head & { source: string; sourceHead: string };
  git_recover: Head;
  project_snapshot: { checkSources?: boolean };
  architecture_sources: { files: string[] };
  architecture_set: Revision & { graph: Graph & { source: string; fingerprints: Record<string, string> } };
  architecture_design_snapshot: {};
  architecture_design_begin: Revision & { reason: string };
  architecture_design_save: Revision & { expectedDraft: string; proposal: Graph & { document: string } };
  board_create: Item & { description?: string; gitTaskId?: string };
  board_update: Item & { description?: string; blocker?: string };
  board_move: Revision & { id: string; stage: 'todo' | 'doing' | 'done'; position: number };
};
export type Action = keyof Fields;
export const targets = Object.freeze({
  init: 'state', status: 'state', start: 'state', progress: 'state', context: 'state', route: 'state',
  verify: 'state', gate: 'state', close: 'state',
  git_status: 'git', git_create: 'git', git_diff: 'git', git_commit: 'git', git_verify: 'git',
  git_integrate: 'git', git_recover: 'git',
  project_snapshot: 'project', architecture_sources: 'project', architecture_set: 'project',
  architecture_design_snapshot: 'design', architecture_design_begin: 'design', architecture_design_save: 'design',
  board_create: 'project', board_update: 'project', board_move: 'project', engineering: 'engineering'
} as const satisfies Record<Action, 'state' | 'git' | 'project' | 'design' | 'engineering'>);
export type Command<A extends Action = Action> = { [K in A]: { action: K } & Fields[K] }[A];
// expectedState is internal to the confirmed panel adapter, not part of the public schema.
export type StateCommand = Command<{ [K in Action]: typeof targets[K] extends 'state' ? K : never }[Action]>
  & { expectedState?: string };
export function isStateCommand(command: Command): command is StateCommand {
  return targets[command.action] === 'state';
}
