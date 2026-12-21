/* global window,document */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {createHash}=require('node:crypto'),pw=require('playwright'),e=process.env;
const url=e.BEADIFY_URL,engine=e.BEADIFY_ENGINE||'chromium',before=e.BEADIFY_TINY_REFERENCE==='1';
const dpr=+(e.BEADIFY_TINY_DPR||4),out=e.BEADIFY_TINY_SHOTS;
const el=(p,id)=>p.locator('#'+id),sha=b=>createHash('sha256').update(b).digest('hex');
async function measure(p){
 return p.evaluate(()=>{
  const a=window.BeadifyApp,m=document.getElementById('canvasArea'),r=m.getBoundingClientRect();
  const rect=id=>document.getElementById(id).getBoundingClientRect();
  const visible=id=>{
    const n=document.getElementById(id),d=rect(id);
    return d.height>=44&&d.top>=r.top&&d.bottom<=r.bottom+1&&d.left>=0&&d.right<=window.innerWidth&&
      n.contains(document.elementFromPoint(d.left+d.width*.6,(d.top+d.bottom)/2));
  };
  const chart=rect('canvasWrap'),canvas=document.getElementById('beadCanvas'),p=Math.max(0,Math.min(r.bottom,chart.bottom)-Math.max(r.top,chart.top));
  return {width:window.innerWidth,height:window.innerHeight,dpr:window.devicePixelRatio,horizontal:document.documentElement.scrollWidth-window.innerWidth,
    panel:[r.top,r.bottom],scroll:[m.scrollTop,m.clientHeight,m.scrollHeight],chart:[chart.width,chart.height,p,canvas.width,canvas.height],
    upload:visible('esUpload'),sample:visible('esSample'),actions:['assemblyBtn','sourceCompareBtn','boardsPdfBtn','paperOptionsBtn','exportPngBtn'].map(visible),
    focus:document.activeElement.id,zoom:a.renderer.zoom,indices:a.state.result?[...a.state.result]:null};
 });
}
async function paper(p,button){
 const awaiting=p.waitForEvent('download',{timeout:30000});awaiting.catch(()=>{});
 await el(p,button).click();const d=await awaiting,bytes=await fs.readFile(await d.path());
 assert.equal(bytes.subarray(0,4).toString(),'%PDF');return {name:d.suggestedFilename(),sha:sha(bytes)};
}
async function capture(p,name){if(out){await fs.mkdir(out,{recursive:true});await p.screenshot({path:path.join(out,engine+'-'+name+'.png')});}}
async function run(){
 assert.equal(new URL(url).hostname,'127.0.0.1');
 const b=await pw[engine].launch(engine==='chromium'?{executablePath:e.CHROMIUM_EXECUTABLE}:{});
 try{
  const c=await b.newContext({viewport:{width:320,height:225},deviceScaleFactor:dpr,acceptDownloads:true,hasTouch:engine==='chromium',
    serviceWorkers:'block',reducedMotion:'reduce'});
  try{
   const p=await c.newPage(),errors=[],other=[];
   p.on('pageerror',err=>errors.push(err.message));p.on('request',r=>{if(!r.url().startsWith(new URL(url).origin+'/')&&!r.url().startsWith('blob:'))other.push(r.url());});
   await p.goto(url,{waitUntil:'domcontentloaded'});await p.waitForFunction(()=>!!window.BeadifyApp&&!document.getElementById('esSample').disabled);
   await p.evaluate(()=>document.fonts.ready);
   const start=await measure(p);assert.deepEqual([start.width,start.height,start.dpr,start.horizontal],[320,225,dpr,0]);
   assert.deepEqual([start.upload,start.sample],[!before,!before]);
   await capture(p,'entry');
   // Test the ordinary control with a visible focus ring, not only the app's API.
   await el(p,'esSample').focus();await p.keyboard.press('Enter');await el(p,'resultActions').waitFor({timeout:90000});
   if(!before)await p.waitForFunction(()=>{
     const canvas=document.getElementById('beadCanvas'),a=document.getElementById('canvasArea');
     return a.scrollTop>0&&canvas.height===Math.round(122*window.devicePixelRatio);
   });
   const finish=await measure(p);assert.equal(finish.focus,'canvasWrap');
   assert.equal(finish.indices.length,2304);
   if(before)assert.ok(finish.chart[2]<15,'prior chart is physically clipped at 320×225');
   else{
     assert.ok(finish.chart[2]>=90,'the new chart actually takes the short view');
     assert.equal(finish.chart[1],122);
     assert.equal(finish.chart[4],122*dpr);
   }
   await p.locator('#toast.show').waitFor({state:'hidden',timeout:10000});
   await capture(p,'chart');
   let actions,focusBack,mouseBack,touchBack;
   if(!before){
     await p.mouse.move(160,(finish.panel[0]+finish.panel[1])/2);
     for(let i=0;i<4;i++){
       const prev=(await measure(p)).scroll[0];if(prev<1)break;
       await p.mouse.wheel(0,-260);
       await p.waitForFunction(prev=>document.getElementById('canvasArea').scrollTop<prev,prev,{timeout:5000});
     }
     assert.ok((await measure(p)).scroll[0]<1,'repeated native wheel notches can return to the physical toolbar');
     actions=await measure(p);assert.deepEqual(actions.actions,[true,true,true,true,true]);
     assert.equal(actions.zoom,finish.zoom,'ordinary wheel is native scrolling here, not a hidden chart zoom');mouseBack=true;
     await capture(p,'actions');
     await el(p,'exportPngBtn').focus();await p.keyboard.press('Tab');
     await p.waitForFunction(()=>document.activeElement.id==='canvasWrap'&&document.getElementById('canvasArea').scrollTop>30);
     await p.keyboard.press('Shift+Tab');
     await p.waitForFunction(()=>document.activeElement.id==='exportPngBtn');
     let now=await measure(p);
     assert.ok(now.actions[4],'Shift+Tab reveals the real previous output control');focusBack=true;
     if(engine==='chromium'){
       await el(p,'canvasWrap').focus();
       await p.waitForFunction(()=>document.getElementById('canvasArea').scrollTop>30);
       const s=await c.newCDPSession(p);
       const send=(type,touchPoints)=>s.send('Input.dispatchTouchEvent',{type,touchPoints});
       await send('touchStart',[{x:160,y:65}]);
       for(const y of [77,91,107,123,141])await send('touchMove',[{x:160,y}]);
       await send('touchEnd',[]);
       await p.waitForFunction(()=>document.getElementById('canvasArea').scrollTop<95);
       assert.ok((await measure(p)).scroll[0]<finish.scroll[0]);touchBack=true;
     }
   }
   const regular=await paper(p,'boardsPdfBtn');
   await el(p,'paperOptionsBtn').click();await el(p,'paperMono').check();await el(p,'paperScale').check();
   const calibrated=await paper(p,'paperDownload');
   assert.match(calibrated.name,/-mono-5mm\.pdf$/);
   assert.deepEqual(errors,[]);assert.deepEqual(other,[]);
   console.log(JSON.stringify({engine,before,dpr,entry:[start.upload,start.sample],visibleChart:finish.chart[2],bitmap:finish.chart.slice(3),
     layoutOverflow:finish.horizontal,allActions:actions?.actions,mouseBack,focusBack,touchBack,chart:sha(JSON.stringify(finish.indices)),regular,calibrated}));
  } finally{await c.close()}
 } finally{await b.close()}
}
run().catch(err=>{console.error(err);process.exitCode=1});
