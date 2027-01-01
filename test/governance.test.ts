'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { Governance, route } = require('../plugin/core');
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(process.env.PI_SCRATCH_DIR || os.tmpdir(), 'governance-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const g = new Governance(root); await g.run({ action: 'init' });
  await g.write('docs/overview.md', '# Usage\n'); await g.write('docs/architecture.md', '# Architecture\n'); return g;
}
const start = { action: 'start', id: 'feature-a', goal: 'Improve module', criteria: ['Tests pass'] };
const verify = { action: 'verify', passed: true, accepted: [true], evidence: 'node --test: all passed', diffReview: 'Reviewed project diff', files: ['docs/overview.md'] };
const gate = { action: 'gate', delta: 'Verified internal change; no public behavior change.', decisions: Object.fromEntries(['behavior', 'contract', 'stableFact', 'pitfall', 'decision'].map(k => [k, { changed: false, reason: 'No reusable change in this category' }])) };
test('route covers all four levels', () => {
  assert.deepEqual([route({}), route({ files: 2 }), route({ modules: 2 }), route({ research: true })].map(r => r.complexity), [0, 1, 2, 3]);
});
test('init preserves existing files', async t => {
  const g = await fixture(t); await g.write('AGENTS.md', 'User rules');
  assert.equal((await g.run({ action: 'init' })).preserved.length, 3);
  assert.equal(await g.read('AGENTS.md'), 'User rules');
});
test('complete lifecycle archives evidence and resets state', async t => {
  const g = await fixture(t); await g.run(start);
  await assert.rejects(g.run(start), /active task/);
  await assert.rejects(g.run({ action: 'close' }), /gate required/);
  await assert.rejects(g.run(gate), /Verify before/);
  await g.run(verify); await g.run(gate);
  assert.equal((await g.run({ action: 'close' })).status, 'closed');
  assert.equal((await g.state()).status, 'idle');
  assert.equal(JSON.parse(await g.read('changes/archive/feature-a/closure.json')).status, 'ready');
  await assert.rejects(g.run(start), /already archived/);
});
test('failed checks, incomplete acceptance and blockers prevent verification', async t => {
  const g = await fixture(t); await g.run(start);
  await assert.rejects(g.run({ ...verify, passed: false }), /must pass/);
  await assert.rejects(g.run({ ...verify, accepted: [] }), /must pass/);
  await g.run({ action: 'progress', current: 'Waiting', next: [], blocked: ['Dependency'] });
  await assert.rejects(g.run(verify), /blockers/);
});
test('context can skip layers when relevant source is needed', async t => {
  const g = await fixture(t); await g.run(start);
  await assert.rejects(g.run({ action: 'context', layer: 'source', files: ['plugin.js'] }), /reason/);
  await g.write('plugin.js', 'module.exports = {};');
  assert.equal((await g.run({ action: 'context', layer: 'source', reason: 'Implement requested change', files: ['plugin.js'] })).state.layer, 'source');
  await assert.rejects(g.run({ action: 'context', layer: 'contract', files: ['docs/overview.md'] }), /reason/);
  const result = await g.run({ action: 'context', layer: 'contract', reason: 'Need interface details', files: ['docs/overview.md'] });
  assert.ok(result.contents['docs/overview.md']);
});
test('verified project mutation invalidates close', async t => {
  const g = await fixture(t); await g.run(start); await g.run(verify); await g.run(gate);
  await g.write('docs/overview.md', 'Changed');
  await assert.rejects(g.run({ action: 'close' }), /Changed after verification/);
});
test('gate requires all decisions and existing documents for changed facts', async t => {
  const g = await fixture(t); await g.run(start); await g.run(verify);
  await assert.rejects(g.run({ ...gate, decisions: {} }), /decision required/);
  const decisions = { ...gate.decisions, behavior: { changed: true, reason: 'New behavior', path: 'docs/missing.md' } };
  await assert.rejects(g.run({ ...gate, decisions }), /ENOENT/);
  decisions.behavior.path = 'docs/architecture.md'; await g.run({ ...gate, decisions });
  await g.write('docs/architecture.md', 'Changed after gate');
  await assert.rejects(g.run({ action: 'close' }), /Knowledge document changed/);
});
test('document budgets enforced', async t => {
  const g = await fixture(t); await g.run(start); await g.write('docs/overview.md', 'line\n'.repeat(101));
  await assert.rejects(g.run(verify), /line budget/);
});
test('paths deny traversal, absolute paths, credentials and junctions', async t => {
  const g = await fixture(t);
  for (const p of ['../outside', '/outside', 'C:/outside', 'docs/../../x', '.env', '.git/config', 'docs\\x', 'cert.key']) await assert.rejects(g.read(p), /path/i);
  await fs.mkdir(path.join(g.root, 'target'));
  await fs.symlink(path.join(g.root, 'target'), path.join(g.root, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(g.read('link/test'), /Symlinks/);
});
test('parallel mutation is refused and lock is released', async t => {
  const g = await fixture(t);
  await g.locked(async () => { await assert.rejects(g.run(start), /busy/); });
  assert.equal((await g.run(start)).status, 'working');
});
test('close recovers archive-before-state crash', async t => {
  const g = await fixture(t); await g.run(start); await g.run(verify); await g.run(gate);
  const s = await g.state(); const save = g.save.bind(g);
  g.save = async () => { throw Error('simulated crash'); };
  await assert.rejects(g.run({ action: 'close' }), /simulated crash/);
  g.save = save;
  assert.equal((await g.run({ action: 'close' })).recovered, true);
  assert.equal((await g.state()).task, null);
});
test('PI adapter registers, executes and unregisters', async t => {
  const g = await fixture(t); const registered = new Map(), removed = []; let command, removedCommand;
  global.pi = { workspace: { get: async () => ({ path: g.root }) }, agent: { registerTool: async tool => { registered.set(tool.name, tool); }, unregisterTool: async name => { removed.push(name); } }, commands: { register: async value => { command = value; }, unregister: async id => { removedCommand = id; } } };
  global.pi.desktop = { listOperations: async () => [{ id: 'session/get', description: 'Read session', risk: 'read' }], invoke: async () => ({ session: { id: 'caller', projectPath: g.root, mode: 'agent' } }) };
  t.after(() => { delete global.pi; });
  const adapter = require('../plugin/main'); await adapter.onLoad();
  assert.deepEqual([...registered.keys()], ['governance', 'governance_ui']);
  const tool = registered.get('governance');
  assert.equal((await tool.execute({ action: 'status' }, { sessionId: 'caller' })).result.status, 'idle');
  assert.equal((await tool.execute({ action: 'close' }, { sessionId: 'caller' })).ok, false);
  assert.equal(command.id, 'governance.open');
  assert.match(command.title, /browser/);
  assert.equal((await adapter.onPanelInvoke('governance.snapshot', {})).ok, false);
  await assert.rejects(command.run(), /lifecycle events/);
  global.pi.workspace.get = async () => null;
  await assert.rejects(command.run(), /Open a project/);
  await adapter.onUnload(); assert.deepEqual(removed, ['governance', 'governance_ui']); assert.equal(removedCommand, 'governance.open');
});
test('minimal initialization and task have no empty documentation artifacts', async t => {
  const root = await fs.mkdtemp(path.join(process.env.PI_SCRATCH_DIR || os.tmpdir(), 'minimal-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const g = new Governance(root); await g.run({ action: 'init' });
  assert.deepEqual((await fs.readdir(root)).sort(), ['AGENTS.md', 'README.md', 'STATE.json']);
  assert.match((await g.state()).current, /Waiting/);
  await g.run(start); assert.deepEqual(await fs.readdir(path.join(root, 'changes/active/feature-a')), []);
});
test('simplified close preserves approved followUp for a new agent', async t => {
  const g = await fixture(t); await g.run(start);
  const s = await g.state(); s.followUp = { id: 'next-task', goal: 'Approved next change', criteria: ['Done'], scope: ['plugin'], constraints: ['No UI'] };
  await g.write('STATE.json', JSON.stringify(s));
  await g.run(verify); await g.run({ action: 'close', knowledge: 'Usage unchanged; no notes needed' });
  const newcomer = new Governance(g.root);
  assert.equal((await newcomer.state()).followUp.id, 'next-task');
  assert.equal((await newcomer.run({ action: 'start' })).task, 'next-task');
});
test('human changes invalidate verification and preserve new intent', async t => {
  const g = await fixture(t); await g.run(start); await g.run(verify);
  const s = await g.state(); s.goal = 'Human revised goal'; s.criteria = ['Revised acceptance'];
  await g.write('STATE.json', JSON.stringify(s));
  assert.equal((await g.run({ action: 'status' })).status, 'working');
  await assert.rejects(g.run({ action: 'close', knowledge: 'No docs change' }), /gate required/);
  assert.equal((await g.state()).goal, 'Human revised goal');
});
test('README changes invalidate verification without explicit file selection', async t => {
  const g = await fixture(t); await g.run(start); await g.run(verify);
  await g.write('README.md', 'New human instructions');
  await assert.rejects(g.run({ action: 'close', knowledge: 'No docs change' }), /Changed after verification/);
});
test('external state edit during operation is not overwritten', async t => {
  const g = await fixture(t); await g.run(start);
  await g.locked(async () => {
    const s = await g.state();
    await g.write('STATE.json', JSON.stringify({ ...s, goal: 'Human change' }));
    await assert.rejects(g.save(s), /changed externally/);
  });
  assert.equal((await g.state()).goal, 'Human change');
});
test('simplified close recovers after interruption with the same summary', async t => {
  const g = await fixture(t); await g.run(start); await g.run(verify);
  const request = { action: 'close', knowledge: 'No usage change' }; const save = g.save.bind(g);
  g.save = async () => { throw Error('simulated crash'); };
  await assert.rejects(g.run(request), /simulated crash/); g.save = save;
  assert.equal((await g.run(request)).recovered, true);
});
test('starting a different approved task does not discard queued human intent', async t => {
  const g = await fixture(t); const s = await g.state();
  s.followUp = { id: 'queued', goal: 'Queued work', criteria: ['Done'] };
  await g.write('STATE.json', JSON.stringify(s));
  assert.equal((await g.run(start)).followUp.id, 'queued');
});
test('legacy verification without intent fingerprint requires re-verification', async t => {
  const g = await fixture(t); await g.run(start); await g.run(verify);
  const s = await g.state(); delete s.verification.intentHash;
  await g.write('STATE.json', JSON.stringify(s));
  assert.equal((await g.state()).status, 'working');
  await assert.rejects(g.run({ action: 'close', knowledge: 'No docs change' }), /gate required/);
});
test('extracted actions share revision guards and release the lock on rejection', async t => {
  const g = await fixture(t);
  await g.run(start);
  const before = await g.read('STATE.json');
  for (const action of ['progress', 'context', 'verify', 'gate', 'close']) {
    await assert.rejects(g.run({ action, expectedState: 'stale' }), /状态已过期/);
    assert.equal(await g.read('STATE.json'), before);
    await assert.rejects(fs.stat(path.join(g.root, '.governance.lock')), /ENOENT/);
  }
  const result = await g.run({ action: 'progress', current: 'Reviewed', next: [], blocked: [] });
  assert.equal(result.current, 'Reviewed');
  assert.equal(result.status, 'working');
});

test('shared command catalogue preserves the public v1 surface and rejects unknown routes before I/O', async t => {
  const g = await fixture(t);
  const { targets, layers, decisionKeys } = require('../plugin/governance-contract');
  const { properties } = require('../plugin/tool').schema;
  const actions = ['init', 'status', 'start', 'progress', 'context', 'route', 'verify', 'gate', 'close',
    'git_status', 'git_create', 'git_diff', 'git_commit', 'git_verify', 'git_integrate', 'git_recover',
    'project_snapshot', 'architecture_sources', 'architecture_set', 'architecture_design_snapshot',
    'architecture_design_begin', 'architecture_design_save', 'board_create', 'board_update', 'board_move', 'engineering'];
  assert.deepEqual(Object.keys(targets), actions);
  assert.deepEqual(properties.action.enum, actions);
  assert.deepEqual(properties.layer.enum, layers);
  assert.deepEqual(properties.decisions.required, decisionKeys);
  assert.equal(properties.expectedState, undefined);
  await g.locked(async () => {
    for (const action of ['architecture_design_confirm', 'architecture_design_discard', 'git_unknown', '__proto__', 'constructor'])
      await assert.rejects(g.run({ action }), /Unknown action/);
    await assert.rejects(g.run(Object.create({ action: 'status' })), /Unknown action/);
  });
});
test('context changes invalidate verification and gate in the same response and persisted revision', async t => {
  const g = await fixture(t);
  await g.run(start);
  const read = { action: 'context', layer: 'docs', files: ['docs/overview.md'] };
  await g.run(read); await g.run(verify); await g.run(gate);
  const same = await g.run(read);
  assert.equal(same.state.status, 'ready');
  const changed = await g.run({ ...read, files: ['docs/architecture.md'] });
  assert.equal(changed.state.status, 'working');
  assert.equal(changed.state.gate, undefined);
  assert.equal(changed.state.verification, undefined);
  assert.deepEqual(changed.state, JSON.parse(await g.read('STATE.json')));
  await assert.rejects(g.run({ action: 'close' }), /gate required/);
});
test('task model preserves v1 intent order, unknown metadata and caller-owned snapshots', () => {
  const { idle, begin, progress, parseState, intentHash } = require('../plugin/task-state');
  const followUp = { id: 'queued', goal: 'Next', criteria: ['OK'] };
  const active = { ...begin(idle(followUp), start), custom: { preserved: true } };
  const expected = require('node:crypto').createHash('sha256').update(JSON.stringify([
    start.id, start.goal, start.criteria, [], [], start.goal, [], [], followUp, null
  ])).digest('hex');
  assert.equal(intentHash(active), expected);
  assert.deepEqual(parseState(JSON.stringify(active)), active);
  const updated = progress(Object.freeze(active), { current: 'Next', next: [], blocked: [] });
  assert.equal(updated.current, 'Next'); assert.equal(active.current, start.goal);
  assert.deepEqual(updated.custom, active.custom); assert.deepEqual(updated.followUp, followUp);
});
test('inconsistent task/status pairs do not mutate state or start a follow-up', async t => {
  const g = await fixture(t);
  for (const record of [{ ...(await g.state()), status: 'working' },
      { version: 1, task: start.id, status: 'idle', change: 'changes/active/feature-a' }]) {
    const raw = JSON.stringify(record);
    await g.write('STATE.json', raw);
    await assert.rejects(g.run(start), /Invalid task state/);
    assert.equal(await g.read('STATE.json'), raw);
  }
});
