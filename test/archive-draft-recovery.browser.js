'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),pw=require('playwright');
const e=process.env,engine=e.BEADIFY_ARCHIVE_BROWSER||'chromium',baseline=e.BEADIFY_ARCHIVE_BASELINE==='1';
const url=e.BEADIFY_URL||'http://127.0.0.1:3000/';
const btn=(p,id)=>p.locator('#'+id);
const read=p=>p.evaluate(()=>{
 const a=window.BeadifyApp,leave=new window.Event('beforeunload',{cancelable:true});window.dispatchEvent(leave);
 return {cells:[...a.state.result],clean:a._savedClean,leave:leave.defaultPrevented,pending:!!a._sessionDraft};
});
async function file(p,id){
 const[d]=await Promise.all([p.waitForEvent('download'),btn(p,id).click()]);return fs.readFile(await d.path());
}
async function cycle(browser,width,kind){
 const phone=width===320;
 const ctx=await browser.newContext({viewport:{width,height:phone?568:900},hasTouch:phone,isMobile:phone&&engine!=='firefox',serviceWorkers:'block',acceptDownloads:true});
 try{
  const p=await ctx.newPage(),errors=[];p.on('pageerror',x=>errors.push(x.message));await p.goto(url,{waitUntil:'domcontentloaded'});
  const buffer=Buffer.from(await p.evaluate(()=>{
   const c=document.createElement('canvas');c.width=c.height=72;
   const x=c.getContext('2d');x.fillStyle='#2c5d62';x.fillRect(0,0,72,72);
   x.fillStyle='#deae53';x.beginPath();x.arc(36,38,19,0,Math.PI*2);x.fill();return c.toDataURL().split(',')[1];
  }),'base64');
  await btn(p,'fileInput').setInputFiles({name:'draft-fixture.png',mimeType:'image/png',buffer});
  await btn(p,'sourceReady').waitFor();await p.locator('#boardPlanChoices [data-budget="1"]').click();
  await btn(p,phone?'mbGenerate':'esGenerate').click();await btn(p,'resultActions').waitFor();
  let portable;
  if(kind==='portable'){
   await btn(p,'portableOpen').click();portable=await file(p,'portableDownload');await p.keyboard.press('Escape');
  }else{
   if(phone)await btn(p,'mbControls').click();
   await btn(p,'saveLocalBtn').click();await p.waitForFunction(()=>document.querySelector('#toast').textContent.includes('已保存到本地画廊'));
   if(phone)await p.keyboard.press('Escape');
  }
  const clean=await read(p);
  await btn(p,'diagramToolsSummary').click();await btn(p,'cellEditBtn').click();
  await btn(p,'cellEditColor').selectOption('-1');await btn(p,'cellEditApply').click();await p.keyboard.press('Escape');
  const edited=await read(p);assert.equal(edited.cells.filter(z=>z<0).length,1);
  assert.equal(edited.leave,true);assert.equal(edited.pending,false);
  const editedPdf=await file(p,'boardsPdfBtn');
  if(kind==='portable'){
   await btn(p,'portableOpen').click();
   await btn(p,'portableInput').setInputFiles({name:'beadify-fixture.beadify',mimeType:'application/octet-stream',buffer:portable});
   await btn(p,'portablePreview').waitFor();assert.deepEqual(await read(p),edited,'preview does not replace the working chart');
   await btn(p,'portableApply').click();
  }else{
   if(phone)await btn(p,'mbControls').click();
   await btn(p,'galleryBtn').click();await btn(p,'galTabLocal').click();await p.locator('#galleryGrid .gal-card .gal-meta').click();
   await p.waitForFunction(()=>document.querySelector('#toast').textContent.includes('已恢复：'));
   if(phone&&await btn(p,'mbControls').getAttribute('aria-expanded')==='true')await p.keyboard.press('Escape');
  }
  const current=await read(p);assert.deepEqual(current.cells,clean.cells);
  if(baseline){
   assert.equal(current.pending,false);assert.equal(await btn(p,'sessionDraftRestore').isVisible(),false);
   console.log(engine,width,kind,'baseline: replacing with a valid archive loses the unsaved edited peg; beforeunload='+current.leave);
   return;
  }
  assert.deepEqual([current.clean,current.pending,current.leave],[true,true,true],'the loaded chart is backed up, but the archived-away edit is still unsaved');
  await btn(p,'sessionDraftRestore').click();
  assert.deepEqual(await read(p),edited,'recover the edited chart without holding an unnecessary draft of the saved chart');
  assert.equal(await btn(p,'sourceCompareBtn').isVisible(),false);assert.deepEqual(await file(p,'boardsPdfBtn'),editedPdf);
  assert.deepEqual(errors,[]);
  console.log(engine,width,kind,'exact edit and PDF recovered, loaded copy stayed clean, and source was not retained');
 }finally{await ctx.close()}
}
(async()=>{
 const browser=await pw[engine].launch(engine==='chromium'?{executablePath:e.CHROMIUM_EXECUTABLE||undefined}:{});
 try{for(const kind of e.BEADIFY_ARCHIVE_KIND?[e.BEADIFY_ARCHIVE_KIND]:['local','portable'])await cycle(browser,+(e.BEADIFY_ARCHIVE_WIDTH||320),kind)}
 finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
