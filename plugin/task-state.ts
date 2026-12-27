import { createHash } from 'node:crypto';
import { layers, type Layer, type Features, type TaskSpec, type Command } from './governance-contract';

type BaseState = { version: 1; current: string; followUp?: TaskSpec | null };
export type IdleState = BaseState & { task: null; status: 'idle' };
export type SavedDecision = { changed: false; reason: string } |
  { changed: true; reason: string; path: string; fingerprint: string };
export type ActiveState = BaseState & Omit<TaskSpec, 'id'> & {
  task: string; status: 'working' | 'verified' | 'ready'; change: string;
  layer: Layer; next: string[]; blocked: string[]; contextFiles?: string[];
  verification?: { evidence: string; diffReview: string; intentHash: string; fingerprints: Record<string, string>; at: string };
  gate?: { decisions: Record<string, SavedDecision>; summary?: string; deltaHash?: string };
};
export type ProjectState = IdleState | ActiveState;
export const hash = (text: string) => createHash('sha256').update(text).digest('hex');
export const stateRevision = (root: string, raw?: string) => hash(JSON.stringify([root, raw ?? null]));
// Preserve v1 order and absent fields: old verification and archive bytes depend on it.
export const intentHash = (s: ActiveState) => hash(JSON.stringify([
  s.task, s.goal, s.criteria, s.scope, s.constraints, s.current, s.next, s.blocked, s.followUp, s.contextFiles
]));
export function route(f: Features = {}) {
  const level = f.research || f.architecture ? 3 :
    f.interfaceChange || f.unknownCause || (f.modules ?? 0) > 1 || (f.files ?? 0) > 5 ? 2 :
    (f.files ?? 0) > 1 || f.debugging ? 1 : 0;
  return { complexity: level, modelTier: ['small', 'medium', 'strong', 'strongest'][level],
    contextLevel: layers[level], reviewRequired: level >= 2, advisoryOnly: true };
}
export function requireText(value: unknown, name: string): asserts value is string {
  if (typeof value !== 'string' || !value.trim() || value.length > 20000)
    throw Error(`${name}: nonempty text required (max 20000)`);
}
function list(value: unknown, name: string): asserts value is string[] {
  if (!Array.isArray(value)) throw Error(`${name} must be an array`);
  for (const item of value) requireText(item, name);
}
const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(id);
function validateTask(task: Partial<TaskSpec>): asserts task is TaskSpec {
  if (!task || !validId(task.id)) throw Error('Invalid task id');
  requireText(task.goal, 'goal');
  if (!Array.isArray(task.criteria) || !task.criteria.length) throw Error('Acceptance criteria required');
  list(task.criteria, 'criterion');
  for (const key of ['scope', 'constraints'] as const) if (task[key] !== undefined) list(task[key], key);
}
export function idle(followUp: TaskSpec | null = null): IdleState {
  return { version: 1, task: null, status: 'idle', followUp,
    current: followUp ? 'Approved next task available; start it before working.' : 'Waiting for human direction; do not invent work.' };
}
export function begin(state: ProjectState, input: Command<'start'>): ActiveState {
  if (state.task !== null) throw Error('An active task already exists');
  const spec: Partial<TaskSpec> = input.id === undefined ? { ...state.followUp, ...input } : input;
  validateTask(spec);
  return { version: 1, task: spec.id, status: 'working', goal: spec.goal, criteria: spec.criteria,
    scope: spec.scope || [], constraints: spec.constraints || [], current: spec.goal, next: [], blocked: [],
    followUp: state.followUp && state.followUp.id !== spec.id ? state.followUp : null,
    change: `changes/active/${spec.id}`, layer: 'docs' };
}
export function invalidate(s: ActiveState): ActiveState {
  const { verification, gate, ...rest } = s;
  return { ...rest, status: 'working' };
}
export function progress(s: ActiveState, input: Command<'progress'>): ActiveState {
  requireText(input.current, 'current');
  list(input.next, 'next');
  list(input.blocked, 'blocked');
  return { ...invalidate(s), current: input.current, next: input.next, blocked: input.blocked };
}
export function parseState(raw: string): ProjectState {
  const s = JSON.parse(raw) as ProjectState;
  if (!s || s.version !== 1 || !['idle', 'working', 'verified', 'ready'].includes(s.status))
    throw Error('Invalid STATE schema');
  if (s.followUp != null) validateTask(s.followUp);
  if (s.status === 'idle') {
    if (s.task !== null) throw Error('Invalid task state');
    return s;
  }
  if (!validId(s.task) || s.change !== `changes/active/${s.task}` || !Array.isArray(s.criteria) ||
      !Array.isArray(s.blocked) || !layers.includes(s.layer)) throw Error('Invalid task state');
  validateTask({ ...s, id: s.task });
  list(s.blocked, 'blocked');
  if (s.next !== undefined) list(s.next, 'next');
  if (s.contextFiles !== undefined) list(s.contextFiles, 'contextFiles');
  if (s.verification && s.verification.intentHash !== intentHash(s)) return invalidate(s);
  return s;
}
