'use strict';
const {chromium}=require('playwright');const path=require('node:path');const assert=require('node:assert/strict');
const dir=path.resolve(process.argv[2],'entry');
(async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const p=await browser.newPage();p.setDefaultTimeout(12000);
    p.on('pageerror',e=>console.error(e.message));
    await p.route('**/*',route=>{
      const u=new URL(route.request().url());const file=u.pathname.slice(1);
      if(u.origin!=='https://panel.invalid'||!['index.html','entry.css','entry.js','panel.js','panel_bg.wasm'].includes(file))return route.abort();
      return route.fulfill({path:path.join(dir,file),contentType:({html:'text/html; charset=utf-8',js:'text/javascript',css:'text/css',wasm:'application/wasm'})[file.split('.').pop()]});
    });
    await p.addInitScript(()=>{window.calls=[];window.hooks={};window.pluginBridge={on:(name,fn)=>window.hooks[name]=fn,invoke:async(channel,args)=>{window.calls.push([channel,args]);return {ok:true,result:{workspace:'D:/demo',revision:'b'.repeat(64),open:args.action==='open'}};}};});
    await p.goto('https://panel.invalid/index.html');await p.waitForSelector('#open:enabled');assert.equal(await p.textContent('#project'),'D:/demo');
    assert.deepEqual(await p.evaluate(()=>window.calls),[['governance.entry',{action:'status'}]]);
    await p.click('#open');await p.waitForSelector('#open:enabled');assert.deepEqual(await p.evaluate(()=>window.calls[1]),['governance.entry',{action:'open',confirmed:true,revision:'b'.repeat(64)}]);
    await p.evaluate(()=>window.hooks['workspace:changed']());assert.ok(await p.isDisabled('#open'));await p.click('#refresh');await p.waitForSelector('#open:enabled');
    console.log('PASS PI Rust/Wasm launcher, explicit-only open, project switch, refresh');
  }finally{await browser.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
