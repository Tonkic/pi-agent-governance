'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { fixture } = require('./pi-fixture.cjs');
const { Governance } = require('../build/plugin/core');
test('PI tool stays in its calling session project when the visible workspace differs', async t => {
  const f = await fixture(t), before = await fs.readFile(path.join(f.b, 'STATE.json'), 'utf8');
  const answer = await f.tool.execute({ action: 'progress', current: 'Changed in original session', next: [], blocked: [] }, { sessionId: 'origin' });
  assert.equal(answer.ok, true, answer.error); assert.equal(answer.result.current, 'Changed in original session');
  assert.equal((await new Governance(f.a).run({ action: 'status' })).current, 'Changed in original session');
  assert.equal(await fs.readFile(path.join(f.b, 'STATE.json'), 'utf8'), before);
  assert.equal(f.calls.length, 1); assert.equal(f.calls[0].operation, 'session/get');
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls[0].args)), [{ id: 'origin', messageLimit: 1, contentLimit: 1 }]);
  assert.equal((await f.adapter.onPanelInvoke('governance.snapshot', {})).ok, false);
  const browser = await f.command().run();
  assert.equal(browser.workspace, f.b); assert.equal(browser.opened, true);
});
test('PI missing, foreign, canceled and unsupported caller contexts never fall back to another project', async t => {
  for (const kind of ['missing', 'foreign', 'no-project', 'remote', 'worktree', 'unavailable', 'canceled']) {
    const f = await fixture(t), before = await fs.readFile(path.join(f.b, 'STATE.json'), 'utf8');
    if (kind === 'foreign') f.session.id = 'someone-else';
    if (kind === 'no-project') delete f.session.projectPath;
    if (kind === 'remote') f.session.remoteWorkspace = {};
    if (kind === 'worktree') f.session.worktree = {};
    if (kind === 'unavailable') f.pi.desktop.listOperations = async () => [];
    const answer = await f.tool.execute({ action: 'progress', current: 'Must not change', next: [], blocked: [] }, kind === 'missing' ? undefined : { sessionId: 'origin', signal: { aborted: kind === 'canceled' } });
    assert.equal(answer.ok, false, kind); assert.equal(await fs.readFile(path.join(f.b, 'STATE.json'), 'utf8'), before);
  }
});
test('PI visible workspace must be absolute; never resolve a relative host value through cwd', async t => {
  const f = await fixture(t);
  for (const value of ['.', 'relative-project', '', 42, null, 'invalid\0path']) {
    f.pi.workspace.get = async () => ({ path: value });
    await assert.rejects(f.command().run(), /Open a project/);
  }
  assert.equal(f.opened.length, 0);
  f.session.projectPath = '.';
  assert.equal((await f.tool.execute({ action: 'status' }, { sessionId: 'origin' })).ok, false);
  assert.equal((await f.ui.execute({ action: 'open', confirmed: true }, { sessionId: 'origin' })).ok, false);
});

