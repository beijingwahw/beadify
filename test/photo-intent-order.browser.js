'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),pw=require('playwright');
const e=process.env,engine=e.BEADIFY_INTENT_BROWSER||'chromium',baseline=e.BEADIFY_INTENT_BASELINE==='1';
const base=e.BEADIFY_URL||'http://127.0.0.1:3000/';
const id='62910000-0000-4000-8000-264829000001',delayedPath='/api/patterns/'+id;
const shared={id,name:'Deliberately delayed mock gallery chart',gridW:2,gridH:2,brand:'mard',tier:96,nospec:true,maxColors:0,mode:'perfect',data:'AQEBAQ=='};
const btn=(p,id)=>p.locator('#'+id);
const read=p=>p.evaluate(()=>{
 const a=window.BeadifyApp;return {name:a.state.srcName,photo:a._sourceIsPhoto,result:a.state.result?[...a.state.result]:null,
  compare:!document.querySelector('#sourceCompareBtn').hidden,toast:document.querySelector('#toast').textContent,
  loading:document.querySelector('#loader').classList.contains('show')};
});
async function pdf(p){
 const[d]=await Promise.all([p.waitForEvent('download'),btn(p,'boardsPdfBtn').click()]);return fs.readFile(await d.path());
}
async function exercise(b,w,kind){
 const phone=w===320;
 const ctx=await b.newContext({viewport:{width:w,height:phone?568:900},hasTouch:phone,isMobile:phone&&engine!=='firefox',
  serviceWorkers:'block',acceptDownloads:true});
 try{
  const p=await ctx.newPage(),unexpected=[],errors=[];
  p.on('request',r=>{if(!r.url().startsWith(new URL(base).origin+'/')&&!r.url().startsWith('blob:'))unexpected.push(r.url())});
  p.on('pageerror',e=>errors.push(e.message));
  let release,arrive;
  const gate=new Promise(r=>{release=r}),arrival=new Promise(r=>{arrive=r});
  await p.route('**'+delayedPath,async r=>{
   assert.equal(r.request().method(),'GET');arrive();await gate;
   await r.fulfill({status:kind==='error'?503:200,json:kind==='error'?{code:'offline'}:shared});
  });
  if(kind==='photo-before-share')await p.route('**/api/patterns',r=>r.fulfill({json:{patterns:[{id,name:shared.name,grid_w:2,grid_h:2}],next:null}}));
  await p.addInitScript(({delayedPath,holdSniff,holdPhoto})=>{
   const fetcher=window.fetch;
   window.fetch=async function(input,...args){
    const response=await fetcher.call(window,input,...args);
    if(input===delayedPath){
     const decode=response.json.bind(response);
     response.json=async()=>{try{return await decode()}finally{setTimeout(()=>{window.__photoIntentNetworkDone=true},1)}};
    }
    return response;
   };
   if(holdPhoto){
    const base=window.Image;
    window.Image=class extends base {
     set src(value){
      if(!window.__photoIntentReleaseImg&&value.startsWith('blob:')){
       window.__photoIntentReleaseImg=()=>{this.addEventListener('load',()=>setTimeout(()=>{window.__photoIntentOldDecodeDone=true},1),{once:true});super.src=value};
      }else super.src=value;
     }
     get src(){return super.src}
    };
   }
   if(holdSniff){
    const read=Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer=function(){
     if(window.__photoIntentHoldSniff){
      window.__photoIntentHoldSniff=false;
      return new Promise(resolve=>{window.__photoIntentReleaseSniff=()=>resolve(read.call(this));});
     }
     return read.call(this);
    };
   }
  },{delayedPath,holdSniff:kind==='metadata',holdPhoto:kind==='photo-before-share'});
  await p.goto(kind==='photo-before-share'?base:new URL('?p='+id,base).href,{waitUntil:'domcontentloaded'});
  if(kind!=='photo-before-share')await arrival;
  if(kind==='active'){
   release();await p.waitForFunction(()=>window.__photoIntentNetworkDone===true);
   const after=await read(p);assert.deepEqual([after.name,after.result,after.photo,after.compare,after.loading],[shared.name,[1,1,1,1],false,false,false]);
   assert.match((await pdf(p)).subarray(0,12).toString(),/^%PDF-/);assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
   console.log(engine,w,kind,'most recent share still opens normally and produces a real PDF');return;
  }
  const bytes=Buffer.from(await p.evaluate(()=>{
   const c=document.createElement('canvas');c.width=c.height=64;
   const x=c.getContext('2d');x.fillStyle='#276273';x.fillRect(0,0,64,64);x.fillStyle='#df9b52';x.fillRect(22,19,24,26);
   return c.toDataURL().split(',')[1];
  }),'base64');
  if(kind==='photo-before-share'){
   await btn(p,'fileInput').setInputFiles({name:'older-photo.png',mimeType:'image/png',buffer:bytes});
   await p.waitForFunction(()=>!!window.__photoIntentReleaseImg);
   if(phone)await btn(p,'mbControls').click();
   await btn(p,'galleryBtn').click();await p.locator('#galleryGrid .gal-card .gal-meta').click();await arrival;
   await p.evaluate(()=>window.__photoIntentReleaseImg());
   await p.waitForFunction(()=>window.__photoIntentOldDecodeDone===true);
   if(baseline)await p.waitForFunction(()=>window.BeadifyApp.state.srcName==='older-photo.png');
   else assert.deepEqual([(await read(p)).name,(await read(p)).loading],['',true]);
   release();await p.waitForFunction(()=>window.__photoIntentNetworkDone===true);
   assert.deepEqual([(await read(p)).name,(await read(p)).result],[shared.name,[1,1,1,1]]);
   assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
   console.log(engine,w,kind,baseline?'baseline showed the previous decode before the later gallery choice arrived':'previous decode ignored while the newer explicit gallery card loaded');return;
  }
  if(kind==='metadata'){
   await p.evaluate(()=>{window.__photoIntentHoldSniff=true});
   await btn(p,'fileInput').setInputFiles({name:'camera-without-type',mimeType:'application/octet-stream',buffer:bytes});
   await p.waitForFunction(()=>!!window.__photoIntentReleaseSniff);
   release();await p.waitForFunction(()=>window.__photoIntentNetworkDone===true);
   const waiting=await read(p);
   await p.evaluate(()=>window.__photoIntentReleaseSniff());
   if(baseline){assert.equal(waiting.name,shared.name);console.log(engine,w,kind,'baseline stale share displaced the newer local camera choice while its signature was read');return}
   assert.equal(waiting.name,'');
   await p.waitForFunction(()=>window.BeadifyApp.state.srcName==='camera-without-type');
   assert.equal((await read(p)).photo,true);
  }else{
   if(!phone){
    const[picker]=await Promise.all([p.waitForEvent('filechooser'),btn(p,'dropzone').click()]);
    await picker.setFiles({name:'chosen-photo.png',mimeType:'image/png',buffer:bytes});
   }else await btn(p,'fileInput').setInputFiles({name:'chosen-photo.png',mimeType:'image/png',buffer:bytes});
   await p.waitForFunction(()=>window.BeadifyApp.state.srcName==='chosen-photo.png');
   await p.locator('#boardPlanChoices [data-budget="1"]').click();await btn(p,phone?'mbGenerate':'esGenerate').click();
   await btn(p,'resultActions').waitFor();
   const live=await read(p),openPaper=await pdf(p);assert.equal(live.result.length,841);
   release();await p.waitForFunction(()=>window.__photoIntentNetworkDone===true);
   const after=await read(p);
   if(baseline){
    if(kind==='success')assert.deepEqual([after.name,after.result.length,after.photo],[shared.name,4,false]);
    else assert.match(after.toast,/当前离线/);
    console.log(engine,w,kind,'baseline stale share '+(kind==='success'?'overwrote the local chart':'showed a misleading offline error'));
    return;
   }
   assert.deepEqual([after.name,after.photo,after.compare,after.loading],[live.name,live.photo,live.compare,false]);
   assert.deepEqual(after.result,live.result);assert.doesNotMatch(after.toast,/离线|加载分享/);
   assert.deepEqual(await pdf(p),openPaper);
  }
  assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
  console.log(engine,w,kind,'newer photo intent retained; stale remote response cannot change the workbench.');
 }finally{await ctx.close()}
}
(async()=>{
 const browser=await pw[engine].launch(engine==='chromium'?{executablePath:e.CHROMIUM_EXECUTABLE||undefined}:{});
 try{for(const kind of e.BEADIFY_INTENT_CASE?[e.BEADIFY_INTENT_CASE]:['success','error','metadata'])await exercise(browser,+(e.BEADIFY_INTENT_WIDTH||320),kind)}
 finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
