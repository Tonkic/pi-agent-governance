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
    {method:'tools/call',params:{name:'governance',arguments:{action:'architecture_design_confirm'}}}];
  const result = run(root,'--mcp',rpc.map((r,i)=>JSON.stringify({jsonrpc:'2.0',id:i+1,...r})).join('\n')+'\n').trim().split('\n').map(row=>JSON.parse(row));
  assert.equal(result[1].result.tools[0].name,'governance');assert.equal(JSON.parse(result[2].result.content[0].text).task,call(root,{action:'status'}).task);assert.ok(result[3].error);
  const child = cp.spawn(exe,['--workspace',root,'--serve'],{stdio:['ignore','pipe','pipe'],windowsHide:true});
  const timer = setTimeout(()=>child.kill(), 60000);
  try {
    const line = require('node:readline').createInterface({input:child.stdout});
    const secret = await Promise.race([once(line,'line').then(([s])=>s),once(child,'exit').then(()=>{throw Error('server exited');})]);
    const url = new URL(secret); assert.equal(url.hostname,'127.0.0.1');
    const html=await (await fetch(url.origin+'/panel/')).text(); assert.ok(!html.includes(url.hash.slice(1)) && html.includes('/console/bridge.js'));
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
