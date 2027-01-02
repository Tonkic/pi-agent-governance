const {test}=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs/promises'), os=require('node:os'), path=require('node:path');
const {Governance}=require('../build/plugin/core'), {location}=require('../build/plugin/portfolio');
const {plan,topology,overlap}=require('../build/plugin/engineering');
const cli=require('../changes/active/super-agent/notification.json');
const web={request:'展示订单',analysis:'复用订单 API，新增订单页',criteria:['显示订单'],scope:['ui/'],tasks:[
  {key:'a',title:'定义订单',deliverable:'字段'}, {key:'b',title:'视觉核查',deliverable:'截图'},
  {key:'c',title:'订单页',deliverable:'页面',deps:['a','b'],writes:['ui/']},
  {key:'d',title:'订单模型',deliverable:'类型',deps:['a'],writes:['ui/types.ts']}]};
async function fixture(t) {
  const root=await fs.mkdtemp(path.join(process.env.PI_SCRATCH_DIR||os.tmpdir(),'super-'));
  const g=new Governance(root), data=path.join(os.homedir(),await location(g));
  await assert.rejects(fs.stat(data),/ENOENT/);
  t.after(async()=>{for (const dir of [data,root]) await fs.rm(dir,{recursive:true,force:true});});
  let v; const run=async(operation='snapshot',input={},expectedRevision=v?.revision)=>v=await new Governance(root).run({action:'engineering',operation,input,expectedRevision});
  const reserve=async(task,provider='local')=>{const x=await run('reserve',{task,provider,capacity:2});return {task,attempt:x.attempt,version:x.tasks.find(t=>t.code===task).version};};
  const report=(id,outcome='completed')=>run('report',{...id,outcome,output:'result',evidence:'test log'});
  const accept=async id=>{await report(id);return run('review',{...id,passed:true,review:'checked',evidence:'pass'});};
  await run(); return {run,g,data,reserve,report,accept};
}
test('R001 and CLI DAG: missing, cycle, scope, privacy and display IDs',()=>{
  const r=plan(require('../changes/active/super-agent/plan.json'));
  assert.equal(r.tasks.length,13); assert.equal(r.stages.length,9);
  assert.deepEqual(plan(cli).stages.map(s=>s.length),[2,1,1]);
  assert.throws(()=>topology([{id:'a',deps:['a']}]),/cycle/);
  assert.throws(()=>topology([{id:'a',deps:['b']}]),/Missing/);
  assert.throws(()=>plan({...web,scope:['../']}),/Unsafe/);
  assert.throws(()=>plan({...web,request:'password='+Date.now()}),/sensitive/);
  assert.ok(overlap(['ui/'],['UI/types.ts']));
});
test('web: fan-in, direct unlock, failed test, scoped retries, delivery and downstream invalidation',async t=>{
  const {run,reserve,accept,report}=await fixture(t);
  const p=await run('plan',web);assert.deepEqual(p.ready,['T001','T002']);
  const a=await reserve('T001'),b=await reserve('T002');
  await report(a);assert.deepEqual((await run()).ready,[]);
  await run('review',{...a,passed:true,evidence:'pass',review:'accepted'});
  assert.deepEqual((await run()).ready,['T004']);
  await report(b);await run('review',{...b,passed:false,evidence:'test',review:'mismatch',reason:'bad contrast'});
  assert.deepEqual((await run()).ready,['T004']);await accept(await reserve('T004'));
  await run('retry',{task:b.task,reason:'corrected contrast'});const b2=await reserve('T002');
  await assert.rejects(report(b),/Stale/);await accept(b2);assert.deepEqual((await run()).ready,['T003']);
  await accept(await reserve('T003'));const done=await run('deliver',{requirement:'R001',summary:'done',evidence:'integrated'});
  assert.equal(done.attempts.length,5);assert.equal(done.attempts[1].error,'bad contrast');
  await run('plan',{...cli,tasks:[{...cli.tasks[0],deps:['T003']}]});await accept(await reserve('T005'));
  await assert.rejects(run('replan',{task:'T001',deps:['T005'],reason:'cycle'}),/cycle/);
  const result=await run('replan',{task:'T002',deps:[],reason:'changed'});
  assert.equal(result.tasks[3].status,'accepted');assert.equal(result.tasks[4].status,'pending');assert.equal(result.deliveries.length,1);
  assert.equal(result.tasks[1].id,p.tasks[1].id);assert.equal(result.requirements[0].status,'active');
});
test('temporary delegations survive reopening and reject mismatched receipts',async t=>{
  const {run,reserve,report}=await fixture(t); const p=await run('plan',cli);
  await assert.rejects(reserve('T001','pi'),/temporary/);
  const id=await reserve('T001','subagent');assert.equal((await run()).recovery[0].attempt,id.attempt);
  await assert.rejects(run('reserve',{task:'T002',provider:'pi'},p.revision),/Stale/);
  await assert.rejects(reserve('T001'),/Not ready/);
  const receipt={...id,delegationId:'temporary-one'};await run('bind',receipt);
  await assert.rejects(run('report',{...receipt,files:['src/bad'],outcome:'completed'}),/read only/);
  await run('unknown',{...id,reason:'timeout'});await assert.rejects(run('retry',{task:id.task,reason:'again'}),/Reconcile/);
  await assert.rejects(report({...receipt,delegationId:'other'}),/receipt/);
  const first=await report(receipt), duplicate=await report(receipt);assert.equal(first.revision,duplicate.revision);assert.equal(duplicate.duplicate,true);
  await assert.rejects(run('deliver',{requirement:'R001'}),/Unaccepted/);
});
test('budgets, serialized writers and no subagent write delegation',async t=>{
  const {run,reserve,accept}=await fixture(t);await run('plan',web);
  await accept(await reserve('T001'));await accept(await reserve('T002'));
  await assert.rejects(reserve('T003','subagent'),/read only/);await reserve('T003');
  await assert.rejects(reserve('T004'),/Not ready/);
  await run('limits',{limit:1,budget:1});assert.deepEqual((await run()).ready,[]);
});
test('migration failure is atomic; verified legacy bytes retained; stale writer stopped',async t=>{
  const {g,data,run}=await fixture(t);await g.run({action:'init'});
  const file='.governance/board.json';await g.write(file,'broken');await run();await assert.rejects(run('plan',cli));
  await assert.rejects(fs.stat(data),/ENOENT/);const original=JSON.stringify({version:1,items:[{id:'old',title:'old',stage:'todo',description:'',blocker:'',taskId:null,gitTaskId:null}]});
  await g.write(file,original);await run();const p=await run('plan',cli);assert.equal(p.legacy.items[0].id,'old');
  assert.equal(await fs.readFile(path.join(data,`board-${p.legacy.hash}.bak`),'utf8'),original);
  const view=await g.run({action:'project_snapshot'});assert.equal(view.board.items[0].id,p.tasks[0].code);
  await assert.rejects(g.run({action:'board_create',id:'duplicate',expectedRevision:view.revision}),/read only/);
  await g.write(file,original+' ');await assert.rejects(run(),/Legacy board changed/);
});
test('Task batch budgets and upgrade of prior PI attempts without new session dispatch',async t=>{
  const {run,data}=await fixture(t);await run('plan',cli);await run('limits',{limit:2,budget:5});
  assert.deepEqual((await run('advance',{capacity:2})).dispatches,[]);
  const batch=await run('advance',{capacity:2,estimate:3,model:'fixture'});
  assert.equal(batch.dispatches.length,1);const {task,attempt,dispatch}=batch.dispatches[0];
  assert.deepEqual(dispatch.scope,{write:[]});assert.equal(dispatch.agent,'explorer');
  assert.match(dispatch.task,/只读/);assert.equal(dispatch.model,undefined);assert.equal(dispatch.action,undefined);
  assert.deepEqual((await run('advance',{capacity:2,estimate:3})).dispatches,[]);
  const file=path.join(data,'project.json'),prior=JSON.parse(await fs.readFile(file,'utf8'));
  prior.attempts[0].provider='pi';await fs.writeFile(file,JSON.stringify(prior));await run();
  const worker={sessionId:'session',messageId:'delivery',turnId:'turn',status:'interrupted'};
  await run('bind',{task,attempt,...worker});
  const message={kind:'task',targetSessionId:'session',id:'delivery',turnId:'turn',status:'interrupted'};
  const input={ready:true,worker,message};
  assert.equal((await run('receive',input)).tasks[0].status,'unknown');
  await assert.rejects(run('receive',{...input,worker:{...worker,messageId:'wrong'}}),/inconsistent/);
  worker.status=message.status='completed';message.result='final report';
  await assert.rejects(run('receive',input),/matching task/);
  message.result=`${task} ${attempt} final report`;
  const reported=await run('receive',input);assert.equal(reported.tasks[0].status,'verifying');
  assert.equal((await run('receive',input)).revision,reported.revision);
  await run('review',{task,attempt,passed:false,reason:'case missing',review:'revise',evidence:'test'});
  await run('retry',{task,reason:'new case'});assert.equal((await run('receive',input)).ignored,'stale');
});
test('Agent Forge architecture traces every business to sourced capabilities and interface contracts',async()=>{
  const {architecture}=require('../build/plugin/execution');
  const nodes=architecture(require('../changes/active/super-agent/architecture.json').nodes);
  const businesses=nodes.filter(n=>n.layer===0);
  assert.deepEqual(businesses.map(n=>n.title),['需求分析','任务规划','开发实施','测试验证','交付','WebUI','项目知识管理']);
  const targets=new Set(nodes.flatMap(n=>n.deps));
  for(const n of nodes){
    assert.equal(n.kind,'actual');
    if(n.layer)assert.ok(targets.has(n.id),`unreachable: ${n.id}`);
    if(n.layer<2)assert.ok(n.deps.length,`no support: ${n.id}`);
    else {
      assert.doesNotMatch(n.title,/入度|算法|原子存储|拓扑排序/);
      for(const key of ['entry','input','output','problem'])assert.ok(n.contract[key].trim(),n.id);
    }
  }
  for(const file of new Set(nodes.flatMap(n=>n.files)))assert.ok((await fs.stat(path.join(__dirname,'..',file))).isFile(),file);
});
test('interface contracts round-trip without inventing fields for legacy nodes',async t=>{
  const {run}=await fixture(t);await run('plan',web);
  const contract={entry:'read',input:'订单号',output:'发货状态',problem:'客户需要跟进发货进度'};
  const nodes=['orders','tracking','read'].map((id,layer)=>({id,layer,title:id,description:id,group:'orders',kind:'target',deps:[['tracking'],['read'],[]][layer]}));
  const save=(layer,c)=>run('architecture',{nodes:nodes.map(n=>n.layer===layer?{...n,contract:c}:n)});
  await assert.rejects(save(1,contract),/interface contract/);
  for(const input of ['',undefined,'\0','x'.repeat(1001)])await assert.rejects(save(2,{...contract,input}),/Invalid or sensitive/);
  await save(2,contract);
  const saved=(await run()).nodes;
  assert.deepEqual(saved[2].contract,contract);assert.equal(saved[0].contract,undefined);
  assert.equal((await save(2,undefined)).nodes[2].contract,undefined);
});
test('same-layer calls and fictitious sources fail; concurrent writes cannot both win', async t=>{
  const {run}=await fixture(t);const {revision}=await run('plan',web);
  const item={id:'order',group:'order',title:'Order',description:'Orders',kind:'target',layer:0,deps:['order']};
  await assert.rejects(run('architecture',{nodes:[item]}),/dependency/);
  await assert.rejects(run('architecture',{nodes:[{...item,kind:'actual',files:['missing.js'],deps:[]}]}),/ENOENT/);
  const results=await Promise.allSettled(['block','cancel'].map(op=>run(op,{task:'T001',reason:'test'},revision)));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal((await run()).tasks[2].status,'blocked');
});
test('abandoned commit does not become the delivered result; UUID is not a requirement code',async t=>{
  const {run,reserve,accept}=await fixture(t);
  const p=await run('plan',{...cli,tasks:[cli.tasks[0]]});const id=await reserve('T001');
  await run('report',{...id,outcome:'failed',output:'not ready',evidence:'failure',commit:'a'.repeat(40)});
  await run('retry',{task:id.task,reason:'redo'});await accept(await reserve('T001'));
  const result={summary:'analysis only',evidence:'checked'};
  await assert.rejects(run('deliver',{...result,requirement:p.requirements[0].id}),/transition/);
  const d=await run('deliver',{...result,requirement:'R001'});assert.equal(d.deliveries.length,1);
});
test('Git delivery binds clean verified coordinator and current attempt ancestry',async t=>{
  const {g}=await fixture(t);
  const git=new (require('../build/plugin/git').GitGovernance)(g.root);
  const cmd=(...args)=>git.git(g.root,args);
  await cmd('init','-b','main');await cmd('config','user.name','Test');await cmd('config','user.email','test@example.invalid');
  await g.write('.gitignore','.governance.lock\n');await cmd('add','.gitignore');await cmd('commit','-m','base');
  const id='delivery';const w=await g.run({action:'git_create',id,role:'coordinator',owner:'lead',goal:'notify',criteria:['test'],allowedPaths:['src/'],expectedHead:await git.head(g.root)});
  const owner=new Governance(w.worktree),data=path.join(os.homedir(),await location(owner));
  await assert.rejects(fs.stat(data),/ENOENT/);t.after(()=>fs.rm(data,{recursive:true,force:true}));
  let s;const run=async(operation,input)=>s=await owner.run({action:'engineering',operation,input,expectedRevision:s?.revision});
  await run('snapshot');await run('plan',{...cli,tasks:[{...cli.tasks[2],deps:[]}]});
  const {attempt}=await run('reserve',{task:'T001',provider:'local'});await owner.write('src/notify.js','module.exports=true;\n');
  const d=await g.run({action:'git_diff',id});const {head}=await g.run({action:'git_commit',id,expectedDiff:d.snapshot,message:`T001 ${attempt}`});
  await run('report',{task:'T001',attempt,version:1,files:['src/notify.js'],commit:head,outcome:'completed',output:'written',evidence:'fixture'});
  await run('review',{task:'T001',attempt,passed:true,evidence:'fixture',review:'checked'});
  const delivery={requirement:'R001',summary:'local',evidence:'combined',gitTaskId:id,commit:head};
  await assert.rejects(run('deliver',delivery),/verified/);
  assert.equal(await owner.read('src/notify.js'),'module.exports=true;\n');
  await g.run({action:'git_verify',id,expectedHead:head,passed:true,accepted:[true],evidence:'file checked',diffReview:'only src'});
  await assert.rejects(run('deliver',{...delivery,commit:'f'.repeat(40)}),/verified/);
  assert.equal((await run('deliver',delivery)).deliveries[0].commit,head);
});
test('llmdoc routes prerequisites without unrelated text; compact handoff bounds context',async t=>{
  const {run,g}=await fixture(t);
  const head='---\ndescription: test\nkind: guide\n';
  await g.write('llmdoc/core/model.mdx',head+'---\n# root');
  await g.write('llmdoc/core/order.mdx',head+'relations:\n  requires:\n    - core/model.mdx\ncode:\n  paths:\n    - ui/*.ts\n---\n# Never inline this');
  const files=['ui/order.ts'], docs=['llmdoc/core/model.mdx','llmdoc/core/order.mdx'];
  assert.deepEqual((await run('knowledge',{files})).documents,docs);await run();
  const first={...web.tasks[0],inputs:files};
  await run('plan',{...web,tasks:[first,{...web.tasks[1],deps:['a']}]});
  const compact=await run('advance',{compact:true});assert.equal(compact.legacy,undefined);assert.equal(compact.attempts,undefined);
  const {dispatch,attempt,task}=compact.dispatches[0];assert.match(dispatch.task,/order\.mdx/);assert.doesNotMatch(dispatch.task,/Never inline/);
  const key={task,attempt,version:1,delegationId:'one'};await run('bind',key);
  await run('report',{...key,evidence:'observed',output:'x'.repeat(600)+'not forwarded',outcome:'completed'});
  await run('review',{...key,passed:true,review:'checked',evidence:'ok'});
  const next=await run('advance');assert.doesNotMatch(next.dispatches[0].dispatch.task,/not forwarded/);
  await assert.rejects(run('bind',{task:'T002',attempt:next.dispatches[0].attempt,delegationId:'one'}),/Duplicate/);
  await g.write('llmdoc/core/model.mdx',head+'relations:\n  requires: [core/order.mdx]\n---\n');
  await assert.rejects(run('knowledge',{files}),/cyclic/);
});

