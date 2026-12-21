/* global window */
'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs/promises');
const {chromium}=require('playwright');
const url=process.env.BEADIFY_URL,root=process.env.BEADIFY_ANIMATED_FIXTURES;
const id=(p,k)=>p.locator('#'+k);
async function download(p){
 const d=p.waitForEvent('download',{timeout:25000});d.catch(()=>{});
 await id(p,'boardsPdfBtn').click();return fs.readFile(await (await d).path());
}
async function run(){
 assert.equal(new URL(url).hostname,'127.0.0.1');assert.ok(root);
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
 try{
  const c=await b.newContext({viewport:{width:320,height:568},isMobile:true,hasTouch:true,reducedMotion:'reduce',
    serviceWorkers:'block',acceptDownloads:true});
  try{
   const p=await c.newPage(),errors=[];
   p.on('pageerror',e=>errors.push(e.message));await p.goto(url,{waitUntil:'domcontentloaded'});
   await p.evaluate(()=>{
    const app=window.BeadifyApp,realLoad=app.loadFile,nativeSlice=window.Blob.prototype.slice;
    app.loadFile=async function(file){
     try{return await realLoad.call(this,file);}
     finally{if(file?.name==='older-poster.apng')window.olderDefaultPosterChecked=true;}
    };
    window.Blob.prototype.slice=function(...a){
     const part=nativeSlice.apply(this,a);
     if(this?.name==='older-poster.apng'&&!window.releaseOlderPoster){
       const read=part.arrayBuffer.bind(part);
       part.arrayBuffer=()=>new Promise(resolve=>{window.releaseOlderPoster=()=>resolve(read());});
     }
     return part;
    };
   });
   const older=await fs.readFile(path.join(root,'poster.apng')),current=await fs.readFile(path.join(root,'opening.png'));
   await id(p,'fileInput').setInputFiles({name:'older-poster.apng',mimeType:'image/png',buffer:older});
   await p.waitForFunction(()=>typeof window.releaseOlderPoster==='function');
   await id(p,'fileInput').setInputFiles({name:'chosen-later.png',mimeType:'image/png',buffer:current});
   await p.waitForFunction(()=>window.BeadifyApp.state.srcName==='chosen-later.png');
   await id(p,'mbGenerate').click();await id(p,'resultActions').waitFor();
   const get=p=>p.evaluate(()=>{const a=window.BeadifyApp;return {name:a.state.srcName,chart:[...a.state.result]}});
   const prior=await get(p),paper=await download(p);
   await p.evaluate(()=>window.releaseOlderPoster());
   await p.waitForFunction(()=>window.olderDefaultPosterChecked===true);
   assert.deepEqual(await get(p),prior);
   assert.deepEqual(await download(p),paper);
   assert.deepEqual(errors,[]);
   console.log('delayed APNG header result cannot displace a newer real PNG or its exact PDF');
  }finally{await c.close()}
 }finally{await b.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
