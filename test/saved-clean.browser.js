'use strict';
const assert=require('node:assert/strict');
const pw=require('playwright');
const engine=process.env.BEADIFY_CLEAN_BROWSER||'chromium',baseline=process.env.BEADIFY_CLEAN_BASELINE==='1';
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const btn=(p,id)=>p.locator('#'+id);
const state=async p=>p.evaluate(()=>{
  const a=window.BeadifyApp,ev=new window.Event('beforeunload',{cancelable:true});
  window.dispatchEvent(ev);
  return {grid:[...a.state.result],clean:a._savedClean,beforeUnload:ev.defaultPrevented,brand:a.state.brand,tier:a.state.tier};
});
async function edit(p){
  await btn(p,'diagramToolsSummary').click();await btn(p,'cellEditBtn').click();
  await btn(p,'cellEditColor').selectOption('-1');await btn(p,'cellEditApply').click();
  await p.keyboard.press('Escape');
}
(async()=>{
 const b=await pw[engine].launch(engine==='chromium'?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{});
 try{
  for(const width of process.env.BEADIFY_CLEAN_WIDTH?[+process.env.BEADIFY_CLEAN_WIDTH]:[320,1366]){
   const narrow=width===320,c=await b.newContext({viewport:{width,height:narrow?568:900},isMobile:narrow&&engine!=='firefox',
     hasTouch:narrow,reducedMotion:'reduce',serviceWorkers:'block'});
   try{
    const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));await p.goto(url,{waitUntil:'domcontentloaded'});
    const data=Buffer.from(await p.evaluate(()=>{
      const c=document.createElement('canvas');c.width=c.height=64;
      const ctx=c.getContext('2d');ctx.fillStyle='#cfa240';ctx.fillRect(0,0,64,64);return c.toDataURL().split(',')[1];
    }),'base64');
    await btn(p,'fileInput').setInputFiles({name:'clean-point.png',mimeType:'image/png',buffer:data});
    await btn(p,'sourceReady').waitFor();await p.locator('#boardPlanChoices [data-budget="1"]').click();
    await btn(p,narrow?'mbGenerate':'esGenerate').click();await btn(p,'resultActions').waitFor();
    if(narrow)await btn(p,'mbControls').click();await btn(p,'saveLocalBtn').click();
    await p.waitForFunction(()=>document.querySelector('#toast').textContent.includes('已保存到本地画廊'));
    if(narrow)await p.keyboard.press('Escape');
    const saved=await state(p);assert.equal(saved.clean,true);assert.equal(saved.beforeUnload,false);
    await edit(p);const changed=await state(p);
    assert.equal(changed.clean,false);assert.equal(changed.beforeUnload,true);assert.equal(changed.grid.filter(x=>x<0).length,1);
    await p.keyboard.press('Control+z');
    if(baseline){
     const s=await state(p);assert.deepEqual(s.grid,saved.grid);
     assert.equal(s.beforeUnload,true);assert.equal(s.clean,false);
     console.log(engine+' '+width+' baseline: true saved-grid bytes restored by Undo but the app still warns on exit.');
     continue;
    }
    assert.deepEqual(await state(p),saved,'exact saved pattern should be clean again, including brand/tier');
    await p.keyboard.press('Control+Shift+z');
    assert.deepEqual(await state(p),changed,'redo should really be dirty');
    await p.keyboard.press('Control+z');assert.deepEqual(await state(p),saved);
    assert.deepEqual(errors,[]);
    console.log(engine+' '+width+' local save: one peg edit warns, exact Undo clears warning, Redo warns again, final Undo exact.');
   }finally{await c.close()}
  }
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
