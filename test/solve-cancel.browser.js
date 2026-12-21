'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const path=require('node:path');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const sample=path.join(__dirname,'..','public','assets','sample-earth.jpg');
async function paper(p){
  const [download]=await Promise.all([p.waitForEvent('download'),p.locator('#boardsPdfBtn').tap()]);
  return readFile(await download.path());
}
async function run(){
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
  try{
    const ctx=await browser.newContext({viewport:{width:320,height:568},isMobile:true,hasTouch:true,acceptDownloads:true,serviceWorkers:'block'});
    const p=await ctx.newPage(),errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    let release,initial=true,started=0;
    const boot=new Promise(resolve=>{release=resolve});
    await ctx.route(/\/js\/worker\.js(?:\?|$)/,async route=>{
      started++;
      if(initial){
        await boot;
        try{await route.abort()}catch(e){/* the user already terminated this worker */}
      }else await route.continue();
    });
    await p.goto(url);
    const [pick]=await Promise.all([p.waitForEvent('filechooser'),p.locator('#esUpload').tap()]);
    await pick.setFiles(sample);
    await p.locator('#sourceReadyTitle').waitFor();
    await p.locator('#boardPlanChoices [data-budget="1"]').tap();
    const generate=p.locator('#mbGenerate'),cancel=p.locator('#photoPrepCancel'),pdf=p.locator('#boardsPdfBtn');
    await generate.tap();await cancel.waitFor();
    assert.doesNotMatch(await p.locator('#loaderText').textContent(),/缩小原照片/);
    await cancel.tap();await p.locator('#loader.show').waitFor({state:'detached'});
    assert.equal(await p.locator('#resultActions').isVisible(),false);
    assert.equal(await p.locator('#sourceReadyName').textContent(),'sample-earth.jpg');
    assert.equal(await generate.evaluate(e=>e===document.activeElement),true);
    assert.match(await p.locator('#toast').textContent(),/已取消，照片仍可继续使用/);
    initial=false;release();
    await generate.tap();
    await p.waitForFunction(()=>document.querySelector('#gridPill').textContent==='29 × 29',null,{timeout:80000});
    const old=await paper(p);
    const snapshot=()=>p.evaluate(()=>{
      const a=window.BeadifyApp;
      return {grid:Array.from(a.state.result),sample:Array.from(a._srcGrid),
        undo:a.undoStack.length,stock:localStorage.getItem('beadify:stock:v1')};
    });
    const before=await snapshot();
    await p.locator('#assemblyBtn').tap();await p.locator('#asmNext').tap();
    await p.waitForFunction(()=>document.querySelector('#asmHint').textContent.includes('已确认 1 / 29'));
    await p.keyboard.press('Escape');
    const choose=async()=>{await p.locator('#mbControls').tap();await p.locator('#beadPresets [data-val="64"]').tap()};
    await choose();await cancel.waitFor();assert.equal(await pdf.isDisabled(),true);
    await p.keyboard.press('Escape');
    await p.locator('#loader.show').waitFor({state:'detached'});
    assert.match(await p.locator('#toast').textContent(),/已取消，照片和原图纸未改动/);
    assert.deepEqual(await snapshot(),before);
    assert.ok(old.equals(await paper(p)));
    await p.locator('#assemblyBtn').tap();await p.waitForFunction(()=>document.querySelector('#asmHint').textContent.includes('已确认 1 / 29'));
    await p.keyboard.press('Escape');
    await generate.tap();
    await p.waitForFunction(()=>document.querySelector('#gridPill').textContent==='64 × 64',null,{timeout:90000});
    assert.notDeepEqual(await paper(p),old);
    assert.equal(await cancel.isVisible(),false);
    assert.ok(started>=2,'the actual Worker is restarted and used after cancel');
    assert.deepEqual(errors,[]);
    console.log('320px NASA JPEG: native cancel before worker start, Escape during a new solve, prior PDF/sample/stock/undo and assembly unchanged; restarted worker completes the requested 64×64.');
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
