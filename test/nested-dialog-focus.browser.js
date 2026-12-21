'use strict';
const assert=require('node:assert/strict');
const pw=require('playwright');
const engine=process.env.BEADIFY_NESTED_BROWSER||'chromium',baseline=process.env.BEADIFY_NESTED_BASELINE==='1';
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const focused=p=>p.evaluate(()=>({id:document.activeElement.id,dialog:document.activeElement.closest('[role=dialog]')?.id}));
const focusId=(p,id)=>p.waitForFunction(id=>document.activeElement.id===id,id);
async function stock(p,narrow){
  const drawer=p.locator('#mbControls');
  if(narrow)await drawer.click();
  if(await p.locator('#beginnerToggle').getAttribute('aria-expanded')==='false')await p.locator('#beginnerToggle').click();
  await p.locator('#stockOpenBtn').click();
  await p.locator('#stockImportBtn').click();
  await focusId(p,'stockImportText');
  const top=await p.evaluate(()=>window.BeadifyApp._topDialog()?.id);
  if(baseline){
    assert.equal(top,'stockOverlay');await p.keyboard.press('Tab');assert.equal((await focused(p)).dialog,'stockOverlay');
    if(narrow){await p.keyboard.press('Escape');assert.equal(await p.locator('#stockImportOverlay').isVisible(),true);assert.equal(await drawer.getAttribute('aria-expanded'),'false')}
    console.log(engine+' baseline: Tab returns to stock behind the visible import modal; mobile Escape closes the drawer underneath.');
    return;
  }
  assert.equal(top,'stockImportOverlay');
  assert.equal(await p.locator('#stockOverlay').evaluate(e=>e.inert),true);
  await p.locator('#stockImportText').fill('A1:30');
  for(let i=0;i<11;i++){
    await p.keyboard.press(i%5===4?'Shift+Tab':'Tab');
    assert.equal((await focused(p)).dialog,'stockImportOverlay');
  }
  await p.keyboard.press('Escape');await p.locator('#stockImportOverlay').waitFor({state:'hidden'});
  assert.equal(await p.locator('#stockOverlay').isVisible(),true);
  assert.equal(await p.locator('#stockOverlay').evaluate(e=>e.inert),false);
  await focusId(p,'stockImportBtn');
  // Reopen from keyboard twice. Return after each individual close instead
  // of collecting stale openers to be popped only after the parent closes.
  for(let i=0;i<2;i++){
    await p.keyboard.press('Enter');await focusId(p,'stockImportText');
    assert.equal(await p.locator('#stockImportText').inputValue(),'');
    await p.locator('#stockImportCancel').click();await focusId(p,'stockImportBtn');
  }
  await p.keyboard.press('Escape');await p.locator('#stockOverlay').waitFor({state:'hidden'});
  await focusId(p,'stockOpenBtn');
  if(narrow){
    assert.equal(await drawer.getAttribute('aria-expanded'),'true');
    await p.keyboard.press('Escape');
    assert.equal(await drawer.getAttribute('aria-expanded'),'false');
  }
  console.log(engine+' '+(narrow?320:1366)+': Tab cycles only inside the visible stock import; each close restores its real opener and only the next Escape closes the underlying layer.');
}
async function assembly(p){
  await p.locator('#esSample').click();await p.locator('#resultActions').waitFor({timeout:90000});
  await p.locator('#assemblyBtn').click();await p.locator('#asmSupplyBtn').click();
  assert.equal(await p.evaluate(()=>window.BeadifyApp._topDialog()?.id),'asmSupplyOverlay','explicit higher visual z-index stays top');
  await p.keyboard.press('Tab');assert.equal((await focused(p)).dialog,'asmSupplyOverlay');
  await p.keyboard.press('Escape');await focusId(p,'asmSupplyBtn');assert.equal(await p.locator('#assemblyOverlay').isVisible(),true);
  await p.keyboard.press('Escape');await focusId(p,'assemblyBtn');
}
(async()=>{
  const b=await pw[engine].launch(engine==='chromium'?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{});
  try{
    for(const width of [320,1366]){
      const c=await b.newContext({viewport:{width,height:width===320?568:900},isMobile:width===320&&engine!=='firefox',hasTouch:width===320,
        serviceWorkers:'block',reducedMotion:'reduce'});
      try{
        const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));await p.goto(url);
        await stock(p,width===320);if(!baseline)await assembly(p);
        assert.deepEqual(errors,[]);
      }finally{await c.close()}
    }
  }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
