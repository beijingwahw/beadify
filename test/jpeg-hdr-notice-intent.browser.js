/* global window, requestAnimationFrame */
'use strict';
const {chromium}=require('playwright'),fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const url=process.env.BEADIFY_URL,root=process.env.BEADIFY_HDR_FIXTURES;
const {createHash}=require('node:crypto');
const sha=a=>createHash('sha256').update(a).digest('hex');
const id=(p,k)=>p.locator('#'+k);
async function choose(p,name,buffer,mimeType){
 await id(p,'fileInput').setInputFiles([]);
 await id(p,'fileInput').setInputFiles({name,mimeType,buffer});
 await p.waitForFunction(name=>window.BeadifyApp.state.srcName===name,name);
}
async function run(){
 assert.equal(new URL(url).hostname,'127.0.0.1');
 assert.ok(root,'BEADIFY_HDR_FIXTURES is required; see docs/hdr-board-import.md');
 const entries=JSON.parse(await fs.readFile(path.join(__dirname,'../docs/benchmarks/hdr-jpeg-inputs.json'),'utf8'));
 const target=entries.find(m=>m.content.includes('base_rec2100hlg')),control=entries.find(m=>m.real);
 const active=await fs.readFile(path.join(root,'primary-wpt',target.content));
 const normal=await fs.readFile(path.join(root,'derived',control.primaryFile));
 assert.equal(sha(active),target.rawSha);assert.equal(sha(normal),control.primarySha);
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
 try{
  const c=await b.newContext({viewport:{width:320,height:568},hasTouch:true,isMobile:true,acceptDownloads:true,reducedMotion:'reduce'});
  try{
   const p=await c.newPage(),errors=[],bad=[];
   p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>{if(!r.url().startsWith(new URL(url).origin+'/')&&!r.url().startsWith('blob:'))bad.push(r.url())});
   await p.goto(url,{waitUntil:'domcontentloaded'});
   await p.waitForFunction(()=>!!window.navigator.serviceWorker.controller);
   await c.setOffline(true);await p.reload({waitUntil:'domcontentloaded'});
   await p.evaluate(()=>{
    const slice=window.Blob.prototype.slice;
    window.Blob.prototype.slice=function(...args){
      const part=slice.apply(this,args);
      if(this.name==='held-hdr.jpg'&&args[1]===64*1024){
        const read=part.arrayBuffer.bind(part);
        part.arrayBuffer=()=>new Promise((yes,no)=>{window.releaseHdrMetadata=()=>read().then(yes,no);});
      }
      return part;
    };
   });
   // HDR decoded without waiting for the held metadata. That older warning
   // cannot turn up over a successfully opened ordinary JPEG.
   await choose(p,'held-hdr.jpg',active,'image/jpeg');
   await p.waitForFunction(()=>typeof window.releaseHdrMetadata==='function');
   assert.equal(await id(p,'sourceReadyHdr').isVisible(),false);
   await choose(p,'new-ordinary.jpg',normal,'image/jpeg');
   await p.evaluate(()=>window.releaseHdrMetadata());
   await p.evaluate(()=>new Promise(yes=>requestAnimationFrame(()=>requestAnimationFrame(yes))));
   assert.equal(await id(p,'sourceReadyHdr').isVisible(),false);
   await choose(p,'current-hdr.jpg',active,'application/octet-stream');
   await id(p,'sourceReadyHdr').waitFor({state:'visible'});
   await p.locator('#boardPlanChoices [data-budget="1"]').click();await id(p,'mbGenerate').click();await id(p,'resultActions').waitFor();
   const pending=p.waitForEvent('download',{timeout:25000});pending.catch(()=>{});
   await id(p,'boardsPdfBtn').click();
   const d=await pending;assert.equal(d.suggestedFilename(),'beadify-boards-7x28.pdf');
   const bytes=await fs.readFile(await d.path());assert.equal(bytes.subarray(0,4).toString(),'%PDF');
   assert.deepEqual(errors,[]);assert.deepEqual(bad,[]);
   console.log(JSON.stringify({offline:true,staleWarningBlocked:true,recoveredMime:true,pdfBytes:bytes.length}));
  }finally{await c.close();}
 }finally{await b.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1});
