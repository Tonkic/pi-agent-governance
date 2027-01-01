const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs/promises'),os=require('node:os');
const {chromium}=require('playwright'),{startConsole}=require('../build/web/server');
const {Governance}=require('../build/plugin/core'),{location}=require('../build/plugin/portfolio');
async function preview(workspace,shots){
  const app=await startConsole({workspace});let browser;
  try{
    browser=await chromium.launch({headless:true,executablePath:process.env.PI_BROWSER||undefined});
    const page=await browser.newPage({locale:'zh-CN',viewport:{width:1480,height:920}});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(7000);
    const click=id=>page.locator(`.sa-nav a[href="#${id}"]`).click();
    const shot=async name=>{if(shots)await page.screenshot({path:path.join(shots,`super-${name}.png`)})};
    await page.goto(app.url);await page.locator('.sa-nav').waitFor();await shot('overview');
    await click('architecture');await page.locator('.sa-lane').first().waitFor();
    assert.equal(await page.locator('.sa-lane').count(),3);assert.equal(await page.locator('#graph-viewport').isVisible(),false);
    assert.equal(await page.locator('[data-node="records"]').count(),1);
    const cross=page.locator('.sa-stage [data-cross]');assert.equal(await cross.count(),0);
    await page.locator('[data-node="records"]').click();assert.ok(await cross.count()>0);await shot('architecture');
    await page.locator('[data-node="records"]').click();assert.equal(await cross.count(),0);
    await click('dag');await page.locator('[data-node="T001"]').waitFor();
    const count=await page.locator('.sa-node').count();assert.equal(await page.locator('.sa-lane').count(),0);
    const pos=async id=>page.locator(`[data-node="${id}"]`).evaluate(n=>[n.offsetLeft,n.offsetTop]);
    const a=await pos('T001'),b=await pos('T002'),c=await pos('T003');assert.equal(a[0],b[0]);assert.notEqual(a[1],b[1]);assert.ok(c[0]>a[0]);
    await page.locator('[data-node="T003"]').click();assert.match(await page.locator('.sa-inspect').innerText(),/验收标准/);await shot('dag');
    await click('board-section');await page.locator('.sa-row').first().waitFor();assert.equal(await page.locator('.sa-row').count(),count);
    await click('history');await page.locator('.sa-page input').fill('T001');await page.locator('.sa-record summary').first().waitFor();
    for(const id of ['requirements','team','git-section','documents-section','overview'])await click(id);
    await page.setViewportSize({width:380,height:820});await shot('mobile');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(errors,[]);
    console.log('PASS live Super Agent browser: layers, cross-links, DAG, board, history, navigation, mobile',count);
  } finally {await browser?.close();await app.close()}
}
async function test(){
  const root=await fs.mkdtemp(path.join(process.env.PI_SCRATCH_DIR||os.tmpdir(),'super-web-')),g=new Governance(root);
  const data=path.join(os.homedir(),await location(g));await assert.rejects(fs.stat(data),/ENOENT/);
  try {
    await g.run({action:'init'});const call=(operation,input,expectedRevision)=>g.run({action:'engineering',operation,input,expectedRevision});
    let s=await call('snapshot');s=await call('plan',require('../changes/active/super-agent/notification.json'),s.revision);
    s=await call('architecture',{nodes:[['order',0,'order',['records']],['notify',0,'notify',['records']],['records',1,'notify',['out']],['out',2,'notify',[]]].map(([id,layer,group,deps])=>({id,layer,group,deps,kind:'target',title:id,description:id}))},s.revision);
    await call('reserve',{task:'T001',provider:'local'},s.revision);await preview(root);
  } finally {for(const dir of [data,root])await fs.rm(dir,{recursive:true,force:true})}
}
if(require.main===module)(process.argv[2]==='preview'?preview(process.cwd(),process.env.PI_SCRATCH_DIR):test()).catch(e=>{console.error(e);process.exitCode=1});
