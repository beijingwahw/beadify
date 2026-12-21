/* global window,document,Worker,PerformanceObserver */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {createHash}=require('node:crypto'),pw=require('playwright');
const {env:e}=process,url=e.BEADIFY_URL,baseline=e.BEADIFY_BASE_URL,engine=e.BEADIFY_ADVISOR_ENGINE||'chromium';
assert.ok(url&&baseline&&[url,baseline].every(v=>new URL(v).hostname==='127.0.0.1'),'only isolated loopback releases');
const fixtures=[
 ['wide','himalayas-original.jpg','e8ce1035c7e6764f6bcdaafae60b92ab6ea668d7a44d0a74c11b015462aceb03'],
 ['tall','earthrise-nasa-original.jpg','baa407f00962fa70cf5eeb35f7139a352a0f9d637ca529ed6f491aac93baa778'],
 ['macro','zinnia.jpg','68f0744df31a025c1d62887c579114fe40f5bafa6b8a519002ab21fdcbab98d1'],
 ['portrait-extra','apollo11.jpg','5faf379bb46f48ef253ce0d8f2db0a4a716d833932b8c8d2362a4ab9631edcd3'],
 ['small','sample-earth.jpg','5ecbad1ca2345d352573bc216baed958dfc64c2e1ae612d2a789f2a0b5713087']
];
const sha=b=>createHash('sha256').update(b).digest('hex');
const median=xs=>{const s=xs.slice().sort((a,b)=>a-b);return (s[(s.length-1)>>1]+s[s.length>>1])/2};
async function once(browser,site,image,mode){
 const c=await browser.newContext({viewport:{width:390,height:844},isMobile:engine!=='firefox',hasTouch:true,
  acceptDownloads:true,reducedMotion:'reduce',serviceWorkers:e.BEADIFY_ADVISOR_OFFLINE==='1'?'allow':'block'});
 try{
  const p=await c.newPage(),errors=[],extra=[];p.on('pageerror',x=>errors.push(x.message));
  p.on('request',x=>{if(!x.url().startsWith(new URL(site).origin+'/')&&!x.url().startsWith('blob:'))extra.push(x.url())});
  if(engine==='chromium'){const cdp=await c.newCDPSession(p);await cdp.send('Emulation.setCPUThrottlingRate',{rate:4})}
  const deep=e.BEADIFY_ADVISOR_DEEP==='1',offline=e.BEADIFY_ADVISOR_OFFLINE==='1';
  await c.addInitScript(deep=>{
   const marks=window.advisorProof={begin:0,longTasks:[],scans:0,bands:0,raw:0,advisorRaw:0,posted:0,inputs:[]};
   window.addEventListener('click',evt=>{if(evt.target.closest('#scanBtn'))marks.begin=window.performance.now()},true);
   const post=Worker.prototype.postMessage;
   Worker.prototype.postMessage=function(m,...rest){
    if(m?.type==='scan'){
     marks.scans++;marks.posted=window.performance.now();
     if(deep)marks.inputs=m.jobs.filter((_,i)=>i%3===0).map(job=>[job.gridW,job.gridH,new Uint8Array(job.src.data)]);
    }else if(m?.targets&&m.data)marks.advisorRaw++;
    else if(m?.band)marks.bands++;else if(m?.cutout!==undefined&&m.data)marks.raw++;
    return post.call(this,m,...rest);
   };
   try{new PerformanceObserver(es=>marks.longTasks.push(...es.getEntries().map(x=>[x.startTime,x.duration])))
    .observe({type:'longtask',buffered:true})}catch(e){}
  },deep);
  await p.goto(site,{waitUntil:'domcontentloaded'});
  const key=id=>p.locator('#'+id),trace=s=>{if(e.BEADIFY_ADVISOR_TRACE==='1')process.stderr.write(s+'\n')};
  await key('esUpload').waitFor();
  trace('workbench ready');
  if(offline){await p.waitForFunction(()=>window.navigator.serviceWorker.controller,{}, {timeout:30000});await c.setOffline(true)}
  await key('fileInput').setInputFiles({name:'advisory-original.jpg',mimeType:'image/jpeg',buffer:image});await key('sourceReady').waitFor();
  trace('photo ready');
  await p.locator('#boardPlanChoices [data-budget="1"]').click();
  const generate=async()=>{await key('mbGenerate').click();await key('resultActions').waitFor({timeout:90000})};
  if(mode==='warm')await generate();
  const prepared=await p.evaluate(()=>!!window.BeadifyApp._srcCache);assert.equal(prepared,mode==='warm');
  const initial=await p.evaluate(()=>({raw:window.advisorProof.raw,bands:window.advisorProof.bands}));
  if(await key('beginnerToggle').getAttribute('aria-expanded')==='false')await key('beginnerToggle').click();
  await key('mbControls').click();
  trace('scan interaction ready');await key('scanBtn').click();
  await key('scanOverlay').waitFor({timeout:10000});
  if(e.BEADIFY_ADVISOR_PREP_STOP==='1'){
   // Measure just the actual source preparation of the selected photo. The
   // dispatch still goes to the real solver, then the operator cancels it.
   // This diagnostic does not score color, a recommendation, or a PDF.
   try{await p.waitForFunction(()=>window.advisorProof.posted>0,{}, {timeout:45000})}
   catch(error){
    const state=await p.evaluate(()=>({dialog:!document.getElementById('scanOverlay').hidden,
      status:document.getElementById('scanProgress').textContent,click:window.advisorProof.begin,body:document.activeElement.id}));
    throw new Error('No advisor grid transport after actual click: '+JSON.stringify(state),{cause:error});
   }
   const info=await p.evaluate(()=>new Promise(resolve=>window.setTimeout(()=>{
    const a=window.BeadifyApp,m=window.advisorProof,tasks=m.longTasks.filter(([v])=>v>=m.begin&&v<m.posted).map(([,d])=>d);
    resolve({same:{shape:[a.state.src.width,a.state.src.height],warm:!!a.state.result},
     scans:m.scans,prepRaw:m.raw,prepBands:m.bands,advisorRaw:m.advisorRaw,prepareTime:m.posted-m.begin,
     timing:m.posted-m.begin,tasks,longest:Math.max(0,...tasks)});
   },0)));
   await p.keyboard.press('Escape');await key('scanOverlay').waitFor({state:'hidden'});
   await p.waitForFunction(()=>document.activeElement.id==='scanBtn');
   assert.equal(info.scans,1);assert.deepEqual(errors,[]);assert.deepEqual(extra,[]);
   return info;
  }
  try{await key('scanRec').waitFor({timeout:+(e.BEADIFY_ADVISOR_TIMEOUT_MS||200000)})}
  catch(error){
   const diagnostic=await p.evaluate(()=>{const a=window.BeadifyApp;
    return {text:document.getElementById('scanProgress')?.textContent,overlay:document.getElementById('scanOverlay')?.hidden,
     raw:window.advisorProof.advisorRaw,solverPosts:window.advisorProof.scans,w:a.state.src?.width,h:a.state.src?.height};
   });
   throw new Error('Advisor failed to surface a recommendation: '+JSON.stringify(diagnostic),{cause:error});
  }
  // Give the actual PerformanceObserver a delivery turn after the final
  // task. Capture the application state and absolute time before doing it.
  trace('recommendation rendered');
  const state=await p.evaluate(()=>{
   const a=window.BeadifyApp;return {t:window.performance.now(),rows:a._scanResults,rec:a._scanRec,
    w:a.state.src.width,h:a.state.src.height,prepared:!!a._srcCache,hadChart:!!a.state.result};
  });
  assert.equal(state.hadChart,mode==='warm');assert.ok(state.rows.length>3);
  const measured=await p.evaluate(({t,initial})=>new Promise(r=>window.setTimeout(()=>{
   const x=window.advisorProof,tasks=x.longTasks.filter(([v])=>v>=x.begin&&v<t).map(([,d])=>d);
   r({prepRaw:x.raw-initial.raw,prepBands:x.bands-initial.bands,advisorRaw:x.advisorRaw,scans:x.scans,
    prepareTime:x.posted-x.begin,timing:t-x.begin,tasks,longest:Math.max(0,...tasks)});
  },0)),{t:state.t,initial});
  assert.equal(measured.scans,1);assert.ok(measured.timing>0&&measured.prepareTime>0);
  const detail=await p.evaluate(async()=>Promise.all(window.advisorProof.inputs.map(async ([w,h,data])=>{
   const v=await window.crypto.subtle.digest('SHA-256',data);
   return [w,h,[...new Uint8Array(v)].map(x=>x.toString(16).padStart(2,'0')).join('')];
  })));
  if(deep)assert.ok(detail.length>=3);
  await p.keyboard.press('Escape');await key('scanOverlay').waitFor({state:'hidden'});
  await p.waitForFunction(()=>document.activeElement.id==='scanBtn');await p.keyboard.press('Escape');
  if(mode==='cold')await generate();
  const original=await p.evaluate(()=>{const a=window.BeadifyApp;return {grid:[...a.state.result],ref:[...a._srcGrid]}});
  const [f]=await Promise.all([p.waitForEvent('download'),key('boardsPdfBtn').click()]);
  const pdf=await fs.readFile(await f.path());assert.match(pdf.subarray(0,8).toString(),/^%PDF-/);
  assert.deepEqual(errors,[]);assert.deepEqual(extra,[]);
  return {same:{detail,rows:state.rows,rec:state.rec,dimensions:[state.w,state.h],chart:sha(Buffer.from(original.grid.map(x=>x+1))),sample:sha(Buffer.from(original.ref)),pdf:sha(pdf)},...measured};
 }finally{await c.close()}
}
async function main(){
 const b=await pw[engine].launch(engine==='chromium'?{executablePath:e.CHROMIUM_EXECUTABLE||undefined}:{});
 try{
  const pairs=+(e.BEADIFY_ADVISOR_PAIRS||3),mode=e.BEADIFY_ADVISOR_MODE||'cold';
  for(const [id,file,checksum] of fixtures){
   if(e.BEADIFY_ADVISOR_CASE&&e.BEADIFY_ADVISOR_CASE!==id)continue;
   const tag=e.BEADIFY_ADVISOR_EXPECT_WORKER;
   const requestedFile=id==='small'?path.join(__dirname,'..','public','assets',file):path.join(e.BEADIFY_FROZEN_PHOTOS,file);
   const image=await fs.readFile(requestedFile);assert.equal(sha(image),checksum);
   const values=[[],[]];let frozen;
   for(let i=0;i<pairs;i++)for(let j=0;j<2;j++){
    const arm=(i+j)%2,{same,...metrics}=await once(b,arm?url:baseline,image,mode);
    if(frozen)assert.deepEqual(same,frozen);else frozen=same;
    if(tag!==undefined)assert.equal(metrics.advisorRaw,(arm===1&&mode==='cold'&&id!=='small')?Number(tag):0,'exact intended advisor worker scope');
    values[arm].push(metrics);console.log(JSON.stringify({id,mode,engine,arm,i,proof:sha(JSON.stringify(same)),...metrics}));
   }
   const [prior,after]=values.map(rows=>({longest:median(rows.map(x=>x.longest)),timing:median(rows.map(x=>x.timing))}));
   const gate=engine==='chromium'?prior.longest>0&&(prior.longest-after.longest>=40||after.longest<=prior.longest*.7)&&after.timing<=prior.timing*1.10:after.timing<=prior.timing*1.20;
   console.log(JSON.stringify({id,mode,engine,pairs,prior,after,gate}));
  }
 }finally{await b.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
