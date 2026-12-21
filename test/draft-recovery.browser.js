'use strict';
const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const pw=require('playwright');
const engine=process.env.BEADIFY_DRAFT_BROWSER||'chromium',baseline=process.env.BEADIFY_DRAFT_BASELINE==='1';
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const btn=(p,id)=>p.locator('#'+id);
async function photo(p,n,fill){
 const bytes=Buffer.from(await p.evaluate(fill=>{
  const c=document.createElement('canvas');c.width=c.height=96;
  const x=c.getContext('2d');x.fillStyle=fill;x.fillRect(0,0,96,96);return c.toDataURL().split(',')[1];
 },fill),'base64');
 await btn(p,'fileInput').setInputFiles({name:n,mimeType:'image/png',buffer:bytes});
 await p.waitForFunction(n=>window.BeadifyApp.state.srcName===n,n);
}
async function generate(p,narrow){
 await p.locator('#boardPlanChoices [data-budget="1"]').click();
 await btn(p,narrow?'mbGenerate':'esGenerate').click();
 await btn(p,'resultActions').waitFor();
}
const grid=p=>p.evaluate(()=>{
 const a=window.BeadifyApp;
 return a.state.result?{cells:[...a.state.result],brand:a.state.brand,tier:a.state.tier,w:a.state.gridW,h:a.state.gridH}:null;
});
const leave=p=>p.evaluate(()=>{
 const e=new window.Event('beforeunload',{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented;
});
async function pdf(p){
 const[d]=await Promise.all([p.waitForEvent('download'),btn(p,'boardsPdfBtn').click()]);
 return readFile(await d.path());
}
(async()=>{
 const b=await pw[engine].launch(engine==='chromium'?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{});
 try{
  for(const width of process.env.BEADIFY_DRAFT_WIDTH?[+process.env.BEADIFY_DRAFT_WIDTH]:[320,1366]){
   const narrow=width===320,c=await b.newContext({viewport:{width,height:narrow?568:900},hasTouch:narrow,isMobile:narrow&&engine!=='firefox',
    serviceWorkers:'block',acceptDownloads:true,reducedMotion:'reduce'});
   try{
    const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));await p.goto(url,{waitUntil:'domcontentloaded'});
    await photo(p,'warm-original.png','#ec8d2a');await generate(p,narrow);
    const a=await grid(p),orig=await pdf(p);assert.ok(a);
    const bad=Buffer.from('not an image');
    await btn(p,'fileInput').setInputFiles({name:'broken.png',mimeType:'image/png',buffer:bad});
    await p.waitForFunction(()=>document.querySelector('#toast').textContent.includes('图片加载失败'));
    assert.deepEqual(await grid(p),a,'failed decode must retain the current pattern');
    await photo(p,'cool-next.png','#155ad3');
    assert.equal(await grid(p),null,'actual new photo has no stale chart');
    if(baseline){
      assert.equal(await btn(p,'sessionDraftRestore').count(),0);assert.equal(await leave(p),false);
      console.log(engine+' '+width+' baseline unsaved first chart is forgotten on successful photo replacement; no recovery or leave warning.');
      continue;
    }
    const changedToNew=btn(p,'sessionDraftRestore');
    await changedToNew.waitFor();assert.equal(await leave(p),true);
    assert.deepEqual(await p.evaluate(()=>Object.keys(window.BeadifyApp._sessionDraft).sort()),
      ['gridH','gridW','indices','mode','name','tok'],'session slot contains no source photo or photo canvas');
    await p.locator('#boardPlanChoices [data-budget="1"]').click();
    if(await btn(p,'beginnerToggle').getAttribute('aria-expanded')==='false')await btn(p,'beginnerToggle').click();
    if(narrow)await btn(p,'mbControls').click();
    await p.locator('#brandGrid [data-brand="manman"]').click();await btn(p,'resultActions').waitFor();
    const next=await grid(p);assert.notDeepEqual(next,a);assert.equal(next.brand,'manman');
    await changedToNew.click();await btn(p,'resultActions').waitFor();
    assert.deepEqual(await grid(p),a);
    assert.deepEqual(await pdf(p),orig,'restoring recovers the old exact drawable chart and its filename');
    assert.equal(await btn(p,'sourceCompareBtn').isVisible(),false,'a recovered chart must not pretend to include the original photo');
    await changedToNew.click();assert.deepEqual(await grid(p),next,'restoring does not discard the other unsaved chart; one-slot draft swaps');
    assert.equal(await leave(p),true);assert.deepEqual(errors,[]);
    console.log(engine+' '+width+' decode failure retains chart, exact session recovery and cross-brand swap; no old-photo comparison and existing PDF exact.');
   }finally{await c.close()}
  }
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
