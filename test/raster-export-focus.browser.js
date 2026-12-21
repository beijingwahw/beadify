/* global window, HTMLCanvasElement, document, getComputedStyle */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises');
const {createHash}=require('node:crypto'),pw=require('playwright');
const env=process.env,origin=env.BEADIFY_URL||'http://127.0.0.1:32585/';
const engine=env.BEADIFY_ENGINE||'chromium',width=Number(env.BEADIFY_WIDTH||320);
const reference=env.BEADIFY_EXPECT_EXPORT_FOCUS_OLD==='1',forced=env.BEADIFY_RASTER_FOCUS_FORCED==='1';
const id=(p,key)=>p.locator('#'+key),hash=b=>createHash('sha256').update(b).digest('hex');
async function prepare(p,fail=false){
  await p.evaluate(fail=>{
    const real=HTMLCanvasElement.prototype.toBlob;
    const state=window.heldBeadifyPNG={calls:0,pending:null};
    HTMLCanvasElement.prototype.toBlob=function(callback,...args){
      if(this.width<200||this.height<200)return real.call(this,callback,...args);
      state.calls++;
      return real.call(this,b=>{state.pending=()=>callback(fail?null:b)},...args);
    };
    state.restore=()=>{HTMLCanvasElement.prototype.toBlob=real};
  },fail);
}
async function activate(p,button='exportPngBtn'){
  try{
    await p.waitForFunction(name=>{
      const b=document.getElementById(name);
      return b&&!b.disabled&&b.getClientRects().length&&getComputedStyle(b).visibility!=='hidden';
    },button,{timeout:8000});
  }catch(e){
    const observed=await p.evaluate(name=>{
      const b=document.getElementById(name),app=window.BeadifyApp;
      return {name,disabled:b?.disabled,visibility:b&&getComputedStyle(b).visibility,
        shell:app.el.shell.className,drawer:app.el.mbControls.getAttribute('aria-expanded'),chart:!!app.state.result};
    },button);
    throw Error('Requested action could not focus: '+JSON.stringify(observed),{cause:e});
  }
  const before=button==='printBtn'?'exportCsvBtn':'paperOptionsBtn';
  await id(p,before).focus();await p.keyboard.press('Tab');
  assert.equal(await p.evaluate(()=>document.activeElement.id),button);
  await p.keyboard.press('Enter');
  await p.waitForFunction(()=>!!window.heldBeadifyPNG.pending);
}
async function release(p){
  await p.evaluate(()=>{
    const s=window.heldBeadifyPNG;s.restore();s.pending();
  });
}
async function mobileTools(p){
  if(width===320&&await id(p,'mbControls').getAttribute('aria-expanded')!=='true')await id(p,'mbControls').click();
}
function watchDownload(p){
  const pending=p.waitForEvent('download',{timeout:90000});
  // Don't let browser teardown obscure the earlier failing assertion if it
  // happens before we release the native encoder used by this download.
  pending.catch(()=>{});
  return pending;
}
async function download(wait){
  const f=await wait,b=await fs.readFile(await f.path());
  assert.deepEqual([...b.subarray(0,8)],[137,80,78,71,13,10,26,10]);
  return {name:f.suggestedFilename(),signature:hash(b)};
}
async function setupPrint(p){
  await p.evaluate(()=>{
    window.printFocusReceipts=[];window.printFocusFrames=[];window.open=()=>null;
    const app=window.BeadifyApp,wait=app._printWhenReady;
    app._printWhenReady=function(win,...args){
      window.printFocusFrames.push(win.frameElement);
      win.print=()=>{
        const img=win.document.querySelector('img');
        window.printFocusReceipts.push({w:img.naturalWidth,h:img.naturalHeight,meta:win.document.querySelector('.meta').textContent});
      };
      return wait.call(this,win,...args);
    };
  });
}
async function printReceipt(p,n){
  await p.waitForFunction(n=>window.printFocusReceipts.length>n,n);
  const r=await p.evaluate(n=>window.printFocusReceipts[n],n);
  assert.ok(r.w>0&&r.h>0,'the app rendered and decoded the original print image');
  assert.match(r.meta,/48×48.*4 块.*模式 perfect/);
  return r;
}
async function run(){
  assert.equal(new URL(origin).hostname,'127.0.0.1');
  const browser=await pw[engine].launch({executablePath:engine==='chromium'?env.CHROMIUM_EXECUTABLE:undefined});
  try{
    const c=await browser.newContext({viewport:{width,height:width===320?568:900},hasTouch:width===320,isMobile:width===320&&engine!=='firefox',
      acceptDownloads:true,reducedMotion:'reduce',forcedColors:forced?'active':'none',serviceWorkers:'block'});
    const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
    await p.goto(origin);await id(p,'esSample').click();await id(p,'resultActions').waitFor({timeout:90000});
    const stable=watchDownload(p);
    await id(p,'exportPngBtn').click();
    const original=await download(stable);
    await p.waitForFunction(()=>window.BeadifyApp.el.toast.textContent==='PNG 已导出');
    await prepare(p);
    const pending=watchDownload(p);
    await activate(p);
    const focus=await p.evaluate(()=>document.activeElement.id||document.activeElement.tagName);
    const realDisabled=await id(p,'exportPngBtn').evaluate(b=>b.disabled);
    const ariaDisabled=await id(p,'exportPngBtn').getAttribute('aria-disabled');
    if(!reference){
      assert.equal(focus,'exportPngBtn');assert.equal(realDisabled,false);assert.equal(ariaDisabled,'true');
      assert.equal(await id(p,'exportPngBtn').getAttribute('aria-busy'),'true');
      assert.equal(await id(p,'toast').textContent(),'','previous success must not overlay this pending download');
      assert.equal(await id(p,'exportPngBtn').evaluate(b=>b.matches(':focus-visible')),true);
      if(env.BEADIFY_RASTER_FOCUS_SCREENSHOT)await p.screenshot({path:env.BEADIFY_RASTER_FOCUS_SCREENSHOT});
      await p.keyboard.press('Enter');
      assert.equal(await p.evaluate(()=>window.heldBeadifyPNG.calls),1,'double keyboard activation creates only one bitmap');
      await p.keyboard.press('Shift+Tab');
      assert.equal(await p.evaluate(()=>document.activeElement.id),'paperOptionsBtn','the nearby PDF route remains keyboard-reachable');
    }
    await release(p);
    assert.deepEqual(await download(pending),original);
    if(!reference){
      assert.equal(await p.evaluate(()=>document.activeElement.id),'paperOptionsBtn','do not steal focus when the export completes');
      assert.equal(await id(p,'exportPngBtn').getAttribute('aria-disabled'),null);
      await prepare(p,true);await activate(p);await release(p);
      await p.waitForFunction(()=>window.BeadifyApp.el.toast.textContent.includes('PNG 导出失败'));
      assert.equal(await id(p,'exportPngBtn').getAttribute('aria-busy'),null,'failed encoding clears the busy state');
      assert.equal(await p.evaluate(()=>document.activeElement.id),'exportPngBtn','error feedback does not discard keyboard focus');
    }
    await prepare(p);const removed=watchDownload(p);
    await activate(p);
    if(!reference)assert.equal(await id(p,'toast').textContent(),'','retry supersedes the previous allocation error');
    await mobileTools(p);await id(p,'imgRemove').click();
    assert.equal(await id(p,'exportPngBtn').evaluate(b=>b.disabled),true);
    assert.equal(await id(p,'resultActions').isVisible(),false);
    await release(p);
    assert.deepEqual(await download(removed),original,'the one already-requested PNG still describes the old chart');
    const disabledAfterClear=await id(p,'exportPngBtn').evaluate(b=>b.disabled);
    if(!reference)assert.ok(disabledAfterClear,'late completion cannot reset the new workbench disabled state');
    if(width===320&&await id(p,'mbControls').getAttribute('aria-expanded')==='true')await id(p,'mbControls').click();
    await id(p,'esSample').click();await id(p,'resultActions').waitFor({timeout:90000});
    await mobileTools(p);await setupPrint(p);await prepare(p);await activate(p,'printBtn');
    const printFocus=await p.evaluate(()=>document.activeElement.id||document.activeElement.tagName);
    if(!reference){
      assert.equal(printFocus,'printBtn');
      assert.equal(await id(p,'printBtn').getAttribute('aria-busy'),'true');
      await p.keyboard.press('Enter');
      assert.equal(await p.evaluate(()=>window.heldBeadifyPNG.calls),1,'printing twice with the keyboard starts one raster');
      await p.keyboard.press('Shift+Tab');
      assert.equal(await p.evaluate(()=>document.activeElement.id),'exportCsvBtn');
    }
    await release(p);
    const actualPrint=await printReceipt(p,0);
    // Wait for the existing inline cleanup, not an arbitrary sleep. The
    // printer-facing iframe otherwise still owns Firefox's Tab order.
    await p.waitForFunction(()=>window.BeadifyApp.el.printBtn.getAttribute('aria-busy')===null&&
      window.printFocusFrames[0]&&!window.printFocusFrames[0].isConnected);
    await p.bringToFront();
    await prepare(p);await activate(p,'printBtn');
    if(!reference)assert.equal(await id(p,'toast').textContent(),'','hide only the earlier print-path receipt on a new request');
    await id(p,'imgRemove').click();
    assert.ok(await id(p,'printBtn').evaluate(b=>b.disabled));
    await release(p);
    assert.deepEqual(await printReceipt(p,1),actualPrint);
    const printDisabledAfterClear=await id(p,'printBtn').evaluate(b=>b.disabled);
    if(!reference)assert.ok(printDisabledAfterClear,'late print cannot re-enable an unavailable workbench action');
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({engine,width,forced,focus,realDisabled,ariaDisabled,disabledAfterClear,
      printFocus,printDisabledAfterClear,actualPrint,exactOutput:original}));
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1});
