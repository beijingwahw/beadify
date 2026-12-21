/* global window, document, Worker */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {createHash}=require('node:crypto'),pw=require('playwright');
const e=process.env,engine=e.BEADIFY_ADVISOR_ENGINE||'chromium',base=e.BEADIFY_BASE_URL,view=e.BEADIFY_URL;
assert.ok(base&&view&&[base,view].every(v=>new URL(v).hostname==='127.0.0.1'),'only two local revisions');
const sha=x=>createHash('sha256').update(x).digest('hex');
const k=(p,name)=>p.locator('#'+name);
async function go(browser,url,photo,scenario){
 const c=await browser.newContext({viewport:{width:390,height:844},isMobile:engine!=='firefox',hasTouch:true,
   acceptDownloads:true,reducedMotion:'reduce',serviceWorkers:'block'});
 try{
  let release,caught,urlWasRouted=false,routeError;
  const gate=new Promise(resolve=>{release=resolve});
  const arrived=new Promise(resolve=>{caught=resolve});
  if(scenario!=='reference'){
   await c.route('**/js/advisor-sample-worker.js',async route=>{
    if(urlWasRouted){await route.continue();return}
    urlWasRouted=true;caught();
    if(scenario==='cancel')await gate;
    try{
     if(scenario==='blocked')await route.abort();else await route.continue();
    }catch(error){routeError=String(error)}
   });
  }
  const p=await c.newPage(),outside=[],errors=[];
  p.on('pageerror',x=>errors.push(x.message));p.on('request',r=>{if(!r.url().startsWith(new URL(url).origin+'/')&&!r.url().startsWith('blob:'))outside.push(r.url())});
  await c.addInitScript(()=>{
   window.__advisorProof={queued:0,term:0};
   const send=Worker.prototype.postMessage,end=Worker.prototype.terminate,ourJobs=new WeakSet();
   Worker.prototype.postMessage=function(v,...args){if(v?.targets&&v.data){ourJobs.add(this);window.__advisorProof.queued++}return send.call(this,v,...args)};
   Worker.prototype.terminate=function(){if(ourJobs.has(this))window.__advisorProof.term++;return end.call(this)};
  });
  await p.goto(url,{waitUntil:'domcontentloaded'});await k(p,'esUpload').waitFor();
  await k(p,'fileInput').setInputFiles({name:'Artemis.jpg',mimeType:'image/jpeg',buffer:photo});
  await k(p,'sourceReady').waitFor();await p.locator('#boardPlanChoices [data-budget="1"]').click();
  if(await k(p,'beginnerToggle').getAttribute('aria-expanded')==='false')await k(p,'beginnerToggle').click();
  if(await k(p,'mbControls').getAttribute('aria-expanded')!=='true')await k(p,'mbControls').click();
  const open=async()=>{await k(p,'scanBtn').click();await k(p,'scanOverlay').waitFor()};
  const close=async()=>{await p.keyboard.press('Escape');await k(p,'scanOverlay').waitFor({state:'hidden'});
   await p.waitForFunction(()=>document.activeElement.id==='scanBtn')};
  await open();
  if(scenario==='cancel'){
   // Hold the actual Worker module response, not application state.
   let timer;
   try{await Promise.race([arrived,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('worker module not requested')),20000)})])}
   finally{clearTimeout(timer)}
   await p.waitForFunction(()=>window.__advisorProof.queued===1);
   await close();release();
   assert.equal(await k(p,'sourceReady').isVisible(),true);
   const ready=await p.evaluate(()=>{const a=window.BeadifyApp,q=window.__advisorProof;return {sample:!!a._srcCache,chart:!!a.state.result,advisorBusy:!!a._advisorRaster,terminated:q.term}});
   assert.deepEqual(ready,{sample:false,chart:false,advisorBusy:false,terminated:1});
   await open();
  }
  await k(p,'scanRec').waitFor({timeout:95000});
  const report=await p.evaluate(()=>{const a=window.BeadifyApp;return {rows:a._scanResults,rec:a._scanRec,completed:!a._advisorRaster,photo:a.state.srcName}});
  assert.ok(report.completed&&report.rows.length>=3);
  await close();if(await k(p,'mbControls').getAttribute('aria-expanded')==='true')await p.keyboard.press('Escape');
  await k(p,'mbGenerate').click();await k(p,'resultActions').waitFor({timeout:45000});
  const [file]=await Promise.all([p.waitForEvent('download'),k(p,'boardsPdfBtn').click()]);
  report.paper=sha(await fs.readFile(await file.path()));
  const grid=await p.evaluate(()=>[...window.BeadifyApp.state.result]);report.grid=sha(Buffer.from(grid.map(x=>x+1)));
  assert.equal(urlWasRouted,scenario!=='reference');assert.deepEqual(outside,[]);assert.deepEqual(errors,[]);
  if(scenario!=='cancel')assert.equal(routeError,undefined);
  return report;
 }finally{await c.close()}
}
(async()=>{
 const tall=e.BEADIFY_ADVISOR_RECOVERY_CASE==='tall';
 const f=path.join(e.BEADIFY_FROZEN_PHOTOS,tall?'earthrise-nasa-original.jpg':'himalayas-original.jpg'),photo=await fs.readFile(f);
 assert.equal(sha(photo),tall?'baa407f00962fa70cf5eeb35f7139a352a0f9d637ca529ed6f491aac93baa778':
  'e8ce1035c7e6764f6bcdaafae60b92ab6ea668d7a44d0a74c11b015462aceb03');
 const b=await pw[engine].launch(engine==='chromium'?{executablePath:e.CHROMIUM_EXECUTABLE||undefined}:{});
 try{
  const expected=await go(b,base,photo,'reference');
  for(const scenario of ['cancel','blocked']){
   assert.deepEqual(await go(b,view,photo,scenario),expected);
   console.log(engine,scenario,'per-size rows, photo identity, completed default grid, and PDF all match reference after recovery');
  }
 }finally{await b.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
