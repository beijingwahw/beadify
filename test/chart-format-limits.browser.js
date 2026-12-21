'use strict';
const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const path=require('node:path');
const {chromium}=require('playwright');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
async function run(){
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
  try{
    const c=await browser.newContext({viewport:{width:320,height:568},deviceScaleFactor:2,isMobile:true,hasTouch:true,acceptDownloads:true});
    await c.addInitScript(()=>{
      window.chartWorkerCalls=[];
      const orig=Worker.prototype.postMessage;
      Worker.prototype.postMessage=function(msg,...params){
        if(msg?.type==='process'||msg?.type==='scan')window.chartWorkerCalls.push(msg.type);
        return orig.call(this,msg,...params);
      };
    });
    const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
    await p.goto(url);
    const image=Buffer.from(await p.evaluate(()=>{
      const cv=document.createElement('canvas');cv.width=12;cv.height=2000;
      const ctx=cv.getContext('2d');ctx.fillStyle='#fb890c';ctx.fillRect(0,0,4,2000);
      ctx.fillStyle='#05172e';ctx.fillRect(4,0,4,2000);
      ctx.fillStyle='#cc5f36';ctx.fillRect(8,0,4,2000);
      return cv.toDataURL('image/png').split(',')[1];
    }),'base64');
    await p.locator('#fileInput').setInputFiles({name:'long-sample.png',mimeType:'image/png',buffer:image});
    await p.locator('#sourceReady').waitFor();
    assert.match(await p.locator('#boardPlanSummary').textContent(),/48 × 8000 格.*超出图纸范围/);
    const primary=p.locator('#mbGenerate');
    assert.match(await primary.textContent(),/先裁剪照片/);
    assert.equal(await primary.getAttribute('aria-controls'),'cropOverlay');
    assert.match(await p.locator('#esGenerate').textContent(),/先裁剪照片/,'both primary actions agree with the current plan');
    if(process.env.BEADIFY_SHOTS_DIR)await p.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,'tall-photo-primary-crop.png'),animations:'disabled'});
    await primary.tap();await p.locator('#cropOverlay').waitFor();
    await p.keyboard.press('Escape');
    await p.waitForFunction(()=>document.activeElement.id==='mbGenerate');
    await p.locator('#mbControls').tap();
    await p.locator('#generateBtn').tap(); // other generation entry points retain the same format guard
    assert.match(await p.locator('#toast').textContent(),/降低列数，或先裁剪/);
    await p.keyboard.press('Escape');
    assert.equal(await p.locator('#resultActions').isVisible(),false);
    assert.equal(await p.locator('#loader').isVisible(),false);
    assert.deepEqual(await p.evaluate(()=>window.chartWorkerCalls),[]);

    await p.locator('#beginnerToggle').tap();
    await p.locator('#mbControls').tap();
    await p.locator('#scanBtn').tap();
    await p.waitForFunction(()=>document.querySelector('#scanProgress').textContent.includes('裁剪后再用顾问'));
    assert.deepEqual(await p.evaluate(()=>window.chartWorkerCalls),[]);
    await p.locator('#scanClose').tap();
    await p.keyboard.press('Escape');
    if(process.env.BEADIFY_SHOTS_DIR)await p.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,'tall-photo-preflight.png'),animations:'disabled'});

    await primary.tap();await p.locator('#cropOverlay').waitFor();
    await p.locator('#cropSquare').check();
    await p.locator('#cropApply').tap();
    assert.equal(await p.locator('#sourceReadyDims').textContent(),'12×12 px');
    assert.match(await primary.textContent(),/生成图纸/);
    assert.equal(await primary.getAttribute('aria-controls'),null);
    await p.locator('#boardPlanChoices [data-budget="1"]').tap();
    await p.locator('#mbGenerate').tap();
    await p.waitForFunction(()=>document.querySelector('#gridPill').textContent==='29 × 29');
    assert.deepEqual(await p.evaluate(()=>window.chartWorkerCalls),['process']);
    const [pdf]=await Promise.all([p.waitForEvent('download'),p.locator('#boardsPdfBtn').click()]);
    assert.equal(pdf.suggestedFilename(),'beadify-boards-29x29.pdf');
    assert.match((await readFile(await pdf.path())).subarray(0,30).toString('ascii'),/^%PDF-/);
    assert.deepEqual(errors,[]);
    console.log('320px: out-of-format 48×8000 prevented before resampling/generation, no worker generation or scan dispatch; both primary actions say crop and restore Generate when legal; guided square crop prints a valid 29×29 PDF.');
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