async function repositoryFixture(t) {
  const {g:main,data}=await fixture(t);
  const git=new(require('../build/plugin/git').GitGovernance)(main.root);
  const cmd=(...args)=>git.git(main.root,args);
  await cmd('init','-b','main');
  await cmd('-c','user.name=Test','-c','user.email=test@example.invalid','commit','--allow-empty','-m','base');
  const add=async name=>{
    const root=path.join(main.root,name);
    await cmd('worktree','add','-b',name,root);
    const g=new Governance(root),dir=path.join(os.homedir(),await location(g));
    await assert.rejects(fs.stat(dir),/ENOENT/);
    t.after(()=>fs.rm(dir,{recursive:true,force:true}));
    return {g,file:path.join(dir,'project.json')};
  };
  const call=(g,operation='snapshot',input={},expectedRevision)=>g.run({action:'engineering',operation,input,expectedRevision});
  const start=async(g,request)=>call(g,'plan',{...web,request},(await call(g)).revision);
  return {main,data,add,call,start,cmd};
}
test('repository: empty main sees same-number histories, DAG and deliveries without migrating its board',async t=>{
  const {main,data,add,call,start}=await repositoryFixture(t);
  await main.run({action:'init'});
  const a=await add('feature-a'),b=await add('feature-b');
  const [left,right]=await Promise.all([start(a.g,'left'),start(b.g,'right')]);
  const before=await call(main);assert.equal(before.initialized,true);assert.equal(before.localInitialized,false);
  assert.deepEqual(before.ready,[]);assert.equal(before.tasks.length,8);assert.equal(new Set(before.tasks.map(x=>x.code)).size,8);
  assert.deepEqual(new Set(before.stages.flat()),new Set(before.tasks.map(x=>x.id)));
  assert.ok(before.requirements.every(r=>/^R001@[a-f0-9]{8}$/.test(r.code)));
  assert.deepEqual(before.events.map(e=>e.target),before.requirements.map(r=>r.code));
  const [ra,rb]=await Promise.all([[a,left],[b,right]].map(([x,v])=>call(x.g,'reserve',{task:'T001'},v.revision)));
  const after=await call(main);assert.equal(after.revision,before.revision);assert.notEqual(after.viewRevision,before.viewRevision);
  assert.deepEqual(after.recovery,[]);assert.equal(after.attempts.length,2);
  const own=await call(a.g);assert.deepEqual(own.recovery.map(r=>r.attempt),[ra.attempt]);assert.deepEqual(own.ready,['T002']);
  await assert.rejects(call(a.g,'reserve',{task:own.tasks.find(x=>x.worktree&&x.status==='ready').code},own.revision),/Missing/);
  await assert.rejects(call(a.g,'report',{task:'T001',attempt:rb.attempt},own.revision),/Stale/);
  assert.equal((await call(a.g,'snapshot',{localOnly:true})).attempts.length,1);
  const compact=await call(main,'snapshot',{compact:true});assert.equal(compact.attempts,undefined);assert.equal(compact.requirements.length,2);
  const snap=await main.run({action:'project_snapshot'});assert.equal(snap.engineering.viewRevision,after.viewRevision);
  await main.run({action:'board_create',id:'local',title:'legacy',expectedRevision:snap.revision});
  assert.ok((await main.run({action:'project_snapshot'})).board.items.some(i=>i.id==='local'));
  await assert.rejects(fs.stat(data),/ENOENT/);
  const newLocal=await start(main,'main');assert.equal(newLocal.requirements.length,1);
  assert.equal((await call(main)).requirements.length,3);
  assert.equal(JSON.parse(await fs.readFile(a.file,'utf8')).requirements.length,1);
});
test('repository: independent clone, stale or corrupt peer and detached worktrees',async t=>{
  const {main,add,call,start,cmd}=await repositoryFixture(t);
  const a=await add('good'),b=await add('bad');await start(a.g,'good');await start(b.g,'bad');
  await cmd('-C',a.g.root,'switch','--detach');
  const clone=new Governance(path.join(main.root,'clone'));
  await cmd('clone','--local',main.root,clone.root);
  assert.equal((await call(clone)).initialized,false);
  await b.g.write('.governance/board.json','{}');
  for(const corrupt of [false,true]){
    if(corrupt)await fs.writeFile(b.file,'{');
    const s=await call(main);assert.equal(s.warnings.length,1);assert.equal(s.requirements.length,1);
    assert.equal(s.requirements[0].title,'good');assert.match(s.worktrees[1].label,/detached/);
  }
});

