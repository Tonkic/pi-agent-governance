'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {EventEmitter}=require('node:events');
const {once}=require('node:events');
const {spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..'), dir=path.resolve(process.argv[2]);
const events=new EventEmitter(), tools=new Map(), commands=new Map(), session={id:'active',mode:'agent',source:'desktop',projectPath:root};
const ctx={sessionId:session.id};let opened='';
global.pi={events,agent:{registerTool(t){tools.set(t.name,t);},unregisterTool(k){tools.delete(k);}},commands:{register(c){commands.set(c.id,c);},unregister(k){commands.delete(k);}},
  desktop:{listOperations:()=>[{id:'session/get'}],invoke(q){assert.deepEqual(q,{operation:'session/get',args:[{id:'active',messageLimit:1,contentLimit:1}]});return {result:{session}};}},
  workspace:{get:()=>({path:root})},shell:{openExternal(url){assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/panel\/#\w{64}$/.test(url));opened=url;}}};
const plugin=require(path.join(dir,'main.js'));
async function test(){
  await plugin.onLoad();try{
    assert.equal(tools.size,2);assert.equal(commands.size,1);assert.equal(events.listenerCount('workspace:changed'),1);
    const invoke=(a,c=ctx)=>tools.get('governance').execute(a,c),status={action:'status'};
    assert.equal((await invoke(status)).result.task,require('../STATE.json').task);
    for(const c of [{},{sessionId:'other'},{...ctx,signal:{aborted:true}}])assert.equal((await invoke(status,c)).ok,false);
    for(const key of ['scheduledRun','worktree','readOnlyReason','remoteWorkspace','remoteHostKey']){session[key]=true;assert.equal((await invoke(status)).ok,false);delete session[key];}
    assert.equal((await invoke({action:'architecture_design_confirm'})).ok,false);
    const entry=a=>plugin.onPanelInvoke('governance.entry',a);const view=await entry(status);assert.ok(view.ok&&!view.result.open&&!opened);
    const open={action:'open',confirmed:true,revision:view.result.revision};assert.equal((await entry({...open,url:'invalid'})).ok,false);
    assert.equal((await tools.get('governance_ui').execute({action:'open'},ctx)).ok,false);
    const reply=await entry(open);assert.ok(reply.ok&&reply.result.open&&opened);assert.ok(!JSON.stringify(reply).includes('#'));
    const first=opened;await commands.get('governance.open').run();assert.ok(first===opened);assert.equal((await fetch(first)).status,200);
    events.emit('workspace:changed');assert.equal((await entry(open)).ok,false);assert.equal((await entry(status)).result.open,false);
    await assert.rejects(fetch(first,{signal:AbortSignal.timeout(2500)}));
    console.log('PASS PI Rust host bindings, native CLI, session isolation, stale revision, reuse and switch revocation');
  }finally{await plugin.onUnload();delete global.pi;}
  assert.equal(tools.size+commands.size+events.listenerCount('workspace:changed'),0);
  const child=spawn(path.join(dir,'governance.exe'),['--workspace',root,'--pi-serve'],{windowsHide:true});const end=once(child,'exit');
  const kill=setTimeout(()=>child.kill(),10000);try{await once(child.stdout,'data');child.stdin.end();assert.equal((await end)[0],0);}finally{clearTimeout(kill);if(child.exitCode===null)child.kill();}
  assert(!fs.existsSync(path.join(dir,'runtime')));
  console.log('PASS PI child shuts down on host pipe EOF');
}
test().catch(e=>{console.error(String(e.stack||e).replace(/#[0-9a-f]{64}/ig,'#redacted').slice(0,1200));process.exitCode=1;});
