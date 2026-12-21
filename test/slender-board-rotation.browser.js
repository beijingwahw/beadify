/* global window */
'use strict';
const {createHash}=require('node:crypto'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),pw=require('playwright');
const e=process.env,B=e.BEADIFY_ENGINE||'chromium',hash=a=>createHash('sha256').update(a).digest('hex');
const url=e.BEADIFY_URL,id=(p,n)=>p.locator('#'+n);
async function read(p){
 const img=await p.evaluate(()=>{
   const a=window.BeadifyApp,c=a.state.src,ctx=c.getContext('2d'),grid=a.state.result;
   const {gridW,gridH}=a.state;
   // Quantify source pixels independently so a chart round trip cannot hide
   // silent resampling or orientation errors.
   const data=ctx.getImageData(0,0,c.width,c.height).data;
   let pixels='';for(let i=0;i<data.length;i+=16384)pixels+=String.fromCharCode(...data.subarray(i,i+16384));
   return {size:[c.width,c.height],columns:a.state.beadSize,budget:a._boardBudget,min:+a.el.beadSize.min,
     data:window.btoa(pixels),stale:a.photoResultIsOld(),
     chart:grid?{dim:[gridW,gridH],data:[...grid],filled:grid.filter(q=>q>=0).length}:null};
 });
 const raw=Buffer.from(img.data,'base64');delete img.data;
 return {...img,rgba:hash(raw),raw};
}
function compareRotated(p,q){
 const [w,h]=p.size;assert.deepEqual(q.size,[h,w]);assert.equal(p.raw.length,q.raw.length);
 let discrep=0,alpha=0,max=0;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const a=(y*w+x)*4,b=(x*h+(h-1-y))*4;
   if(p.raw[a+3]!==q.raw[b+3])alpha++;
   for(let k=0;k<4;k++)if(p.raw[a+k]!==q.raw[b+k]){
     discrep++;max=Math.max(max,Math.abs(p.raw[a+k]-q.raw[b+k]));
   }
 }
 return {discrep,alpha,max};
}
async function pdf(p){
 const d=p.waitForEvent('download',{timeout:25000});d.catch(()=>{});
 await id(p,'boardsPdfBtn').click();const f=await d,data=await fs.readFile(await f.path());
 assert.equal(data.subarray(0,4).toString(),'%PDF');
 return {name:f.suggestedFilename(),sha:hash(data),size:data.length};
}
async function crop(p,direction,commit){
 await id(p,'sourceCompareBtn').click();await id(p,'sourceCompareCrop').click();
 await id(p,direction).click();
 const estimate=await id(p,'cropPlan').innerText();
 await id(p,commit?'cropApply':'cropClose').click();
 await id(p,'cropOverlay').waitFor({state:'hidden'});
 if(!commit){await id(p,'sourceCompareOverlay').waitFor();await p.keyboard.press('Escape');}
 return estimate;
}
async function main(){
 assert.equal(new URL(url).hostname,'127.0.0.1');
 assert.ok(e.BEADIFY_SLENDER_LEAF,'a pinned leaf source is required');
 const f=await fs.readFile(e.BEADIFY_SLENDER_LEAF);
 assert.equal(hash(f),require('../tools/matte-motif-photos.json').find(x=>x.id==='leaf').sha256);
 const b=await pw[B].launch(B==='chromium'?{executablePath:e.CHROMIUM_EXECUTABLE}:{});
 try{
   const W=+(e.BEADIFY_WIDTH||320),c=await b.newContext({viewport:{width:W,height:W===320?568:900},isMobile:W===320&&B!=='firefox',
     hasTouch:W===320,reducedMotion:'reduce',acceptDownloads:true,serviceWorkers:'block'});
   const p=await c.newPage(),err=[];p.on('pageerror',x=>err.push(x.message));
   await p.goto(url,{waitUntil:'domcontentloaded'});await p.waitForFunction(()=>!!window.BeadifyApp);
   await id(p,'fileInput').setInputFiles({name:'rotating-leaf.png',mimeType:'image/png',buffer:f});
   await id(p,'sourceReady').waitFor();
   await p.locator('#boardPlanChoices button[data-budget="1"]').click();
   await id(p,W===320?'mbGenerate':'esGenerate').click();await id(p,'resultActions').waitFor();
   const initial=await read(p),firstPdf=await pdf(p);
   assert.deepEqual(initial.chart.dim,[11,28]);assert.equal(initial.budget,1);
   const cancelledEstimate=await crop(p,'cropRotR',false);
   const cancel=await read(p);assert.equal(cancel.rgba,initial.rgba);assert.deepEqual(cancel.chart,initial.chart);assert.deepEqual(await pdf(p),firstPdf);
   const estimate=await crop(p,'cropRotR',true),rotated=await read(p);
   assert.equal(rotated.budget,1);assert.equal(rotated.columns,29);assert.equal(rotated.min,12);assert.ok(rotated.stale);
   const reid=W===320?'mbGenerate':'generateBtn';
   await id(p,reid).click();await p.waitForFunction(()=>window.BeadifyApp.state.gridW===29&&!window.BeadifyApp.photoResultIsOld());
   const horizontal=await read(p);assert.deepEqual(horizontal.chart.dim,[29,11]);
   const rotatedPdf=await pdf(p);assert.equal(rotatedPdf.name,'beadify-boards-29x11.pdf');
   await id(p,'assemblyBtn').click();assert.match(await id(p,'asmBoardLabel').textContent(),/板 1\/1/);
   await p.keyboard.press('Escape');await id(p,'assemblyOverlay').waitFor({state:'hidden'});
   const returnEstimate=await crop(p,'cropRotL',true);
   const upright=await read(p);assert.equal(upright.columns,11);assert.equal(upright.min,11);assert.equal(upright.budget,1);
   await id(p,reid).click();await p.waitForFunction(()=>window.BeadifyApp.state.gridW===11&&!window.BeadifyApp.photoResultIsOld());
   const final=await read(p),lastPdf=await pdf(p);
   assert.deepEqual(final.chart.dim,initial.chart.dim);assert.deepEqual(err,[]);
   assert.deepEqual(compareRotated(initial,rotated),{discrep:0,alpha:0,max:0},'raw canvas rotation is an exact pixel reindex');
   assert.equal(final.rgba,initial.rgba);
   assert.deepEqual(final.chart,initial.chart);
   assert.deepEqual(lastPdf,firstPdf);
   console.log(JSON.stringify({engine:B,width:W,initial:[initial.size,initial.chart.dim,initial.chart.filled],
     after:[horizontal.size,horizontal.chart.dim,horizontal.chart.filled],firstPdf,rotatedPdf,lastPdf,
     exactRotatedSource:compareRotated(initial,rotated),exactUprightSource:final.rgba===initial.rgba,
     exactUprightGrid:JSON.stringify(final.chart)===JSON.stringify(initial.chart),exactUprightPaper:lastPdf.sha===firstPdf.sha,
     cancelledEstimate,estimate,returnEstimate}));
 }finally{await b.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1});
