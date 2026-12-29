'use strict';
// Runs the delivered binary only; all writes use a new disposable project.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const assert = require('node:assert/strict'), cp = require('node:child_process');
const { once } = require('node:events');
const { Governance } = require('../plugin/runtime/core');
const exe = path.resolve(process.argv[2]);
const root = fs.realpathSync.native(path.resolve(__dirname, '..'));
const options = { encoding: 'utf8', windowsHide: true, timeout: 30000, stdio: 'pipe', maxBuffer: 4194304 };
const run = (workspace, mode, input) => cp.execFileSync(exe, ['--workspace', workspace, mode], { ...options, input });
const call = (workspace, args) => JSON.parse(run(workspace, '--command', JSON.stringify(args)));
function hostBoundaries(dir) {
  const exec = (args,v) => JSON.parse(cp.execFileSync(exe,args,{...options,input:JSON.stringify(v)}));
  const auth=(a,v={})=>exec(['--workspace',dir,'--action',a],v).result;
  const hook=(host,v={})=>exec(['--hook',host],{session_id:'fixture',cwd:dir,hook_event_name:'SessionStart',prompt:'do-not-echo',...v});
  for(const host of ['codex','claude-code']) {
    const reply=hook(host,{cwd:path.join(dir,'changes'),hook_event_name:'UserPromptSubmit'}).hookSpecificOutput;
    assert.equal(reply.hookEventName,'UserPromptSubmit');assert.match(reply.additionalContext,/roundtrip/);assert.doesNotMatch(reply.additionalContext,/do-not-echo/);
  }
  const nested=path.join(dir,'nested');fs.mkdirSync(path.join(nested,'.git'),{recursive:true});
  for(const data of [{cwd:nested},{session_id:''},{cwd:'relative'},{hook_event_name:'Stop'},{prompt:'X'.repeat(66000)}]) assert.throws(()=>hook('codex',data));
  assert.equal(auth('authority').authority,'local');assert.equal(auth('inspect').available,true);
  assert.equal(auth('read',{path:'README.md'}).result.content,fs.readFileSync(path.join(dir,'README.md'),'utf8'));
  assert.throws(()=>auth('read',{path:'../README.md'}));
  const b={repository:'owner/project',branch:'main'};
  assert.throws(()=>auth('bind',b));assert.throws(()=>auth('bind',{...b,confirmed:true,branch:'../main'}));
  const priv=path.join(dir,'.remote-local');fs.mkdirSync(priv,{recursive:true});const cfg=path.join(priv,'github.json');
  fs.writeFileSync(cfg,'{');assert.throws(()=>auth('authority'));assert.throws(()=>auth('read',{path:'README.md'}));
  fs.writeFileSync(cfg,JSON.stringify({version:1,...b}));assert.equal(auth('authority').available,'unchecked');
  assert.throws(()=>auth('publish',{}));assert.throws(()=>auth('read',{path:'docs/password.md',token:'do-not-echo'}),e=>!String(e.stdout+e.stderr).includes('do-not-echo'));
  fs.unlinkSync(cfg);
  console.log('PASS Rust hooks, nested checkout guard, local authority, malformed binding, confirmation and private input');
}
async function managedGit() {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(process.env.PI_SCRATCH_DIR || os.tmpdir(), 'native-git-')));
  const git = (base, ...args) => cp.execFileSync('git', ['-c','core.hooksPath=/dev/null', ...args], {...options,cwd:base}).trim();
  const invoke = args => call(dir, args);
  try {
    git(dir,'init','-b','main'); git(dir,'config','user.name','Fixture'); git(dir,'config','user.email','fixture@example.invalid'); git(dir,'config','core.autocrlf','false');
    fs.writeFileSync(path.join(dir,'a.txt'),'base\n'); git(dir,'add','a.txt'); git(dir,'commit','-m','base');
    const base=git(dir,'rev-parse','HEAD');
    const priv=path.join(dir,'.remote-local');fs.mkdirSync(priv);fs.writeFileSync(path.join(dir,'.gitignore'),'/.remote-local/\n');
    fs.writeFileSync(path.join(priv,'github.json'),JSON.stringify({version:1,repository:'owner/project',branch:'main'}));
    const digest=require('node:crypto').createHash('sha256').update(JSON.stringify(['owner/project','main'])).digest('hex');
    const journal=path.join(priv,`github-push-${digest}.json`), pending=JSON.stringify({status:'unknown',target:'agent/submission',head:base,authorityHead:base});
    fs.writeFileSync(journal,pending);
    const attempt=()=>cp.spawnSync(exe,['--workspace',dir,'--action','publish'],{...options,input:JSON.stringify({confirmed:true,target:'agent/new',expectedHead:base})});
    fs.unlinkSync(path.join(dir,'.gitignore'));
    assert.match(attempt().stderr,/local git guard/);
    fs.writeFileSync(path.join(dir,'.gitignore'),'/.remote-local/\n');
    const publish=attempt();
    assert.notEqual(publish.status,0);assert.match(publish.stderr,/reconcile first/);assert.equal(fs.readFileSync(journal,'utf8'),pending);
    fs.unlinkSync(path.join(dir,'.gitignore'));fs.rmSync(priv,{recursive:true});
    const create=(id,extra={})=>invoke({action:'git_create',id,owner:id,role:'coordinator',criteria:['ok'],goal:'fixture',expectedHead:base,allowedPaths:['a.txt'],...extra});
    assert.throws(()=>create('bad',{allowedPaths:['../outside']}));
    const parent=create('parent'), worker=create('child',{parent:'parent',role:'worker'});
    assert.throws(()=>create('overlap',{parent:'parent',role:'worker'}));
    const file=path.join(worker.worktree,'a.txt');
    const diff=id=>invoke({action:'git_diff',id});
    const commit=(id,expectedDiff=diff(id).snapshot)=>invoke({action:'git_commit',id,expectedDiff,message:'fixture change'}).head;
    fs.writeFileSync(file,'first\n');const stale=diff('child');fs.writeFileSync(file,'second\n');assert.throws(()=>commit('child',stale.snapshot));
    const sourceHead=commit('child'); const integrate=expectedHead=>invoke({action:'git_integrate',id:'parent',source:'child',sourceHead,expectedHead});
    assert.throws(()=>integrate(base));
    invoke({action:'git_verify',id:'child',expectedHead:sourceHead,accepted:[true],passed:true,evidence:'isolated test',diffReview:'checked'});
    const state=invoke({action:'git_status'});assert.equal(state.tasks.find(t=>t.id==='child').verificationValid,true);
    const legacy=await new Governance(dir).run({action:'git_status'});
    assert.equal(legacy.tasks.find(t=>t.id==='child').verificationValid,true,'Git registry compatibility');
    const target=path.join(parent.worktree,'a.txt');fs.writeFileSync(target,'parent\n');const parentHead=commit('parent');
    assert.equal(integrate(parentHead).ok,false);assert.match(fs.readFileSync(target,'utf8'),/<<<<<<</);
    git(parent.worktree,'merge','--abort');assert.equal(invoke({action:'git_recover',id:'parent',expectedHead:parentHead}).merged,false);
    assert.equal(integrate(parentHead).ok,false);fs.writeFileSync(target,'resolved\n');git(parent.worktree,'add','a.txt');commit('parent');
    assert.equal(invoke({action:'git_status'}).tasks.find(t=>t.id==='child').status,'integrated');assert.equal(git(dir,'rev-parse','HEAD'),base);
    const next=git(parent.worktree,'rev-parse','HEAD');const w=create('second',{parent:'parent',role:'worker',expectedHead:next});
    fs.writeFileSync(path.join(w.worktree,'a.txt'),'merged\n');const change=commit('second');
    invoke({action:'git_verify',id:'second',expectedHead:change,accepted:[true],passed:true,evidence:'isolated',diffReview:'checked'});
    assert.ok(invoke({action:'git_integrate',id:'parent',source:'second',sourceHead:change,expectedHead:next}).head);
    assert.equal(fs.readFileSync(target,'utf8'),'merged\n');assert.equal(git(dir,'rev-parse','HEAD'),base);
    console.log('PASS native managed Git, stale diff, worker isolation, verification, integration, conflict recovery and legacy registry');
  } finally {fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});}
}
async function suite() {
  const version = cp.execFileSync(exe, ['--version'], options).trim();
  assert.ok(version.endsWith(' ' + process.env.GOVERNANCE_COMMIT));
  const reference = new Governance(root);
  assert.deepEqual(call(root, { action: 'status' }), await reference.run({action:'status'}));
  const actual = call(root, {action:'project_snapshot'}), old = await reference.run({action:'project_snapshot'});
  assert.equal(actual.revision, old.revision); assert.deepEqual(actual.board, old.board);
  assert.equal(actual.architectureError, null); assert.deepEqual(actual.architecture.nodes, old.architecture.nodes);
  const control = fs.mkdtempSync(path.join(process.env.PI_SCRATCH_DIR || os.tmpdir(), 'rust-fixture-'));
  const task = args => call(control, args);
  try {
    assert.throws(() => task({action:'status'})); assert.deepEqual(fs.readdirSync(control), []);
    task({action:'init'}); task({action:'start',id:'roundtrip',goal:'Test',criteria:['OK']});
    const before = task({action:'project_snapshot'});
    const create = {action:'board_create',id:'one',title:'中文任务',expectedRevision:before.revision};
    task(create); assert.throws(() => task({...create,id:'two'}));
    const current = task({action:'project_snapshot'});
    assert.equal(current.board.items.length,1);
    assert.throws(() => task({action:'board_move',id:'one',stage:'done',position:0,expectedRevision:current.revision}));
    task({action:'board_move',id:'one',stage:'doing',position:0,expectedRevision:current.revision});
    hostBoundaries(control);
    const fingerprints=task({action:'architecture_sources',files:['README.md']}).fingerprints;
    const graph={title:'Native',source:'fixture',nodes:[{id:'engine',title:'模块',description:'Engine',files:['README.md']}],edges:[],fingerprints};
    task({action:'architecture_set',expectedRevision:task({action:'project_snapshot'}).revision,graph});
    const design=()=>task({action:'architecture_design_snapshot'});
    task({action:'architecture_design_begin',expectedRevision:design().revision,reason:'fixture'});
    const draft=design();const save={action:'architecture_design_save',expectedRevision:draft.revision,expectedDraft:draft.draft.draftId,proposal:{title:'Draft',nodes:graph.nodes,edges:[],document:'Intent'}};
    assert.throws(()=>task({...save,expectedDraft:'stale'}));task(save);
    const existing=new Governance(control);const original=await existing.run({action:'architecture_design_snapshot'});
    assert.equal(original.error,null);assert.deepEqual(original.draft,design().draft);
    assert.deepEqual(original.diff,design().diff);assert.deepEqual(design().diff.addedNodes,['engine']);
    assert.deepEqual((await existing.run({action:'project_snapshot'})).architecture.nodes,graph.nodes);
    fs.writeFileSync(path.join(control,'.governance.lock'),'external');
    assert.throws(() => task({action:'progress',current:'X',next:[],blocked:[]}));
    assert.equal(fs.readFileSync(path.join(control,'.governance.lock'),'utf8'),'external');
    fs.unlinkSync(path.join(control,'.governance.lock'));
    const verify = {action:'verify',passed:true,accepted:[true],evidence:'isolated',diffReview:'review',files:['README.md']};
    task(verify); assert.equal((await new Governance(control).state()).status,'verified');
    task({action:'context',layer:'docs',files:['README.md']});
    assert.equal(task({action:'status'}).status,'working'); task(verify);
    const last = fs.readFileSync(path.join(control,'STATE.json'));
    const close = {action:'close',knowledge:'isolated test only'};
    task(close); fs.writeFileSync(path.join(control,'STATE.json'),last);
    assert.equal(task(close).recovered,true);
    assert.equal(task({action:'status'}).status,'idle');
  } finally {fs.rmSync(control,{recursive:true,force:true,maxRetries:3});}
  const rpc = [{method:'initialize',params:{protocolVersion:'2025-06-18'}},{method:'tools/list'},
    {method:'tools/call',params:{name:'governance',arguments:{action:'status'}}},
    {method:'tools/call',params:{name:'governance',arguments:{action:'architecture_design_confirm'}}},
    {method:'resources/list'}, {method:'prompts/list'},
    {method:'tools/call',params:{name:'governance_ui',arguments:{action:'open'}}},
    {method:'tools/call',params:{name:'governance_ui',arguments:{action:'status'}}}];
  const result = run(root,'--mcp',rpc.map((r,i)=>JSON.stringify({jsonrpc:'2.0',id:i+1,...r})).join('\n')+'\n').trim().split('\n').map(row=>JSON.parse(row));
  await managedGit();
  assert.equal(result[1].result.tools[0].name,'governance');assert.equal(JSON.parse(result[2].result.content[0].text).task,call(root,{action:'status'}).task);assert.ok(result[3].error);
  assert.equal(result[4].result.resources.length,12); assert.equal(result[5].result.prompts.length,2);
  assert.ok(result[6].error); assert.equal(JSON.parse(result[7].result.content[0].text).open,false);
  assert.deepEqual(result[1].result.tools.map(t=>t.inputSchema),require('../plugin/manifest.json').contributes.agentTools.map(t=>t.schema));
  const child = cp.spawn(exe,['--workspace',root,'--serve'],{stdio:['ignore','pipe','pipe'],windowsHide:true});
  const timer = setTimeout(()=>child.kill(), 60000);
  try {
    const line = require('node:readline').createInterface({input:child.stdout});
    const secret = await Promise.race([once(line,'line').then(([s])=>s),once(child,'exit').then(()=>{throw Error('server exited');})]);
    const url = new URL(secret); assert.equal(url.hostname,'127.0.0.1');
    const html=await (await fetch(url.origin+'/panel/')).text(); assert.ok(!html.includes(url.hash.slice(1)) && html.includes('/panel/start.js'));
    for(const old of ['/console/bridge.js','/runtime/renderer/panel.js']) assert.equal((await fetch(url.origin+old)).status,404);
    const wasm=await fetch(url.origin+'/panel/workbench_bg.wasm');assert.equal(wasm.headers.get('content-type'),'application/wasm');
    assert.deepEqual([...new Uint8Array(await wasm.arrayBuffer()).slice(0,4)],[0,97,115,109]);
    for (const [,src] of html.matchAll(/(?:src|href)="([^"#]+\.(?:js|css))"/g)) assert.equal((await fetch(new URL(src,url))).status,200,src);
    const post=async(channel,payload={},override={})=>fetch(url.origin+'/api/invoke',{method:'POST',headers:{origin:url.origin,'content-type':'application/json','x-governance-token':url.hash.slice(1),...override},body:JSON.stringify({channel,payload})});
    const value=async(channel,payload)=>{const r=await post(channel,payload);assert.equal(r.status,200,channel);return (await r.json()).result;};
    assert.equal((await post('governance.snapshot',{}, {'x-governance-token':'invalid'})).status,403);
    assert.equal((await post('governance.snapshot',{}, {origin:'https://example.invalid'})).status,403);
    for(const [channel,payload] of [['mutate',{confirmed:true}],['workitem',{confirmed:true}],['documents',{action:'read',path:'../README.md'}],['project',{workspace:'foreign'}],['design',{action:'confirm'}]]) assert.ok((await post('governance.'+channel,payload)).status>=400);
    const projects=await Promise.all(Array.from({length:8},()=>value('governance.project')));
    assert.ok(projects.every(x=>x.revision===actual.revision));
    const docs=await value('governance.documents',{action:'list'});assert.ok(docs.files.some(f=>f.path==='README.md'));
    assert.equal((await value('governance.documents',{action:'read',path:'README.md'})).content,fs.readFileSync(path.join(root,'README.md'),'utf8'));
    await value('governance.design',{action:'snapshot'});
    const history=p=>value('governance.gitHistory',p);
    const first=await history({action:'list',limit:2});assert.equal(first.commits.length,2);assert.equal(first.head,process.env.GOVERNANCE_COMMIT);
    const {revision,head:sha}=first;
    assert.equal((await history({action:'list',revision,offset:2,limit:2})).offset,2);
    const {commit}=await history({action:'detail',sha,revision});assert.equal(commit.sha,sha);
    const file=commit.files.find(f=>!f.restricted && f.path.endsWith('.rs')) || commit.files.find(f=>!f.restricted);
    if(file) assert.equal((await history({action:'diff',sha,revision,path:file.path})).path,file.path);
    assert.ok((await post('governance.gitHistory',{action:'detail',sha,revision:'0'.repeat(64)})).status>=400);
    console.log('PASS native CLI, v1 state, archive recovery, board revision, MCP, HTTP isolation, static assets, documents, Git history and concurrent snapshots');
  } finally {clearTimeout(timer); if(child.exitCode===null) child.kill();}
}
suite().catch(e=>{console.error(String(e.message).replace(/#[a-f0-9]{64}/g,'#redacted').slice(0,280),e.stack?.split('\n').filter(l=>l.includes('native-cloud.cjs')).slice(0,3));process.exitCode=1;});
