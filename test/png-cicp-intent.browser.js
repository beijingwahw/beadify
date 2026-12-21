/* global window, requestAnimationFrame */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),{createHash}=require('node:crypto');
const {chromium}=require('playwright');
const e=process.env,url=e.BEADIFY_URL,root=e.BEADIFY_PNG_CICP_FIXTURES;
const id=(p,k)=>p.locator('#'+k),sha=b=>createHash('sha256').update(b).digest('hex');
async function get(target){
 const entries=JSON.parse(await fs.readFile(path.join(root,'manifest.json'),'utf8'));
 const entry=entries.find(x=>x.id===target),raw=await fs.readFile(path.join(root,entry.file));
 assert.equal(sha(raw),entry.sha256);return raw;
}
async function choose(p,name,mimeType,buffer){await id(p,'fileInput').setInputFiles({name,mimeType,buffer});}
async function ready(p,name){
 await p.waitForFunction(f=>window.BeadifyApp.state.srcName===f,name);
 await id(p,'sourceReady').waitFor();
}
async function pdf(p){
 const got=p.waitForEvent('download',{timeout:45000});got.catch(()=>{});
 await id(p,'boardsPdfBtn').click();const f=await got,b=await fs.readFile(await f.path());
 assert.equal(b.subarray(0,4).toString(),'%PDF');assert.equal(f.suggestedFilename(),'beadify-boards-29x29.pdf');
 return {len:b.length,sha:sha(b)};
}
async function main(){
 assert.equal(new URL(url).hostname,'127.0.0.1');assert.ok(root);
 const hdr=await get('earth-pq16'),ordinary=await get('earth-sdr16');
 const b=await chromium.launch({executablePath:e.CHROMIUM_EXECUTABLE});
 try{
  const c=await b.newContext({viewport:{width:320,height:568},hasTouch:true,isMobile:true,reducedMotion:'reduce',acceptDownloads:true});
  try{
   const p=await c.newPage(),errors=[],urls=[];
   p.on('pageerror',x=>errors.push(x.message));p.on('request',r=>{if(!r.url().startsWith(new URL(url).origin+'/')&&!r.url().startsWith('blob:'))urls.push(r.url());});
   await p.goto(url,{waitUntil:'domcontentloaded',timeout:90000});
   await p.waitForFunction(()=>!!window.navigator.serviceWorker.controller&&!!window.BeadifyApp);
   await c.setOffline(true);await p.reload({waitUntil:'domcontentloaded',timeout:90000});
   await p.evaluate(()=>{
     const original=window.Blob.prototype.slice;
     window.Blob.prototype.slice=function(...x){
       const piece=original.apply(this,x);
       if(this.name==='blocked-earlier-pq.png'&&x[0]===0&&x[1]===1024){
         const work=piece.arrayBuffer.bind(piece);
         piece.arrayBuffer=()=>new Promise((done,fail)=>{window.releasePqHeader=()=>work().then(done,fail);});
       }
       return piece;
     };
   });
   await choose(p,'blocked-earlier-pq.png','image/png',hdr);
   await p.waitForFunction(()=>typeof window.releasePqHeader==='function');
   await choose(p,'current-ordinary.png','image/png',ordinary);
   await ready(p,'current-ordinary.png');
   await p.evaluate(()=>window.releasePqHeader());
   await p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
   assert.equal(await id(p,'sourceReadyHdr').isVisible(),false);
   assert.equal(await p.evaluate(()=>window.BeadifyApp.state.srcName),'current-ordinary.png');
   await choose(p,'current-tagged.png','application/octet-stream',hdr);
   await ready(p,'current-tagged.png');
   await id(p,'sourceReadyHdr').waitFor({state:'visible'});
   await p.locator('#boardPlanChoices [data-budget="1"]').click();await id(p,'mbGenerate').click();
   await id(p,'resultActions').waitFor({timeout:90000});
   const before=await pdf(p),stroke=await p.evaluate(()=>[...window.BeadifyApp.state.result]);
   // Preserve the previous selected and chart state if native decoding fails.
   await choose(p,'bad-tagged.png','image/png',hdr.subarray(0,12));
   await p.waitForFunction(()=>window.document.getElementById('toast').classList.contains('show')&&
    /读取|打开|解码|加载失败/.test(window.document.getElementById('toast').textContent));
   assert.equal(await p.evaluate(()=>window.BeadifyApp.state.srcName),'current-tagged.png');
   assert.deepEqual(await p.evaluate(()=>[...window.BeadifyApp.state.result]),stroke);
   const after=await pdf(p);assert.deepEqual(after,before);
   assert.deepEqual(errors,[]);assert.deepEqual(urls,[]);
   console.log(JSON.stringify({offline:true,staleMetadataRejected:true,brokenFileKeptCurrentChart:true,sameActualPaper:after}));
  }finally{await c.close();}
 }finally{await b.close();}
}
main().catch(err=>{console.error(err);process.exitCode=1;});
