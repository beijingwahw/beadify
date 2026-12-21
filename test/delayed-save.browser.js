'use strict';
const assert=require('node:assert/strict'),pw=require('playwright');
const e=process.env,engine=e.BEADIFY_SAVE_BROWSER||'chromium',baseline=e.BEADIFY_SAVE_BASELINE==='1';
const base=e.BEADIFY_URL||'http://127.0.0.1:3000/';
const btn=(p,id)=>p.locator('#'+id);
const live=p=>p.evaluate(()=>{
 const a=window.BeadifyApp,leave=new window.Event('beforeunload',{cancelable:true});window.dispatchEvent(leave);
 return {grid:[...a.state.result],name:a.state.srcName,savedClean:a._savedClean,leave:leave.defaultPrevented,
  snapshot:a._cleanSnap?[...a._cleanSnap.data]:null,toast:document.querySelector('#toast').textContent};
});
async function importPhoto(p,name,fill,phone){
 const buffer=Buffer.from(await p.evaluate(fill=>{
  const c=document.createElement('canvas');c.width=c.height=64;
  const x=c.getContext('2d');x.fillStyle=fill;x.fillRect(0,0,64,64);x.fillStyle='#e6b66e';x.fillRect(22,19,24,24);
  return c.toDataURL().split(',')[1];
 },fill),'base64');
 await btn(p,'fileInput').setInputFiles({name,mimeType:'image/png',buffer});
 await p.waitForFunction(name=>window.BeadifyApp.state.srcName===name,name);
 await p.locator('#boardPlanChoices [data-budget="1"]').click();await btn(p,phone?'mbGenerate':'esGenerate').click();
 await btn(p,'resultActions').waitFor();
}
async function edit(p){
 await btn(p,'diagramToolsSummary').click();await btn(p,'cellEditBtn').click();
 await btn(p,'cellEditColor').selectOption('-1');await btn(p,'cellEditApply').click();await p.keyboard.press('Escape');
}
async function closeDrawer(p,phone){if(phone&&await btn(p,'mbControls').getAttribute('aria-expanded')==='true')await p.keyboard.press('Escape')}
async function run(b,w,kind){
 const phone=w===320,cloud=kind==='cloud-edit'||kind==='overlap';
 const ctx=await b.newContext({viewport:{width:w,height:phone?568:900},isMobile:phone&&engine!=='firefox',hasTouch:phone,serviceWorkers:'block'});
 try{
  const p=await ctx.newPage(),errors=[],outbound=[];p.on('pageerror',e=>errors.push(e.message));
  p.on('request',r=>{if(!r.url().startsWith(new URL(base).origin+'/')&&!r.url().startsWith('blob:'))outbound.push(r.url())});
  let passCloud,seenCloud,payload;
  const pendingCloud=new Promise(r=>{passCloud=r}),arrival=new Promise(r=>{seenCloud=r});
  if(cloud)await p.route('**/api/patterns',async r=>{
   assert.equal(r.request().method(),'POST');payload=r.request().postDataJSON();seenCloud();await pendingCloud;
   await r.fulfill({json:{id:'mock-delayed-save',delToken:'test-only-non-credential'}});
  });
  await p.goto(base,{waitUntil:'domcontentloaded'});await importPhoto(p,'original-fixture.png','#35606b',phone);
  const original=await live(p);assert.equal(original.savedClean,false);
  if(!cloud)await p.evaluate(async()=>{
   const {LocalDB}=await import('/js/localdb.js'),add=LocalDB.addPattern;
   LocalDB.addPattern=async data=>{
    window.__actualDelayedSave=data;
    await new Promise(resolve=>{window.__releaseDelayedLocalSave=resolve});
    return add(data);
   };
  });
  if(phone)await btn(p,'mbControls').click();
  if(!cloud){
   await btn(p,'saveLocalBtn').click();await p.waitForFunction(()=>!!window.__releaseDelayedLocalSave);
  }else{
   await btn(p,'saveCloudBtn').click();await btn(p,'saveName').fill('Typed technical fixture title');
   await btn(p,'saveConfirm').click();await arrival;
   await p.keyboard.press('Escape');await btn(p,'saveModal').waitFor({state:'hidden'});
  }
  await closeDrawer(p,phone);
  if(kind==='replace')await importPhoto(p,'newer-fixture.png','#703b59',phone);
  else if(kind==='failed-photo'){
   await btn(p,'fileInput').setInputFiles({name:'intentionally-corrupt.png',mimeType:'image/png',buffer:Buffer.from('not an image')});
   await p.waitForFunction(()=>document.querySelector('#toast').textContent.includes('图片加载失败'));
  }else await edit(p);
  const changed=await live(p);
  if(kind==='failed-photo')assert.deepEqual(changed.grid,original.grid);else assert.notDeepEqual(changed.grid,original.grid);
  assert.equal(changed.savedClean,false);
  if(kind==='overlap'){
   if(phone)await btn(p,'mbControls').click();
   await btn(p,'saveLocalBtn').click();await p.waitForFunction(()=>document.querySelector('#toast').textContent.includes('已保存到本地画廊'));
   await closeDrawer(p,phone);assert.equal((await live(p)).savedClean,true);
  }
  if(cloud){assert.equal(payload.name,'Typed technical fixture title');passCloud()}
  else await p.evaluate(()=>window.__releaseDelayedLocalSave());
  await p.waitForFunction(cloud=>document.querySelector('#toast').textContent.includes(cloud?'已发布到公开画廊':'已保存到本地画廊'),cloud);
  const after=await live(p);assert.deepEqual(after.grid,changed.grid);
  const stored=await p.evaluate(async({cloud,payload})=>{
   const {Cloud}=await import('/js/cloud.js'),{LocalDB}=await import('/js/localdb.js');
   const summaries=await LocalDB.listPatterns();const record=cloud?payload:await LocalDB.getPattern(summaries[0].id);
   return [...Cloud.decode(record.data,record.gridW*record.gridH)];
  },{cloud,payload:payload??null});
  assert.deepEqual(stored,original.grid,'the actual save transported the old snapshot');
  if(kind==='overlap'||kind==='failed-photo'){
   assert.equal(after.savedClean,true);assert.equal(after.leave,false);
   assert.deepEqual(after.snapshot,changed.grid);
   assert.doesNotMatch(after.toast,/当前修改未保存/);
   assert.deepEqual(errors,[]);assert.deepEqual(outbound,[]);
   console.log(engine,w,kind,kind==='overlap'?'an earlier publication receipt cannot displace a later real local save':'a failed replacement does not poison the current save receipt');
   return;
  }
  if(baseline){
   assert.equal(after.savedClean,true);assert.deepEqual(after.snapshot,changed.grid);
   if(kind!=='replace')assert.equal(after.leave,false);
   console.log(engine,w,kind,'baseline marked newer unsaved work as saved even though the archived bytes are older');return;
  }
  assert.equal(after.savedClean,false);assert.equal(after.leave,true);
  assert.match(after.toast,/当前修改未保存/);
  if(kind==='replace')assert.equal(after.name,'newer-fixture.png');else{
   assert.deepEqual(after.snapshot,original.grid,'undo comparison stays tied to the payload that actually landed');
   await p.keyboard.press('Control+z');const undo=await live(p);assert.deepEqual(undo.grid,original.grid);
   assert.equal(undo.savedClean,true);assert.equal(undo.leave,false);
  }
  assert.deepEqual(errors,[]);assert.deepEqual(outbound,[]);
  console.log(engine,w,kind,'only the exact archived chart counts as clean; newer work is protected');
 }finally{await ctx.close()}
}
(async()=>{
 const browser=await pw[engine].launch(engine==='chromium'?{executablePath:e.CHROMIUM_EXECUTABLE||undefined}:{});
 try{for(const kind of e.BEADIFY_SAVE_CASE?[e.BEADIFY_SAVE_CASE]:['edit','replace','cloud-edit'])await run(browser,+(e.BEADIFY_SAVE_WIDTH||320),kind)}
 finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
