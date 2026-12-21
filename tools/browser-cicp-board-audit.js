/* global window */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),{createHash}=require('node:crypto');
const pw=require('playwright');
const e=process.env,url=e.BEADIFY_URL,engine=e.BEADIFY_ENGINE||'chromium',root=e.BEADIFY_PNG_CICP_FIXTURES;
const id=(p,k)=>p.locator('#'+k),sha=a=>createHash('sha256').update(a).digest('hex');
async function actual(p,entry,bytes,mimeType){
 await p.evaluate(()=>{window.cicpPrecedingPhoto=window.BeadifyApp.state.src});
 await id(p,'fileInput').setInputFiles([]);
 await id(p,'fileInput').setInputFiles({name:'cicp-audit.png',mimeType,buffer:bytes});
 await p.waitForFunction(()=>window.BeadifyApp.state.srcName==='cicp-audit.png'&&window.BeadifyApp.state.src!==window.cicpPrecedingPhoto,{},{timeout:90000});
 await id(p,'sourceReady').waitFor();
 const wantsNotice=e.BEADIFY_PNG_EXPECT_NOTICE==='1'&&(entry.mode==='pq16'||entry.mode==='pq-poster-apng');
 if(wantsNotice)await id(p,'sourceReadyHdr').waitFor({state:'visible'});
 const hdr=await id(p,'sourceReadyHdr').isVisible();
 const source=await p.evaluate(()=>{
   const c=window.BeadifyApp.state.src,data=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
   let raw='';for(let i=0;i<data.length;i+=16384)raw+=String.fromCharCode(...data.subarray(i,i+16384));
   const points=[[5,5],[Math.floor(c.width/2),Math.floor(c.height/2)]].map(([x,y])=>[...data.subarray((y*c.width+x)*4,(y*c.width+x)*4+4)]);
   return {size:[c.width,c.height],raw:window.btoa(raw),points};
 });
 assert.deepEqual(source.size,entry.size);
 const data=Buffer.from(source.raw,'base64');
 delete source.raw;
 await p.locator('#boardPlanChoices [data-budget="1"]').click();await id(p,'mbGenerate').click();
 await id(p,'resultActions').waitFor({timeout:90000});
 const chart=await p.evaluate(()=>{
   const a=window.BeadifyApp,{gridW,gridH,result}=a.state;
   return {dims:[gridW,gridH],colors:a.getColorCounts(),indices:[...result]};
 });
 const evt=p.waitForEvent('download',{timeout:45000});evt.catch(()=>{});await id(p,'boardsPdfBtn').click();
 const d=await evt,proof=await fs.readFile(await d.path());assert.equal(proof.subarray(0,4).toString(),'%PDF');
 return {data,chart,out:{size:source.size,samples:source.points,sourceSha256:sha(data),gridSha256:sha(JSON.stringify(chart)),
  pdfSha256:sha(proof),name:d.suggestedFilename(),hdr,chart:chart.dims,pdfBytes:proof.length}};
}
async function main(){
 assert.equal(new URL(url).hostname,'127.0.0.1');assert.ok(root);
 const entries=JSON.parse(await fs.readFile(path.join(root,'manifest.json'),'utf8'));
 assert.ok(entries.length===8||entries.length===2&&entries.some(x=>x.mode==='pq-poster-apng'));
 const out=path.join(root,engine);
 await fs.mkdir(out,{recursive:true});
 const b=await pw[engine].launch(engine==='chromium'?{executablePath:e.CHROMIUM_EXECUTABLE}:{});
 try{
  const c=await b.newContext({viewport:{width:320,height:568},reducedMotion:'reduce',acceptDownloads:true,isMobile:engine!=='firefox',
    serviceWorkers:'block',hasTouch:true});
  try{
   const p=await c.newPage(),err=[],other=[];
   p.on('pageerror',x=>err.push(x.message));p.on('request',r=>{if(!r.url().startsWith(new URL(url).origin+'/')&&!r.url().startsWith('blob:'))other.push(r.url());});
   await p.goto(url,{waitUntil:'domcontentloaded',timeout:90000});await p.waitForFunction(()=>!!window.BeadifyApp);
   for(const entry of entries){
     const bytes=await fs.readFile(path.join(root,entry.file));
     assert.equal(sha(bytes),entry.sha256);
     const a=await actual(p,entry,bytes,entry.mode==='pq-poster-apng'?'image/apng':'image/png'),b=await actual(p,entry,bytes,'application/octet-stream');
     assert.deepEqual(a,b,'PNG MIME recovery must be byte-exact within one actual engine');
     if(e.BEADIFY_PNG_EXPECT_NOTICE==='1')assert.equal(a.out.hdr,entry.mode==='pq16'||entry.mode==='pq-poster-apng');
     else assert.equal(a.out.hdr,false);
     await fs.writeFile(path.join(out,entry.id+'.rgba'),a.data);
     await fs.writeFile(path.join(out,entry.id+'.indices.json'),JSON.stringify(a.chart));
     console.log(JSON.stringify({engine,id:entry.id,real:entry.real,mode:entry.mode,transportExact:true,...a.out}));
   }
   assert.deepEqual(err,[]);assert.deepEqual(other,[]);
  }finally{await c.close();}
 }finally{await b.close();}
}
main().catch(err=>{console.error(err);process.exitCode=1;});
