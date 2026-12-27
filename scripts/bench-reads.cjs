'use strict';
const path = require('node:path');
const child = require('node:child_process');
const { panelInvoke } = require('../build/plugin/panel');
const root = path.resolve(__dirname, '..');
const original = child.execFile;
let calls = 0;
async function measure(channel, payload) {
  const times = [], processes = [];
  for (let i = 0; i <= 20; i++) {
    calls = 0;
    const start = performance.now();
    const result = await panelInvoke(root, 'governance.' + channel, payload);
    times.push(performance.now() - start);
    processes.push(calls);
    if (result.boardError || result.architectureError || (channel === 'gitHistory' && result.status !== 'ready'))
      throw Error(`Invalid benchmark fixture: ${channel}`);
  }
  const first = times.shift();
  times.sort((a, b) => a - b);
  return { channel, firstMs: +first.toFixed(2), medianMs: +((times[9] + times[10]) / 2).toFixed(2),
    p95Ms: +times[18].toFixed(2), maxGitCalls: Math.max(...processes) };
}
async function main() {
  child.execFile = function (name, ...args) {
    if (name === 'git') calls++;
    return original.call(this, name, ...args);
  };
  try {
    const results = [];
    for (const [channel, payload] of [['snapshot', {}], ['project', {}], ['documents', { action: 'list' }], ['gitHistory', { action: 'list', limit: 100 }]])
      results.push(await measure(channel, payload));
    console.table(results);
    console.log(`Node peak RSS (KiB, excludes child processes): ${process.resourceUsage().maxRSS}`);
  } finally { child.execFile = original; }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
