'use strict';
const {chromium}=require('playwright');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {createInterface}=require('node:readline');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
async function run(){
  const child=spawn(path.resolve(process.argv[2]),['--workspace',root,'--serve'],{stdio:['ignore','pipe','pipe'],windowsHide:true});
  const timer=setTimeout(()=>child.kill(),100000);
  let browser;
  const errors=[];
  try {
    const [url]=await Promise.race([once(createInterface({input:child.stdout}),'line'),once(child,'exit').then(()=>{throw Error('server stopped');})]);
    browser=await chromium.launch({channel:'chrome',headless:true});
    const p=await browser.newPage();p.setDefaultTimeout(15000);
    const requests=[];
    p.on('pageerror',e=>errors.push(e.name+': '+e.message.slice(0,140)));
    p.on('request',r=>requests.push(new URL(r.url()).pathname));
    const wait=sel=>p.locator(sel).first().waitFor();
    const click=sel=>p.locator(sel).first().click();
    const close=()=>click('[data-do=close]');
    await p.goto(url);await wait('.card');assert.equal(new URL(p.url()).hash,'');
    assert.ok(requests.includes('/panel/workbench_bg.wasm'));assert.ok(!requests.some(r=>r.startsWith('/runtime/')));
    const cards=await p.locator('.card').count();await click('.card');await wait('#contents h2');await close();
    assert.equal(await p.locator('.done .card:visible').count(),5);await click('[data-do=all]');assert.ok(await p.locator('.done .card:visible').count()>5);
    await click('#source');await wait('.node');const nodes=await p.locator('.node').count();
    await click('[data-id="15"]');assert.equal(await p.textContent('#scale'),'115%');await click('.node');await wait('#contents h2');await close();
    await click('[data-do=check]');await wait('#main details');await click('[data-do=design]');await wait('[data-do=check]');
    await click('[data-do=workflow]');await wait('.node[data-id="node-working"]');assert.equal(await p.locator('.node').count(),4);
    await click('.node[data-id="node-working"]');await wait('#contents h2');assert.match(await p.textContent('#contents h2'),/当前/);await close();
    await click('#git');await wait('.commit');const commits=await p.locator('.commit').count();
    await click('.commit');await click('.file:enabled');await wait('#contents pre');await close();
    await click('#docs');await wait('.doc');const docs=await p.locator('.doc').count();
    await p.fill('#search','README.md');await click('[data-path="README.md"]');await wait('#contents article h1');
    assert.equal(await p.locator('article a,article img,article script,article iframe').count(),0);
    await click('[data-do=font][data-id="1"]');assert.equal(await p.locator('article').evaluate(e=>getComputedStyle(e).fontSize),'18px');
    await click('[data-do=focus]');await wait('dialog.focus');await click('article [data-path="llmdoc/hosts/rust-cloud.mdx"]');await wait('#contents article h1');
    assert.match(await p.textContent('#contents article h1'),/Rust/);await p.keyboard.press('Escape');
    await p.setViewportSize({width:390,height:844});await click('[data-do=theme]');await click('#board');await wait('.card');
    assert.equal(await p.getAttribute('body','data-theme'),'dark');assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await p.reload();await wait('.card');assert.deepEqual(errors,[]);
    console.log('PASS embedded Rust/Wasm UI, dialog, zoom, revisions, diff, Markdown, theme, mobile, private reload',{cards,nodes,commits,docs});
  } catch(e){throw Error([e.message,...errors].join(' ').replace(/#[a-f0-9]{64}/gi,'#redacted').slice(0,700));}
  finally{clearTimeout(timer);child.kill();await browser?.close();}
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
