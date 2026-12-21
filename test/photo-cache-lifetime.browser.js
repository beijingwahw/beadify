'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),pw=require('playwright');
const {createHash}=require('node:crypto');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/',source=process.env.BEADIFY_BIG_PHOTO;
const browserName=process.env.BEADIFY_LIFETIME_BROWSER||'chromium';
const before=process.env.BEADIFY_PHOTO_CACHE_BASELINE==='1';
const digest=v=>createHash('sha256').update(v).digest('hex');
async function output(p,selector){
 const [d]=await Promise.all([p.waitForEvent('download'),p.locator(selector).click()]);
 return fs.readFile(await d.path());
}
async function release(p,reason){
 const cache=await p.evaluate(()=>{
  const a=window.BeadifyApp,c=a._srcCache;
  return c?{width:c.c.width,height:c.c.height,bytes:c.data.length,shared:c.c===a.state.src}:null;
 });
 if(before)assert.deepEqual(cache,{width:3918,height:4096,bytes:16048128,shared:false},reason+' previously kept both old canvas and old capped data');
 else assert.equal(cache,null,reason+' must stop retaining the unrelated original');
 return cache;
}
async function cycle(b,w,kind,original){
 const c=await b.newContext({viewport:{width:w,height:w===320?568:900},isMobile:w===320&&browserName!=='firefox',hasTouch:w===320,
  serviceWorkers:'block',acceptDownloads:true});
 try{
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));await p.goto(url,{waitUntil:'domcontentloaded'});
  const f=p.locator('#fileInput');
  await f.setInputFiles({name:'Apollo-original.jpg',mimeType:'image/jpeg',buffer:original});
  await p.waitForFunction(()=>window.BeadifyApp.state.srcName==='Apollo-original.jpg');
  await p.locator('#boardPlanChoices [data-budget="1"]').click();await p.locator(w===320?'#mbGenerate':'#esGenerate').click();
  await p.locator('#resultActions').waitFor({timeout:60000});
  const first=await p.evaluate(()=>{
   const a=window.BeadifyApp,c=a._srcCache;return {grid:[...a.state.result],w:c.w,h:c.h,hasSource:c.c===a.state.src,data:c.data.length};
  });
  assert.deepEqual([first.w,first.h,first.hasSource,first.data],[1959,2048,true,16048128]);
  const orig=await output(p,'#boardsPdfBtn');
  if(kind==='replace'){
   await f.setInputFiles({name:'unreadable.jpg',mimeType:'image/jpeg',buffer:Buffer.from('not a photo')});
   await p.waitForFunction(()=>document.querySelector('#toast').textContent.includes('图片加载失败'));
   assert.ok(await p.evaluate(()=>window.BeadifyApp._srcCache.c===window.BeadifyApp.state.src));
   assert.deepEqual(await output(p,'#boardsPdfBtn'),orig,'invalid decode preserves current chart and source');
   await f.setInputFiles(path.join(__dirname,'..','public','assets','sample-earth.jpg'));
   await p.waitForFunction(()=>window.BeadifyApp.state.srcName==='sample-earth.jpg');
   const old=await release(p,'valid replacement');
   assert.equal(await p.locator('#resultActions').isVisible(),false);
   console.log(browserName,w,kind,old||'old canvas and 16,048,128-byte capped raster no longer referenced');
  }else{
   if(w===320)await p.locator('#mbControls').click();
   await p.locator('#saveLocalBtn').click();
   await p.waitForFunction(()=>document.querySelector('#toast').textContent.includes('已保存到本地画廊'));
   await p.locator('#galleryBtn').click();await p.locator('#galTabLocal').click();
   await p.locator('#galleryGrid .gal-card .gal-meta').click();
   await p.waitForFunction(()=>document.querySelector('#toast').textContent.includes('已恢复：'));
   const old=await release(p,'local gallery restore');
   if(w===320&&await p.locator('#mbControls').getAttribute('aria-expanded')==='true')await p.keyboard.press('Escape');
   assert.deepEqual(await p.evaluate(()=>[...window.BeadifyApp.state.result]),first.grid);
   assert.deepEqual(await output(p,'#boardsPdfBtn'),orig);assert.equal(await p.locator('#sourceCompareBtn').isVisible(),false);
   console.log(browserName,w,kind,old||'old canvas and 16,048,128-byte capped raster no longer referenced; PDF exact');
  }
  assert.deepEqual(errors,[]);
 }finally{await c.close()}
}
(async()=>{
 assert.ok(source);const original=await fs.readFile(source);
 assert.equal(digest(original),'94d529d4338a5e9a227a5f4cacf332e89c180c5414d185ee7eb0c48a61a5a7e5');
 const b=await pw[browserName].launch(browserName==='chromium'?{executablePath:process.env.CHROMIUM_EXECUTABLE||undefined}:{});
 try{
  const w=+(process.env.BEADIFY_LIFETIME_WIDTH||320);
  for(const kind of process.env.BEADIFY_LIFETIME_KIND?[process.env.BEADIFY_LIFETIME_KIND]:['replace','restore'])await cycle(b,w,kind,original);
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