test('project view can reference a peer diagram without importing its baseline, local graph wins',async t=>{
  const {main,add,call,start,data}=await repositoryFixture(t);
  const a=await add('feature');const plan=await start(a.g,'peer');
  const node={id:'flow',group:'flow',title:'Peer flow',layer:0,description:'flow',kind:'actual',files:['peer.txt'],deps:[]};
  await a.g.write('peer.txt','peer');await call(a.g,'architecture',{nodes:[node]},plan.revision);
  const snap=async()=> (await main.run({action:'project_snapshot',checkSources:true})).engineering;
  const p=await snap();assert.equal(p.reference.label,'feature');assert.equal(p.reference.nodes[0].title,'Peer flow');
  assert.deepEqual(p.nodes,[]);assert.deepEqual(p.stale,[]);assert.equal(p.fingerprints,undefined);
  assert.equal((await call(main)).reference,undefined);await assert.rejects(fs.stat(data),/ENOENT/);
  const own=await start(main,'primary');await main.write('peer.txt','local');
  await call(main,'architecture',{nodes:[{...node,title:'Local flow'}]},own.revision);
  const local=await snap();assert.equal(local.reference,undefined);assert.equal(local.nodes[0].title,'Local flow');
  assert.equal((await call(a.g)).nodes[0].title,'Peer flow');
});
