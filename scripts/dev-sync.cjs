'use strict';
// A development folder, not an installer. PI watches the stable root and ignores
// dist/. Only one rename (the root manifest) makes a complete snapshot visible.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { safeFile, containsCredential } = require('./release-safety.cjs');
const { piFiles, sha256 } = require('./build-distributions.cjs');
const { runPlan } = require('./checks.cjs');
const { fromScope } = require('./check-plan.cjs');
const root = path.resolve(__dirname, '..');
const id = 'io.github.tonkic.agent-governance';
const owner = `agent-forge-development-v1:${id}\n`;
const hashPattern = /^[0-9a-f]{64}$/;
function check(ok, message) { if (!ok) throw Error(message); }
function read(dir, name) {
  const file = safeFile(dir, name);
  const stat = fs.lstatSync(file);
  check(stat.isFile() && stat.size <= 8 * 1024 * 1024, 'Invalid development file: ' + name);
  const bytes = fs.readFileSync(file);
  check(!containsCredential('', bytes, process.env.GITHUB_TOKEN), 'Credential-like development input');
  return bytes;
}
function capture(dir, names = piFiles) {
  const files = new Map(names.map(name => [name, read(dir, name)]));
  const hash = sha256(JSON.stringify([...files].map(([name, data]) => [name, sha256(data)])));
  const manifest = JSON.parse(files.get('manifest.json'));
  check(manifest.id === id && manifest.main === 'main.js' && /^\d+\.\d+\.\d+$/.test(manifest.version), 'Unexpected plugin identity');
  function locate(file) {
    check(files.has(file), 'Entry outside deployment list: ' + file);
    return `dist/${hash}/${file}`;
  }
  manifest.main = locate(manifest.main);
  manifest.icon = locate(manifest.icon);
  manifest.ui.panel = locate(manifest.ui.panel);
  for (const view of manifest.contributes.views) view.entry = locate(view.entry);
  for (const skill of manifest.contributes.skills) skill.path = locate(skill.path);
  return { files, hash, manifest, text: JSON.stringify(manifest, null, 2) + '\n' };
}
function inventory(dir, rel = '', names = []) {
  const base = rel ? safeFile(dir, rel) : dir;
  for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
    const name = rel ? rel + '/' + entry.name : entry.name;
    check(!entry.isSymbolicLink() && (entry.isDirectory() || entry.isFile()), 'Unsafe snapshot entry');
    if (entry.isDirectory()) inventory(dir, name, names);
    else names.push(name);
  }
  return names.sort();
}
function inspect(dir, hash) {
  check(hashPattern.test(hash), 'Invalid development snapshot id');
  const folder = safeFile(dir, 'dist/' + hash);
  const snapshot = capture(folder, inventory(folder));
  check(snapshot.hash === hash, 'Development snapshot was modified');
  return snapshot;
}
function atomic(dir, name, data) {
  const temp = safeFile(dir, `dist/${randomUUID()}.tmp`);
  fs.writeFileSync(temp, data, { flag: 'wx' });
  try { fs.renameSync(temp, safeFile(dir, name)); }
  finally { fs.rmSync(temp, { force: true }); }
}
function initialize(dir) {
  const parent = path.dirname(dir);
  check(path.isAbsolute(dir) && dir !== parent, 'Expected absolute development folder');
  safeFile(path.parse(dir).root, path.relative(path.parse(dir).root, dir).split(path.sep).join('/'));
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(parent, { recursive: true });
    fs.mkdirSync(dir);
    fs.mkdirSync(path.join(dir, 'dist'));
    fs.writeFileSync(path.join(dir, 'dist', 'owner'), owner, { flag: 'wx' });
  }
  check(fs.readdirSync(dir).every(name => ['manifest.json','dist'].includes(name)) &&
    read(dir, 'dist/owner').toString() === owner, 'Refusing foreign development folder');
}
function current(dir) {
  if (!fs.existsSync(safeFile(dir, 'manifest.json'))) return null;
  const text = read(dir, 'manifest.json').toString();
  const hash = /^dist\/([0-9a-f]{64})\/main\.js$/.exec(JSON.parse(text).main)?.[1];
  const snapshot = inspect(dir, hash);
  check(snapshot.text === text, 'Refusing modified development manifest');
  return snapshot;
}
function publish(dir, next, baseline) {
  initialize(dir);
  const lock = safeFile(dir, 'dist/deploy.lock');
  fs.writeFileSync(lock, String(process.pid), { flag:'wx' });
  try {
    const previous = current(dir);
    if (baseline !== undefined) check((previous?.hash ?? null) === baseline, 'Development target changed during checks');
    if (!next) {
      check(previous, 'No active development version');
      next = inspect(dir, read(dir, `dist/${previous.hash}.previous`).toString());
    }
    if (previous?.hash === next.hash) return 'unchanged';
    if (previous) {
      check(JSON.stringify(previous.manifest.permissions) === JSON.stringify(next.manifest.permissions) &&
        JSON.stringify(previous.manifest.fs) === JSON.stringify(next.manifest.fs), 'Permission change requires a new reviewed development load');
    }
    const dest = safeFile(dir, `dist/${next.hash}`);
    if (!fs.existsSync(dest)) {
      // Stage beside the watched root, on the same volume. Writing the whole
      // tree inside it can overflow Windows' notification buffer (null filename).
      const stage = fs.mkdtempSync(path.join(path.dirname(dir), 'forge-staging-'));
      try {
        for (const [name, data] of next.files) {
          const target = safeFile(stage, name);
          fs.mkdirSync(path.dirname(target), { recursive:true });
          fs.writeFileSync(target, data, { flag:'wx' });
        }
        fs.renameSync(stage, dest);
      } finally { if (fs.existsSync(stage)) fs.rmSync(stage, { recursive:true, force:true }); }
    }
    const verified = inspect(dir, next.hash);
    check(verified.text === next.text, 'Staged manifest changed');
    if (previous) atomic(dir, `dist/${next.hash}.previous`, previous.hash);
    atomic(dir, 'manifest.json', verified.text);
    return 'switched';
  } finally { fs.unlinkSync(lock); }
}
function sync(dir, { source = root, run = args => execFileSync(process.execPath, args, {cwd:source,stdio:'inherit'}), git } = {}) {
  check(!process.env.CI && !process.env.GITHUB_ACTIONS || source !== root, 'Development sync is local only');
  const plugin = path.join(source,'plugin');
  let tested, baseline = null;
  if (fs.existsSync(dir)) { initialize(dir); baseline = current(dir)?.hash ?? null; }
  runPlan(fromScope('full'), { directory:source, git, run(args) {
    run(args);
    if (args[0] === 'scripts/build.cjs') tested = capture(plugin);
  }});
  check(tested && tested.hash === capture(plugin).hash, 'Plugin changed during verification; run again');
  return publish(dir, tested, baseline);
}
function main(args) {
  check(process.platform==='win32' && path.isAbsolute(process.env.LOCALAPPDATA || ''), 'Windows LOCALAPPDATA required');
  check(!process.env.CI && !process.env.GITHUB_ACTIONS, 'Development deployment is local only');
  const dir = path.join(process.env.LOCALAPPDATA, 'AgentForge', 'dev');
  check(args.length===1 && ['sync','rollback','status'].includes(args[0]), 'Use sync, status or rollback');
  const action = args[0];
  if (action==='sync') console.log('Agent Forge:',sync(dir));
  else {
    check(fs.existsSync(dir), 'No development copy; run npm run dev:sync');
    initialize(dir);
    if (action==='rollback') console.log('Agent Forge:',publish(dir));
  }
  const active = current(dir);
  console.log(JSON.stringify({directory:dir, version:active?.manifest.version, digest:active?.hash, mode:'development-folder'}));
}
module.exports = {capture, current, initialize, publish, sync};
if (require.main===module) { try {main(process.argv.slice(2));} catch (error) {console.error(error.message);process.exitCode=1;} }
