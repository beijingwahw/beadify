/* global window, document */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),{createHash}=require('node:crypto'),pw=require('playwright');
// Actual bytes from selected, pinned files only; no live downloads by this test.
const e=process.env,url=e.BEADIFY_URL,engine=e.BEADIFY_ENGINE||'chromium',root=e.BEADIFY_HDR_FIXTURES;
const reference=e.BEADIFY_HDR_REFERENCE==='1';
const digest=a=>createHash('sha256').update(a).digest('hex');
const id=(p,n)=>p.locator('#'+n);
async function photo(p,bytes,mimeType,warn){
 await p.evaluate(()=>{window.previousWptSource=window.BeadifyApp.state.src});
 await id(p,'fileInput').setInputFiles([]);
 await id(p,'fileInput').setInputFiles({name:'gain-map-audit.jpg',mimeType,buffer:bytes});
 await p.waitForFunction(()=>window.BeadifyApp.state.src!==window.previousWptSource&&window.BeadifyApp.state.srcName==='gain-map-audit.jpg');
 await id(p,'sourceReady').waitFor();
 if(warn){
   await id(p,'sourceReadyHdr').waitFor({state:'visible'});
   assert.match(await id(p,'sourceReadyHdr').textContent(),/不同浏览器的颜色可能不同.*sRGB JPEG 或 PNG/);
 }else assert.equal(await id(p,'sourceReadyHdr').isVisible(),false);
 const src=await p.evaluate(()=>{
   const c=window.BeadifyApp.state.src,data=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
   const samples=[8,24,40,56].map(y=>Array.from(data.subarray(4*(y*c.width+8),4*(y*c.width+8)+3)));
   return {size:[c.width,c.height],rgba:Array.from(data),samples};
 });
 const {rgba,...source}=src;
 await p.locator('#boardPlanChoices [data-budget="1"]').click();await id(p,'mbGenerate').click();
 await id(p,'resultActions').waitFor({timeout:90000});
 const chart=await p.evaluate(()=>{const a=window.BeadifyApp,{gridW,gridH,result}=a.state;return {grid:[gridW,gridH],indices:[...result],count:a.getColorCounts()}});
 const exportNow=p.waitForEvent('download',{timeout:25000});exportNow.catch(()=>{});await id(p,'boardsPdfBtn').click();
 const d=await exportNow,proof=await fs.readFile(await d.path());assert.equal(proof.subarray(0,4).toString(),'%PDF');
 // After generation the preparation shelf itself is not displayed; verify
 // the source-local receipt state without accidentally requiring it on top of the art.
 assert.equal(await p.evaluate(()=>{
   const note=document.getElementById('sourceReadyHdr');return !!note&&!note.hidden;
 }),warn);
 return {...source,notice:warn,source:digest(Buffer.from(rgba)),chart:digest(JSON.stringify(chart)),grid:chart.grid,pdf:digest(proof),pageName:d.suggestedFilename()};
}
async function run(){
 assert.equal(new URL(url).hostname,'127.0.0.1');
 assert.ok(root,'BEADIFY_HDR_FIXTURES is required; see docs/hdr-board-import.md');
 const entries=JSON.parse(await fs.readFile(path.join(__dirname,'../docs/benchmarks/hdr-jpeg-inputs.json'),'utf8'));
 const b=await pw[engine].launch(engine==='chromium'?{executablePath:e.CHROMIUM_EXECUTABLE}:{});
 try{
  const c=await b.newContext({viewport:{width:320,height:568},acceptDownloads:true,reducedMotion:'reduce',serviceWorkers:'block',
    hasTouch:true,isMobile:engine!=='firefox'});
  try{
   const p=await c.newPage(),errors=[],other=[];
   p.on('pageerror',x=>errors.push(x.message));p.on('request',r=>{if(!r.url().startsWith(new URL(url).origin+'/')&&!r.url().startsWith('blob:'))other.push(r.url());});
   await p.goto(url,{waitUntil:'domcontentloaded'});await p.waitForFunction(()=>!!window.BeadifyApp);
   for(const entry of entries){
    const raw=await fs.readFile(path.join(root,'primary-wpt',entry.content)),base=await fs.readFile(path.join(root,'derived',entry.primaryFile));
    assert.equal(digest(raw),entry.rawSha);assert.equal(digest(base),entry.primarySha);
    const staged=await photo(p,base,'image/jpeg',!reference&&!entry.sdr);assert.deepEqual(staged.size,entry.size);
    for(const mime of ['image/jpeg','application/octet-stream']){
      const out=await photo(p,raw,mime,!reference&&!entry.sdr);
      assert.deepEqual(out.size,entry.size);assert.deepEqual(staged.grid,out.grid);
      const sdrMatchesReference=out.source===staged.source,sameChart=out.chart===staged.chart,samePdf=out.pdf===staged.pdf;
      if(entry.sdr)assert.ok(sdrMatchesReference&&sameChart&&samePdf,'HDR gain metadata must not replace the authored SDR base in this tested path');
      console.log(JSON.stringify({engine,media:entry.content,real:entry.real||false,mime,sdrPrimary:entry.sdr,sdrMatchesReference,sameChart,samePdf,staged,out}));
    }
   }
   assert.deepEqual(errors,[]);assert.deepEqual(other,[]);
  }finally{await c.close();}
 }finally{await b.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
