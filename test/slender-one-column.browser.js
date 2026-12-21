/* global window,document */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),pw=require('playwright');
const e=process.env,engine=e.BEADIFY_ENGINE||'chromium',url=e.BEADIFY_URL;
const id=(p,n)=>p.locator('#'+n);
(async()=>{
 assert.equal(new URL(url).hostname,'127.0.0.1');
 const browser=await pw[engine].launch(engine==='chromium'?{executablePath:e.CHROMIUM_EXECUTABLE}:{});
 try{
  const c=await browser.newContext({viewport:{width:320,height:568},isMobile:engine!=='firefox',hasTouch:true,acceptDownloads:true,reducedMotion:'reduce'});
  const p=await c.newPage(),errors=[];p.on('pageerror',x=>errors.push(x.message));
  await p.goto(url,{waitUntil:'domcontentloaded'});await p.waitForFunction(()=>!!window.BeadifyApp);
  const a=await p.evaluate(()=>{
   const c=document.createElement('canvas');c.width=12;c.height=353;const ctx=c.getContext('2d');
   ctx.fillStyle='#aa57be';ctx.fillRect(0,0,12,353);ctx.fillStyle='#136394';ctx.fillRect(0,114,12,80);
   return c.toDataURL().split(',')[1];
  });
  await id(p,'fileInput').setInputFiles({name:'one-column-edge.png',mimeType:'image/png',buffer:Buffer.from(a,'base64')});
  await id(p,'sourceReady').waitFor();
  await p.locator('#boardPlanChoices [data-budget="1"]').click();
  await id(p,'mbGenerate').click();await id(p,'resultActions').waitFor({timeout:90000});
  const grid=await p.evaluate(()=>{
   const x=window.BeadifyApp.state;return {w:x.gridW,h:x.gridH,size:x.result.length,fills:x.result.filter(v=>v>=0).length};
  });
  assert.deepEqual(grid,{w:1,h:29,size:29,fills:29});
  const ev=p.waitForEvent('download',{timeout:25000});ev.catch(()=>{});
  await id(p,'boardsPdfBtn').click();const pdf=await ev,bytes=await fs.readFile(await pdf.path());
  assert.equal(pdf.suggestedFilename(),'beadify-boards-1x29.pdf');assert.equal(bytes.subarray(0,4).toString(),'%PDF');
  await id(p,'assemblyBtn').click();assert.match(await id(p,'asmBoardLabel').textContent(),/板 1\/1/);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({engine,grid,pdf:pdf.suggestedFilename(),bytes:bytes.length}));
  await c.close();
 }finally{await browser.close()}
})().catch(x=>{console.error(x);process.exitCode=1});
