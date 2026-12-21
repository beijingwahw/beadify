/* global window, performance, Worker, PerformanceObserver */
'use strict';
// Loopback-only research. RSS is aggregate over this harness's own browser tree.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {createHash}=require('node:crypto'),pw=require('playwright');
const a=process.env.BEADIFY_BASE_URL,b=process.env.BEADIFY_URL;
const engine=process.env.BEADIFY_RASTER_BROWSER||'chromium',rate=engine==='chromium'?4:1;
const cases=[
 ['wide','himalayas-original.jpg','e8ce1035c7e6764f6bcdaafae60b92ab6ea668d7a44d0a74c11b015462aceb03',4096,2731,true],
 ['tall','earthrise-nasa-original.jpg','baa407f00962fa70cf5eeb35f7139a352a0f9d637ca529ed6f491aac93baa778',2731,4096,true],
 ['control','zinnia.jpg','68f0744df31a025c1d62887c579114fe40f5bafa6b8a519002ab21fdcbab98d1',2707,1800,false]
];
function atLoopback(x){return x&&new URL(x).hostname==='127.0.0.1'}
const hash=x=>createHash('sha256').update(x).digest('hex');
const med=xs=>{const s=[...xs].sort((x,y)=>x-y);return (s[Math.floor((s.length-1)/2)]+s[Math.floor(s.length/2)])/2};
async function missingIsOkay(fn,d){
 try{return await fn()}catch(e){if(e?.code==='ENOENT'||e?.code==='ESRCH')return d;throw e}
}
async function browserRss(root,session){
 const {processInfo}=await session.send('SystemInfo.getProcessInfo');
 assert.ok(processInfo.some(x=>x.type==='browser'&&x.id===root),'use only the launched browser own Linux process IDs');
 assert.ok(processInfo.some(x=>x.type==='renderer'),'a browser-only RSS count would miss large buffers');
 const unique=new Set(),members=[];
 for(const row of processInfo){
  if(unique.has(row.id))continue;
  unique.add(row.id);
  const status=await missingIsOkay(()=>fs.readFile('/proc/'+row.id+'/status','utf8'),'');
  const kb=Number(status.match(/^VmRSS:\s*(\d+) kB$/m)?.[1]||0);
  if(kb>0)members.push({bytes:kb*1024,type:row.type});
 }
 assert.ok(members.some(m=>m.type==='renderer')&&members.some(m=>m.type==='browser'),'baseline and renderer RSS are both readable');
 return {bytes:members.reduce((n,m)=>n+m.bytes,0),processes:members.length};
}
async function run(url,name,buffer){
 const type=pw[engine],args={host:'127.0.0.1'};
 if(engine==='chromium'&&process.env.CHROMIUM_EXECUTABLE)args.executablePath=process.env.CHROMIUM_EXECUTABLE;
 const launcher=await type.launchServer(args);let timer,noMore=Promise.resolve();
 try{
  const browser=await type.connect(launcher.wsEndpoint());
  const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:engine!=='firefox',hasTouch:true,acceptDownloads:true,serviceWorkers:'block'});
  const p=await ctx.newPage(),errors=[],extra=[];
  p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>{if(!r.url().startsWith(new URL(url).origin+'/')&&!r.url().startsWith('blob:'))extra.push(r.url())});
  if(engine==='chromium'){
   const cdp=await ctx.newCDPSession(p);await cdp.send('Emulation.setCPUThrottlingRate',{rate});
  }
  await p.addInitScript(()=>{
   window.__bigRaster={route:[],tasks:[]};
   const send=Worker.prototype.postMessage;Worker.prototype.postMessage=function(m,...ports){
    if(m?.cutout!==undefined&&(m.bitmap||m.data))window.__bigRaster.route.push(m.bitmap?'bitmap':'raw');
    return send.call(this,m,...ports);
   };
   try{new PerformanceObserver(list=>{
    for(const entry of list.getEntries())window.__bigRaster.tasks.push([entry.startTime,entry.duration]);
   }).observe({type:'longtask',buffered:true})}catch(e){}
  });
  await p.goto(url,{waitUntil:'domcontentloaded'});
  await p.locator('#fileInput').setInputFiles({name:name+'-public-source.jpg',mimeType:'image/jpeg',buffer});
  await p.locator('#sourceReady').waitFor();await p.locator('#boardPlanChoices [data-budget="1"]').click();
  const root=launcher.process().pid,memSession=engine==='chromium'?await browser.newBrowserCDPSession():null;
  const base=memSession?await browserRss(root,memSession):null,samples=[];
  let sampleRunning=false,fail;
  if(memSession){
   samples.push([Date.now(),base]);
   timer=setInterval(()=>{
    if(sampleRunning)return;
    sampleRunning=true;
    noMore=browserRss(root,memSession).then(n=>samples.push([Date.now(),n]),error=>{fail=error}).finally(()=>{sampleRunning=false});
   },37);
  }
  await p.locator('#mbGenerate').click();await p.locator('#resultActions').waitFor({timeout:50000});
  clearInterval(timer);await noMore;if(fail)throw fail;
  const v=await p.evaluate(()=>{
   const app=window.BeadifyApp,m=performance.getEntriesByName('beadify:downsample').at(-1),total=performance.getEntriesByName('beadify:total').at(-1);
   const tasks=window.__bigRaster.tasks.filter(([start])=>start>=m.startTime&&start<m.startTime+m.duration).map(([,d])=>d);
   return {w:app.state.gridW,h:app.state.gridH,sourceW:app.state.src.width,sourceH:app.state.src.height,grid:[...app.state.result],
    sample:[...app._srcGrid],route:window.__bigRaster.route,clock:performance.timeOrigin+m.startTime,
    prep:m.duration,total:total.duration,maxLong:Math.max(0,...tasks),longTasks:tasks};
  });
  const interval=samples.filter(([t])=>t>=v.clock&&t<=v.clock+v.prep);
  if(memSession)assert.ok(interval.length>=3,'enough own-browser RSS data during preparation');
  const peak=base?Math.max(base.bytes,...interval.map(([,x])=>x.bytes)):null;
  const[d]=await Promise.all([p.waitForEvent('download'),p.locator('#boardsPdfBtn').click()]);
  const downloads=await fs.mkdtemp(path.join(os.tmpdir(),'beadify-raster-paper-'));
  let pdf;
  try{const dest=path.join(downloads,'proof.pdf');await d.saveAs(dest);pdf=await fs.readFile(dest)}
  finally{await fs.rm(downloads,{recursive:true,force:true})}
  assert.match(pdf.subarray(0,12).toString(),/^%PDF-/);
  assert.deepEqual(errors,[]);assert.deepEqual(extra,[]);
  await ctx.close();await browser.close();
  return {...v,pdf:hash(pdf),rssBase:base?.bytes??null,rssPeak:peak,rssDelta:base?peak-base.bytes:null,rssSamples:interval.length,
   rssMembers:base?Math.min(base.processes,...interval.map(([,x])=>x.processes)):null};
 }finally{clearInterval(timer);await noMore;await launcher.close()}
}
(async()=>{
 assert.ok(atLoopback(a)&&atLoopback(b),'two loopback test revisions only');assert.equal(process.platform,'linux');
 const dir=process.env.BEADIFY_LARGE_PUBLIC_PHOTOS;assert.ok(dir);
 for(const [name,filename,sha,w,h,large] of cases){
  if(process.env.BEADIFY_RASTER_CASE&&process.env.BEADIFY_RASTER_CASE!==name)continue;
  const buf=await fs.readFile(path.join(dir,filename));assert.equal(hash(buf),sha,'fixture hash agrees with primary source');
  const n=large?(engine==='chromium'?4:2):1,metrics=[[],[]];let expected;
  for(let i=0;i<n;i++)for(let j=0;j<2;j++){
   const side=(i+j)%2,v=await run(side?b:a,name,buf);
   assert.deepEqual([v.sourceW,v.sourceH],[w,h]);assert.deepEqual(v.route,[side&&large?'bitmap':'raw']);
   const exact={w:v.w,h:v.h,grid:v.grid,sample:v.sample,pdf:v.pdf};
   if(expected)assert.deepEqual(exact,expected,'actual palette indices, exact sample data, and PDF stay the same');else expected=exact;
   const meta={};for(const k of ['prep','total','maxLong','longTasks','rssBase','rssPeak','rssDelta','rssSamples','rssMembers','sourceW','sourceH','route','pdf'])meta[k]=v[k];
   metrics[side].push(meta);console.log(JSON.stringify({engine,name,round:i,side:side?'bitmap candidate':'raw baseline',...meta}));
  }
  const keys=engine==='chromium'?['prep','total','maxLong','rssDelta']:['prep','total'],summary=metrics.map(items=>Object.fromEntries(keys.map(k=>[k,med(items.map(r=>r[k]))])));
  const [raw,bitmap]=summary,diff=raw.maxLong-bitmap.maxLong,miB=engine==='chromium'?(bitmap.rssDelta-raw.rssDelta)/1048576:null;
  const gate=!large||(engine==='chromium'?raw.maxLong>0&&(diff>=40||diff/raw.maxLong>=.3)&&bitmap.prep<=1.10*raw.prep&&miB<=48:bitmap.prep<=1.2*raw.prep);
  console.log(JSON.stringify({engine,name,rate,pairs:n,raw,bitmap,rssDeltaDifferenceMiB:miB,gate}));
 }
})().catch(e=>{console.error(e);process.exitCode=1});
