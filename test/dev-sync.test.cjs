'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const {capture,current,publish,sync}=require('../scripts/dev-sync.cjs');
const {piFiles,consoleFiles}=require('../scripts/build-distributions.cjs');

function fixture(t) {
  const temp=fs.mkdtempSync(path.join(process.env.PI_SCRATCH_DIR||os.tmpdir(),'forge-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true,maxRetries:4,retryDelay:100}));
  const source=path.join(temp,'repository'), plugin=path.join(source,'plugin'), dir=path.join(temp,'dev');
  const put=(file,data)=>{const f=path.join(source,file);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,data);};
  put('STATE.json','{"version":1}');put('.governance/board.json','{"version":1,"items":[]}');
  for(const name of piFiles)put('plugin/'+name,fs.readFileSync(path.join(__dirname,'../plugin',name)));
  const simulate=run=>sync(dir,{source,run,git:()=>{}});
  return {source,plugin,dir,put,simulate};
}

test('development: stable directory, complete relative entries, isolated runtime, no-op and rollback',async t=>{
  const {dir,plugin,put,source,simulate}=fixture(t);
  put('plugin/dist/extra.piplug','not a plugin input');
  const calls=[];assert.equal(simulate(args=>calls.push(args[0])),'switched');
  assert.ok(calls.includes('--test')&&calls.includes('test/super-browser.cjs'));
  const first=current(dir), manifest=first.manifest, stat=fs.statSync(dir);
  assert.equal(manifest.id,'io.github.tonkic.agent-governance');
  assert.equal(manifest.name,'Agent Forge');assert.equal(first.files.size,piFiles.length);
  assert.ok(consoleFiles.includes('plugin/renderer/forge.svg'));
  for(const file of [manifest.main,manifest.icon,manifest.ui.panel,...manifest.contributes.skills.map(s=>s.path),...manifest.contributes.views.map(v=>v.entry)]) {
    assert.ok(file.startsWith(`dist/${first.hash}/`));assert.ok(fs.statSync(path.join(dir,file)).isFile());
  }
  assert.equal(typeof require(path.join(dir,manifest.main)).onLoad,'function');
  const assetRoot=path.dirname(path.join(dir,manifest.main));
  const app=await require(path.join(assetRoot,'runtime/browser')).startBrowserConsole({workspace:source,assetRoot,webAssetsRoot:path.join(assetRoot,'runtime/web')});
  try {assert.match(await (await fetch(app.origin+'/panel/')).text(),/Agent Forge/);assert.equal((await fetch(app.origin+'/panel/forge.svg')).status,200);}
  finally {await app.close();}
  const before=fs.statSync(path.join(dir,'manifest.json')).ino;
  assert.equal(simulate(()=>{}),'unchanged');assert.equal(fs.statSync(path.join(dir,'manifest.json')).ino,before);
  put('plugin/README.md','second verified fixture');
  assert.equal(simulate(()=>{}),'switched');const second=current(dir);
  assert.notEqual(first.hash,second.hash);assert.equal(fs.statSync(dir).ino,stat.ino);
  assert.equal(publish(dir),'switched');assert.equal(current(dir).hash,first.hash);
  assert.equal(publish(dir),'switched');assert.equal(current(dir).hash,second.hash);
  assert.equal(capture(plugin).hash,second.hash);
});

test('development: verification failure and drift leave the prior manifest untouched',t=>{
  const {dir,put,simulate}=fixture(t);
  const fail=args=>{if(args[0]==='test/super-browser.cjs')throw Error('failed browser check');};
  assert.throws(()=>simulate(fail),/failed browser/);assert.equal(fs.existsSync(dir),false);
  simulate(()=>{});const old=current(dir).hash;put('plugin/README.md','new release');
  assert.throws(()=>simulate(fail),/failed browser/);
  assert.throws(()=>simulate(args=>{if(args[0]==='--test')put('plugin/README.md','changed');}),/changed during verification/);
  assert.equal(current(dir).hash,old);
  assert.throws(()=>simulate(args=>{if(args[0]==='--test')fs.writeFileSync(path.join(dir,'dist/deploy.lock'),'other',{flag:'wx'});}),/EEXIST/);
  assert.equal(current(dir).hash,old);assert.equal(fs.readFileSync(path.join(dir,'dist/deploy.lock'),'utf8'),'other');
});

test('development: refuse unowned folders, links, permission drift, tampering and stale promotions',t=>{
  const {dir,plugin,source,put}=fixture(t); const first=capture(plugin);
  fs.mkdirSync(dir);fs.writeFileSync(path.join(dir,'mine'),'keep');
  assert.throws(()=>publish(dir,first),/foreign/);assert.equal(fs.readFileSync(path.join(dir,'mine'),'utf8'),'keep');
  const link=path.join(source,'link');fs.symlinkSync(dir,link,process.platform==='win32'?'junction':'dir');
  assert.throws(()=>publish(link,first),/Linked/);
  const target=path.join(source,'test-dev');publish(target,first);
  assert.throws(()=>publish(target,first,null),/target changed/);
  const manifest=JSON.parse(first.files.get('manifest.json'));manifest.permissions.push('extra');
  put('plugin/manifest.json',JSON.stringify(manifest));assert.throws(()=>publish(target,capture(plugin)),/Permission change/);
  assert.equal(current(target).hash,first.hash);
  fs.appendFileSync(path.join(target,first.manifest.main),'// manual');
  assert.throws(()=>publish(target,first),/modified/);
});
