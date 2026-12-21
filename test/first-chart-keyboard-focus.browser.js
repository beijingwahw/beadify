/* global window, document */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),pw=require('playwright');
const {createHash}=require('node:crypto');
const e=process.env,engine=e.BEADIFY_ENGINE||'chromium',url=e.BEADIFY_URL;
const file=e.BEADIFY_FIRST_PHOTO||path.join(__dirname,'../public/assets/sample-earth.jpg');
const id=(p,k)=>p.locator('#'+k),focus=p=>p.evaluate(()=>document.activeElement.id);
async function tabTo(p,wanted){
 for(let n=0;n<30;n++){
  const k=await focus(p);if(wanted.includes(k))return n;
  await p.keyboard.press('Tab');
 }
 throw Error('next step was not keyboard reachable: '+wanted.join(', '));
}
async function actualFocus(p,key){
 assert.ok(await id(p,key).evaluate(q=>{
  const r=q.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
  return q===document.activeElement&&q.contains(hit)&&r.top>=0&&r.bottom<=window.innerHeight&&
    window.getComputedStyle(q).outlineStyle!=='none';
 }),key+' holds real visible focus, not only document.activeElement');
}
async function waitForChart(p){
 await id(p,'resultActions').waitFor({timeout:90000});
 await id(p,'loader').waitFor({state:'hidden',timeout:90000});
}
async function upload(p,byKeys){
 await p.goto(url,{waitUntil:'commit',timeout:60000});await id(p,'esUpload').waitFor();
 const f=p.waitForEvent('filechooser');
 if(byKeys){await tabTo(p,['fileInput']);await p.keyboard.press('Space');}
 else await id(p,'esUpload').click();
 await (await f).setFiles(file);await id(p,'sourceReady').waitFor();
}
async function keyboardCase(b,width,height){
 const phone=width===320,pic={width,height:height??(phone?400:900)};
 const ctx=await b.newContext({viewport:pic,isMobile:phone&&engine!=='firefox',hasTouch:phone,
  serviceWorkers:'block',reducedMotion:'reduce',acceptDownloads:true});
 try{
  const p=await ctx.newPage();
  await upload(p,true);const key=phone?'mbGenerate':'esGenerate';
  await tabTo(p,[key]);await p.keyboard.press('Enter');await waitForChart(p);
  assert.equal(await focus(p),'sourceCompareBtn','after first keyboard Build, the next step is already focused');
  await actualFocus(p,'sourceCompareBtn');
  if(pic.height===225){
   assert.ok(await id(p,'canvasSummary').getAttribute('role')==='status');
   assert.match(await id(p,'canvasSummary').textContent(),/图纸已生成/);
   assert.ok(await p.locator('#toast.show').isHidden(),'no toast covers the focused Compare action');
  }
  if(e.BEADIFY_FOCUS_SHOTS){
   await fs.mkdir(e.BEADIFY_FOCUS_SHOTS,{recursive:true});
   await p.screenshot({path:path.join(e.BEADIFY_FOCUS_SHOTS,engine+'-'+width+'-ready.png'),animations:'disabled'});
  }
  await p.keyboard.press('Enter');await id(p,'sourceCompareOverlay').waitFor();
  const tabsToPaper=await tabTo(p,['sourceCompareDownload']);await actualFocus(p,'sourceCompareDownload');
  const d=p.waitForEvent('download');await p.keyboard.press('Enter');
  const pdf=await d,bytes=await fs.readFile(await pdf.path());
  assert.equal(bytes.subarray(0,4).toString(),'%PDF');
  await p.keyboard.press('Escape');await id(p,'sourceCompareOverlay').waitFor({state:'hidden'});
  await p.waitForFunction(()=>document.activeElement.id==='sourceCompareBtn');
  // A second keyboard generation is not an instruction to jump to Compare.
  await id(p,'canvasWrap').focus();
  await p.evaluate(()=>{window.__kFirst=window.BeadifyApp.state.result;});
  await p.keyboard.press('Space');
  await p.waitForFunction(()=>window.__kFirst!==window.BeadifyApp.state.result,undefined,{timeout:90000});
  assert.notEqual(await focus(p),'sourceCompareBtn','regeneration does not change keyboard intention');
  console.log(JSON.stringify({engine,width,height:pic.height,tabsFromGenerationToCompare:0,tabsToPaper,
   candidatePdf:pdf.suggestedFilename(),pdfSHA256:createHash('sha256').update(bytes).digest('hex'),regenerationFocusUnchanged:true}));
 }finally{await ctx.close()}
}
async function pointerAndIntention(b){
 if(engine!=='chromium')return; // Hold the actual worker request in a supported redirection context.
 for(const moved of [false,true]){
  const ctx=await b.newContext({viewport:{width:1366,height:900},serviceWorkers:'block',reducedMotion:'reduce'});
  try{
   const p=await ctx.newPage();
   let enter,release;
   const queued=new Promise(r=>{enter=r}),hold=new Promise(r=>{release=r});
   if(moved)await p.route(/\/js\/worker\.js\?v=/,async r=>{enter();await hold;await r.continue();},{times:1});
   try{
    await upload(p,false);
    if(moved){
     await id(p,'esGenerate').focus();await p.keyboard.press('Enter');
     await Promise.race([queued,new Promise((_,reject)=>{
      setTimeout(()=>reject(Error('the real main algorithm worker was not held')),20000).unref();
     })]);
     await p.waitForFunction(()=>!!window.BeadifyApp._pendingJob);
     await id(p,'portableOpen').focus();
     assert.equal(await focus(p),'portableOpen');
     release();
    }else await id(p,'esGenerate').click();
    await waitForChart(p);
    if(moved)assert.equal(await focus(p),'portableOpen','a later focus action wins over completion');
    else assert.notEqual(await focus(p),'sourceCompareBtn','pointer generation retains its existing focus behavior');
    console.log(JSON.stringify({engine,pointerPath:!moved,laterFocusRespected:moved}));
   }finally{release?.();}
  }finally{await ctx.close()}
 }
}
async function run(){
 assert.equal(new URL(url).hostname,'127.0.0.1');
 const b=await pw[engine].launch({executablePath:engine==='chromium'?e.CHROMIUM_EXECUTABLE:undefined});
 try{await keyboardCase(b,320,225);for(const w of [320,1366])await keyboardCase(b,w);await pointerAndIntention(b);}finally{await b.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
