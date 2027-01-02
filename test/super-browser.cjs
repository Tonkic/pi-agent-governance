const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs/promises'),os=require('node:os');
const {chromium}=require('playwright'),{startConsole}=require('../build/web/server');
const {Governance}=require('../build/plugin/core'),{location}=require('../build/plugin/portfolio');
async function preview(workspace,shots){
  const app=await startConsole({workspace});let browser;
  try{
    browser=await chromium.launch({headless:true,executablePath:process.env.PI_BROWSER||undefined});
    const page=await browser.newPage({locale:'zh-CN',viewport:{width:1480,height:920}});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(7000);
    const click=async id=>{const link=page.locator(`.sa-nav a[href="#${id}"]`);await link.click();await page.locator(`.sa-nav a[href="#${id}"][aria-current]`).waitFor()};
    const shot=async name=>{if(shots)await page.screenshot({path:path.join(shots,`super-${name}.png`)})};
    await page.goto(app.url);await page.locator('.sa-nav').waitFor();await shot('overview');
    assert.equal(await page.title(),'智能体工坊 · Agent Forge');
    assert.equal(await page.locator('.sa-brand').textContent(),'Agent Forge');
    assert.equal(await page.locator('.af-project').getAttribute('title'),workspace);
    assert.deepEqual(await page.locator('.sa-nav a').allTextContents(),['项目总览','工程 DAG','项目架构','开发记录','项目文档','Git']);
    assert.equal(await page.locator('.af-kpi').count(),4);
    assert.ok(await page.locator('.af-req').count()>0);
    assert.equal(await page.locator('.sa-record').count(),0);
    if(!shots){
      assert.equal(await page.locator('.af-ring strong').textContent(),'0%');
      assert.deepEqual(await page.locator('.af-kpi strong').allTextContents(),['0 / 1','0 / 4','1','0']);
      assert.equal(await page.locator('.af-activity .af-event').count(),2);
      await page.locator('.af-req').first().click();await page.locator('.sa-inspect .sa-group').first().waitFor();
      await page.locator('.sa-inspect summary').first().click();assert.match(await page.locator('.sa-inspect').innerText(),/用户原文/);
    }
    const icon=await page.request.get(app.origin+'/panel/forge.svg');
    assert.equal(icon.status(),200);assert.match(icon.headers()['content-type'],/^image\/svg\+xml/);
    await click('architecture');await page.locator('.sa-lane').first().waitFor();
    assert.equal(await page.locator('.sa-lane').count(),3);assert.equal(await page.locator('#graph-viewport').isVisible(),false);
    assert.equal(await page.locator('[data-node="records"]').count(),1);
    const cross=page.locator('.sa-stage [data-cross]');assert.equal(await cross.count(),0);
    await page.locator('[data-node="records"]').click();assert.ok(await cross.count()>0);await shot('architecture');
    await page.locator('[data-node="records"]').click();assert.equal(await cross.count(),0);
    if(!shots){
      const scope=page.getByLabel('业务范围'),contract=page.locator('.sa-contract');
      await scope.selectOption('order');
      assert.deepEqual(await page.locator('.sa-flow-card').evaluateAll(xs=>xs.map(x=>x.dataset.node)),['order','records','out']);
      assert.equal(await cross.count(),1);assert.equal(await page.locator('.sa-flow .sa-focus').count(),2);
      await page.locator('[data-node="out"]').press('Enter');
      const detail=await contract.innerText();
      for(const text of ['接口功能','输入','输出','解决的业务问题','订单编号','配送结果','避免重复通知','<em>订单</em>'])assert.ok(detail.includes(text),text);
      assert.equal(await contract.locator('em').count(),0);
      await page.getByRole('button',{name:'全景画布'}).click();
      assert.equal(await page.locator('.sa-canvas .sa-node').count(),4);assert.equal(await contract.innerText(),detail);
      await page.getByRole('button',{name:'业务视图'}).click();
      await scope.selectOption('');assert.equal(await page.locator('.sa-flow-card').count(),4);
      await page.setViewportSize({width:380,height:820});
      await page.locator('[data-node="out"]').click();assert.equal(await contract.innerText(),detail);
      assert.ok(await page.locator('.sa-flow-scroll').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      await page.setViewportSize({width:1480,height:920});
    }
    await click('dag');await page.locator('[data-node="T001"]').waitFor();
    const count=await page.locator('.sa-node').count();assert.equal(await page.locator('.sa-lane').count(),0);
    const pos=async id=>page.locator(`[data-node="${id}"]`).evaluate(n=>[n.offsetLeft,n.offsetTop]);
    const a=await pos('T001'),b=await pos('T002'),c=await pos('T003');assert.equal(a[0],b[0]);assert.notEqual(a[1],b[1]);assert.ok(c[0]>a[0]);
    await page.locator('[data-node="T003"]').click();assert.match(await page.locator('.sa-inspect').innerText(),/验收标准/);await shot('dag');
    await page.getByRole('button',{name:'取消选择',exact:true}).click();
    assert.equal(await page.locator('.sa-inspect .sa-row').count(),count);
    await click('history');await page.locator('.sa-page input').fill('T001');await page.locator('.sa-record summary').first().waitFor();
    if(!shots){
      await page.locator('.sa-page input').fill('finished-probe');await page.locator('.sa-record summary').first().waitFor();
      await page.evaluate(()=>location.hash='#team');await page.locator('.af-hero').waitFor();
      assert.equal(new URL(page.url()).hash,'#overview');
      await page.locator('.af-activity .af-event').filter({hasText:'执行中'}).click();
      await page.locator('.sa-inspect .sa-record').first().waitFor();
      const active=await page.locator('.sa-inspect').innerText();assert.match(active,/active-probe/);assert.doesNotMatch(active,/finished-probe/);
    }
    await click('git-section');await click('documents-section');
    if(!shots){
      await page.locator('[data-document="llmdoc/engineering/check.mdx"]').click();
      await page.locator('#documents-body').getByText('交接测试',{exact:true}).first().waitFor();
      assert.doesNotMatch(await page.locator('#documents-body').innerText(),/kind: guide/);
      assert.equal(await page.locator('#documents-body script').count(),0);
      await page.locator('#documents-body').getByText('必读规则',{exact:true}).click();
      await page.locator('#documents-body').getByText('前置规则',{exact:true}).first().waitFor();
      assert.equal(await page.locator('[data-document="llmdoc/meta.json"]').count(),0);
    }
    await click('overview');
    await page.setViewportSize({width:380,height:820});await shot('mobile');
    assert.ok(await page.locator('.sa-nav a').evaluateAll(links=>links.length===6&&links.every(a=>a.getBoundingClientRect().right<=innerWidth)));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(errors,[]);
    console.log('PASS six-page dashboard: metrics, DAG, architecture, history, Git, docs, mobile',count);
  } finally {await browser?.close();await app.close()}
}
async function test(){
  const root=await fs.mkdtemp(path.join(process.env.PI_SCRATCH_DIR||os.tmpdir(),'super-web-')),g=new Governance(root);
  const data=path.join(os.homedir(),await location(g));await assert.rejects(fs.stat(data),/ENOENT/);
  try {
    await g.run({action:'init'});const call=(operation,input,expectedRevision)=>g.run({action:'engineering',operation,input,expectedRevision});
    let s=await call('snapshot');s=await call('plan',require('../changes/active/super-agent/notification.json'),s.revision);
    const nodes=[['order',0,'order',['records']],['notify',0,'notify',['records']],['records',1,'notify',['out']],['out',2,'notify',[]]]
      .map(([id,layer,group,deps])=>({id,layer,group,deps,kind:'target',title:id,description:id}));
    nodes[3].contract={entry:'<em>订单</em>',input:'订单编号',output:'配送结果',problem:'避免重复通知'};
    s=await call('architecture',{nodes},s.revision);
    await g.write('llmdoc/engineering/check.mdx','---\ndescription: 路由\nkind: guide\n---\n# 交接测试\n\n[必读规则](../base.mdx)\n\n<script>throw Error(1)</script>');
    await g.write('llmdoc/base.mdx','# 前置规则');await g.write('llmdoc/meta.json','{}');
    s=await call('advance',{},s.revision);
    for(const {task,attempt,version} of s.dispatches){
      const id={task,attempt,version,delegationId:task==='T001'?'finished-probe':'active-probe'};
      s=await call('bind',id,s.revision);
      if(task==='T001')s=await call('report',{...id,outcome:'completed',output:'done',evidence:'check'},s.revision);
    }
    await preview(root);
  } finally {for(const dir of [data,root])await fs.rm(dir,{recursive:true,force:true})}
}
if(require.main===module)(process.argv[2]==='preview'?preview(process.cwd(),process.env.PI_SCRATCH_DIR):test()).catch(e=>{console.error(e);process.exitCode=1});
