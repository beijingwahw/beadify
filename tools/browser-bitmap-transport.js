/* global window, document, performance, requestAnimationFrame, Worker, createImageBitmap */
'use strict';
// Optional loopback experiment only. Uses public original fixtures kept outside Git.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto'),pw=require('playwright');
const browserName=process.env.BEADIFY_RASTER_BROWSER||'chromium';
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const sourceFiles=[[
 'apollo',process.env.BEADIFY_BIG_PHOTO,'94d529d4338a5e9a227a5f4cacf332e89c180c5414d185ee7eb0c48a61a5a7e5'
],[
 'zinnia',process.env.BEADIFY_ZINNIA_PHOTO,'68f0744df31a025c1d62887c579114fe40f5bafa6b8a519002ab21fdcbab98d1'
]];
const fixtures=[...sourceFiles,['soft-alpha',null],['p3-to-srgb',null]];
async function examine(page,name){return page.evaluate(async name=>{
 const fixture=()=>{
  if(name==='apollo'||name==='zinnia')return [window.BeadifyApp.state.src,'jpeg'];
  const cv=document.createElement('canvas');cv.width=2212;cv.height=3187;
  const cx=cv.getContext('2d',{willReadFrequently:true,colorSpace:name==='p3-to-srgb'?'display-p3':'srgb'});
  if(name==='soft-alpha'){
   const g=cx.createLinearGradient(0,0,cv.width,cv.height);
   g.addColorStop(0,'rgba(255,2,240,.0039)');g.addColorStop(.3,'rgba(9,156,188,.32)');
   g.addColorStop(.68,'rgba(200,35,27,.52)');g.addColorStop(1,'rgba(15,125,69,.99)');
   cx.fillStyle=g;cx.fillRect(0,0,cv.width,cv.height);
   cx.globalCompositeOperation='destination-out';cx.beginPath();cx.ellipse(1100,1135,875,695,.32,0,2*Math.PI);cx.fill();
   cx.globalCompositeOperation='source-over';cx.fillStyle='rgba(78,14,133,.025)';cx.fillRect(32,62,1187,967);
   return [cv,'synthetic alpha'];
  }
  const colors=['color(display-p3 1 0.1 0.12 / .22)','color(display-p3 0.04 1 0.3 / .46)','color(display-p3 0.08 0.35 1 / .91)'];
  const space=cx.getContextAttributes?.()?.colorSpace||'unobservable';
  colors.forEach((val,i)=>{cx.fillStyle=val;cx.fillRect(i*455,i*700,1428,1432)});
  const ordinary=document.createElement('canvas');ordinary.width=cv.width;ordinary.height=cv.height;
  ordinary.getContext('2d').drawImage(cv,0,0);cv.width=1;
  return [ordinary,space+' to srgb'];
 };
 const [cv,source]=fixture(),w=cv.width,h=cv.height;
 const worker=new Worker('/js/bitmap-transport-lab-worker.js',{type:'module'});
 const through=(msg,key)=>new Promise((resolve,reject)=>{
  worker.onmessage=e=>e.data.error?reject(new Error(e.data.error)):resolve(e.data);
  worker.onerror=reject;worker.postMessage(msg,[key]);
 });
 const route=async kind=>{
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  const t=performance.now();
  if(kind==='raw'){
   const raw=cv.getContext('2d',{willReadFrequently:true}).getImageData(0,0,w,h).data;
   const main=performance.now()-t,result=await through({raw,w,h},raw.buffer);
   return {...result,main,elapsed:performance.now()-t};
  }
  const bitmap=await (kind==='bitmap'?createImageBitmap(cv):createImageBitmap(cv,{premultiplyAlpha:'none',colorSpaceConversion:'none'}));
  try{
   const main=performance.now()-t,result=await through({bitmap,w,h},bitmap);
   return {...result,main,elapsed:performance.now()-t};
  }finally{bitmap.close()}
 };
 try{
  const raw=await route('raw'),rows={};
  for(const kind of ['bitmap','bitmap-none']){
   try{
    const x=await route(kind),eq=k=>JSON.stringify(x[k])===JSON.stringify(raw[k]);
    rows[kind]={...x,exact:Object.fromEntries(['source','capped','noCut','capCut','cut'].map(k=>[k,eq(k)]))};
   }catch(e){rows[kind]={error:String(e?.message||e)}}
  }
  return {name,source,w,h,raw,rows};
 }finally{worker.terminate()}
},name)}
async function main(){
 const worker=fs.readFileSync(path.join(__dirname,'fixtures','bitmap-transport-worker.mjs'),'utf8');
 const browser=await pw[browserName].launch(browserName==='chromium'?{executablePath:process.env.CHROMIUM_EXECUTABLE||undefined}:{});
 try{
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:browserName!=='firefox',hasTouch:true,serviceWorkers:'block'});
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/js/bitmap-transport-lab-worker.js',r=>r.fulfill({contentType:'application/javascript',body:worker}));
  await page.goto(url,{waitUntil:'domcontentloaded'});
  for(const [name,fixture,expected] of fixtures){
   if(expected){
    assert.ok(fixture,'Set BEADIFY_BIG_PHOTO and BEADIFY_ZINNIA_PHOTO to pinned official sources.');
    const buffer=fs.readFileSync(fixture);assert.equal(createHash('sha256').update(buffer).digest('hex'),expected);
    await page.locator('#fileInput').setInputFiles({name:name+'.jpg',mimeType:'image/jpeg',buffer});
    await page.waitForFunction(n=>window.BeadifyApp?.state?.srcName===n,name+'.jpg');
   }
   const result=await examine(page,name);assert.ok(Math.max(result.w,result.h)>2048);
   console.log(JSON.stringify({browserName,version:browser.version(),...result}));
  }
  assert.deepEqual(errors,[]);
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
