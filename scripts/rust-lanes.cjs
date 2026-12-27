'use strict';
// Opt-in only. Build a fresh executable outside the repository, never ship it.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { gitHistory } = require('../build/plugin/git-history');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'build/plugin/renderer/graph-model.js'), 'utf8');
const lanes = require('node:vm').runInThisContext(`(() => { ${source}\nreturn historyLanes; })()`);
function encode(rows, main) {
  const ids = new Map();
  const id = sha => { if (!ids.has(sha)) ids.set(sha, ids.size); return ids.get(sha); };
  const lines = [Array.from(main, id).join(' ')];
  for (const row of rows) lines.push([id(row.sha), ...row.parents.map(id)].join(' '));
  return { input: lines.join('\n') + '\n', keys: [...ids.keys()] };
}
function fixture(count) {
  const main = new Set(), rows = [];
  for (let i = 0; i < count; i++) {
    if (i % 4 === 0) main.add(String(i));
    const next = i % 4 === 0 ? [i + 4, i + 1, i + 2] : [i + 1];
    rows.push({ sha: String(i), parents: next.map(String) });
  }
  return [rows, main];
}
function median(fn) {
  const times = [];
  fn();
  for (let i = 0; i < 11; i++) {
    const start = performance.now(); fn(); times.push(performance.now() - start);
  }
  return times.sort((a, b) => a - b)[5].toFixed(3);
}
async function run() {
  const tmp = fs.mkdtempSync(path.join(process.env.PI_SCRATCH_DIR || os.tmpdir(), 'lane-pilot-'));
  try {
    const exe = path.join(tmp, process.platform === 'win32' ? 'lanes.exe' : 'lanes');
    execFileSync('rustc', ['--edition=2021', '-Dwarnings', '-O', path.join(__dirname, 'rust/history_lanes.rs'), '-o', exe], { cwd: tmp, timeout: 60000 });
    function invoke(input) {
      return JSON.parse(execFileSync(exe, [], { input, cwd: tmp, timeout: 5000, encoding: 'utf8', stdio: 'pipe' }));
    }
    function native(rows, main) {
      const { input, keys } = encode(rows, main);
      const result = invoke(input);
      result.pending = new Map(result.pending.map(([id, lane]) => [keys[id], lane]));
      return result;
    }
    const page = await gitHistory(root, { action: 'list' });
    assert.equal(page.status, 'ready');
    const actual = [page.commits, new Set(page.mainline.commits)];
    const wide = [{ sha: 'tip', parents: Array.from({ length: 63 }, (_, i) => String(i)) }];
    for (const args of [actual, [[], new Set()], [wide, new Set(['tip'])], ...[1, 2, 3, 4, 100, 999, 5000].map(fixture)]) {
      assert.deepEqual(native(...args), lanes(...args));
    }
    wide[0].parents.push('overflow');
    assert.throws(() => native(wide, new Set(['tip'])), /lane limit/);
    assert.throws(() => lanes(wide, new Set(['tip'])), /Lane display limit/);
    for (const input of ['\n1 1\n', '\n1\n1\n', 'invalid\n', '\n0 ' + '1 '.repeat(65)])
      assert.throws(() => invoke(input), /invalid|limit/);
    console.log('PASS: 10 parity cases including current Git page and 5000 rows; rejected overflow and malformed input');
    for (const args of [actual, fixture(5000)]) console.log(`${args[0].length} rows: TS ${median(() => lanes(...args))} ms; Rust process including IPC ${median(() => native(...args))} ms`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); }
}
run().catch(error => { console.error(error.message); process.exitCode = 1; });