async function collectionFixture(t,count=1) {
  const f=await fixture(t), g=new Governance(f.a);
  const dir=path.join(require('node:os').homedir(),await require('../build/plugin/portfolio').location(g));
  await assert.rejects(fs.stat(dir),/ENOENT/);
  t.after(()=>fs.rm(dir,{force:true,recursive:true}));
  const action='engineering';let s=await g.run({action,operation:'snapshot'});
  const run=async(operation,input={})=>s=await g.run({action,operation,input,expectedRevision:s.revision});
  await run('plan',require('../changes/active/super-agent/notification.json'));
  const {dispatches}=await run('advance',{capacity:count});
  // Only existing v0.17 records can still receive session callbacks.
  const file=path.join(dir,'project.json'), prior=JSON.parse(await fs.readFile(file,'utf8'));
  for(const a of prior.attempts)a.provider='pi';
  await fs.writeFile(file,JSON.stringify(prior));await run('snapshot');
  const messages=[];
  for(const [i,d] of dispatches.entries()) {
    const sessionId='worker'+i,messageId='m'+i,turnId='turn'+i;
    await run('bind',{task:d.task,attempt:d.attempt,sessionId,messageId,turnId});
    messages.push({pluginId:'pi.session-orchestrator',sourceSessionId:'origin',targetSessionId:sessionId,id:messageId,turnId,
      kind:'task',status:'completed',content:d.dispatch.task,result:`${d.task} ${d.attempt} evidence`});
  }
  const reads=[], entered=Promise.withResolvers();
  const read=f.pi.desktop.invoke;
  f.pi.desktop.listOperations=async()=>[{id:'session/get'},{id:'session/collaboration/result'}];
  f.pi.desktop.invoke=async request=>{
    if(request.operation==='session/get')return read(request);
    assert.equal(request.operation,'session/collaboration/result');
    const [selector]=request.args;
    reads.push(selector);entered.resolve();return f.reply(selector);
  };
  const collect=(timeoutMs=2000,signal=undefined)=>f.tool.execute({action,operation:'collect',expectedRevision:s.revision,input:{requirement:'R001',timeoutMs}},{sessionId:'origin',signal});
  const end=(turnId='turn0')=>f.events.get('session:turnEnded')({sessionId:'worker0',turnId,reason:'completed'});
  return Object.assign(f,{run,collect,reads,end,entered:entered.promise,messages,dispatches});
}
test('PI event wakes live collection, exact read and verification unlock only the direct successor',async t=>{
  const f=await collectionFixture(t);let settled=false;
  f.reply=()=>settled?{ready:true,message:f.messages[0]}:{ready:false};
  const pending=f.collect();await f.entered;
  f.end('old');await new Promise(resolve=>setImmediate(resolve));assert.equal(f.reads.length,1);
  assert.equal((await f.run('snapshot')).recovery.length,1); // no lock held during wait
  settled=true;f.end();f.end();const reply=await pending;assert.ok(reply.ok,reply.error);
  assert.equal(reply.result.reason,'event');assert.equal(reply.result.reports[0].status,'verifying');
  assert.equal(reply.result.reports[0].input,undefined);
  assert.deepEqual(f.reads,[{sessionId:'worker0',messageId:'m0'},{sessionId:'worker0',messageId:'m0'}]);
  await f.run('snapshot');assert.deepEqual((await f.run('review',{task:'T001',attempt:f.dispatches[0].attempt,passed:true,evidence:'result',review:'pass'})).ready,['T002','T003']);
  assert.equal((await f.collect()).result.reason,'idle');assert.equal(f.reads.length,2);
});
test('PI collection reconciles missed and early events once, leaves timed-out work alone',async t=>{
  const f=await collectionFixture(t);f.reply=()=>({ready:false});
  const timeout=await f.collect(10);assert.equal(timeout.result.reason,'deadline');assert.equal(timeout.result.recovery.length,1);assert.equal(f.reads.length,2);
  f.reply=()=>{if(f.reads.length===3) f.end();return f.reads.length===5?{ready:true,message:f.messages[0]}:{ready:false}};
  const done=await f.collect(50);assert.equal(done.result.collected.length,1);assert.equal(f.reads.length,5);
});
test('PI receipts cannot cross origin or contaminate siblings, MCP cannot inject collection',async t=>{
  const f=await collectionFixture(t,2);f.messages[0].sourceSessionId='foreign';
  f.reply=({messageId})=>({ready:true,message:f.messages.find(m=>m.id===messageId)});
  const v=(await f.collect(0)).result;assert.deepEqual(v.collected,[f.dispatches[1].attempt]);assert.deepEqual(v.unavailable,[f.dispatches[0].attempt]);
  await f.run('snapshot');await assert.rejects(f.run('collect',{receipts:f.messages}),/authenticated/);
  f.messages[0].sourceSessionId='origin';f.messages[0].result='unbound report';
  assert.equal((await f.collect(0)).result.unavailable.length,1);
  const state=await f.run('snapshot');assert.equal(state.attempts[0].status,'running');assert.equal(state.attempts[1].status,'verifying');
});
test('PI cancellation, project change, stale revision and unload fence outstanding reads',async t=>{
  for(const reason of ['cancel','switch','revision','unload','rebind']){
    const f=await collectionFixture(t);const controller=new AbortController();const delayed=Promise.withResolvers();
    f.reply=()=>delayed.promise;
    const pending=f.collect(2000,controller.signal);await f.entered;
    if(reason==='cancel')controller.abort();
    if(reason==='switch')await f.events.get('workspace:changed')();
    if(reason==='revision')await f.run('limits',{limit:2});
    if(reason==='unload')await f.adapter.onUnload();
    if(reason==='rebind')f.session.projectPath=f.b;
    delayed.resolve({ready:true,message:f.messages[0]});
    assert.equal((await pending).ok,false,reason);assert.equal((await f.run('snapshot')).attempts[0].status,'running');
  }
});
test('single pinned SessionTask.wait fallback preserves unknown outcome and deduplicates',async t=>{
  const f=await collectionFixture(t);f.pi.desktop.listOperations=async()=>[{id:'session/get'}];
  assert.match((await f.collect()).error,/SessionTask.wait/);
  const message=f.messages[0],worker={sessionId:'worker0',messageId:'m0',status:'completed',turnId:'turn0'};
  const v=await f.run('receive',{action:'wait',timedOut:true,results:[null],workers:[worker]});assert.equal(v.pending,true);assert.equal(v.recovery.length,1);
  const input={action:'wait',timedOut:false,results:[{ready:true,message}],workers:[worker]};
  assert.equal((await f.run('receive',input)).tasks[0].status,'verifying');assert.equal((await f.run('receive',input)).duplicate,true);
});
