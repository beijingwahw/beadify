'use strict';
const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const path=require('node:path');
const pw=require('playwright');
const engine=process.env.BEADIFY_STOCK_BROWSER||'chromium',baseline=process.env.BEADIFY_STOCK_BASELINE==='1',single=process.env.BEADIFY_STOCK_SINGLE==='1';
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const btn=(p,id)=>p.locator('#'+id);
async function drawer(p,narrow){if(narrow&&await btn(p,'mbControls').getAttribute('aria-expanded')==='false')await btn(p,'mbControls').click()}
async function exportPdf(p){
  const [f]=await Promise.all([p.waitForEvent('download'),btn(p,'boardsPdfBtn').click()]);
  return readFile(await f.path());
}
async function fixture(p){
  const data=Buffer.from(await p.evaluate(()=>{
    const c=document.createElement('canvas');c.width=192;c.height=192;
    const x=c.getContext('2d');x.fillStyle='#000';x.fillRect(0,0,192,192);
    return c.toDataURL().split(',')[1];
  }),'base64');
  await btn(p,'fileInput').setInputFiles({name:'solid-bead-black.png',mimeType:'image/png',buffer:data});
  await btn(p,'sourceReady').waitFor();
}
(async()=>{
  const launch=engine==='chromium'?{executablePath:process.env.CHROMIUM_EXECUTABLE}:engine==='firefox'?{firefoxUserPrefs:{'network.proxy.type':0}}:{};
  const b=await pw[engine].launch(launch);
  try{
    for(const width of process.env.BEADIFY_STOCK_WIDTH?[+process.env.BEADIFY_STOCK_WIDTH]:[320,1366]){
      const narrow=width===320,c=await b.newContext({viewport:{width,height:narrow?568:900},isMobile:narrow&&engine!=='firefox',
        hasTouch:narrow,acceptDownloads:true,serviceWorkers:'block',reducedMotion:'reduce'});
      try{
        const other=baseline||single?null:await c.newPage();
        if(other)await other.goto(url,{waitUntil:'domcontentloaded',timeout:12000});
        const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));await p.goto(url,{waitUntil:'domcontentloaded',timeout:12000});
        if(await btn(p,'beginnerToggle').getAttribute('aria-expanded')==='false')await btn(p,'beginnerToggle').click();
        await drawer(p,narrow);
        await btn(p,'stockOpenBtn').click();
        await btn(p,'stockStrictBtn').click();
        if(baseline)assert.match(await btn(p,'toast').textContent(),/不会配出没录入的色/);
        await btn(p,'stockDone').click();
        await btn(p,'stockToggleRow').click();
        await fixture(p);
        await p.locator('#boardPlanChoices [data-budget="1"]').click();
        await btn(p,narrow?'mbGenerate':'esGenerate').click();
        await btn(p,'resultActions').waitFor({timeout:60000});
        assert.equal(await btn(p,'beadPill').textContent(),'841 豆');
        const first=await exportPdf(p);
        if(baseline){
          await drawer(p,narrow);await btn(p,'shoppingBtn').click();
          assert.match(await btn(p,'shoppingSummary').textContent(),/还缺 841 颗/);
          assert.equal(await p.locator('#stockFitSummary').count(),0);
          console.log(engine+' '+width+' baseline strict promises no unentered colors, actually emits 841 missing beads; shortage hidden in a separately opened shopping list.');
          continue;
        }
        await p.waitForFunction(()=>document.querySelector('#stockFitSummary').textContent.includes('缺 841 颗'));
        if(process.env.BEADIFY_SHOTS_DIR){
          await p.locator('#toast.show').waitFor({state:'detached'});
          await p.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,engine+'-'+width+'-stock-short.png')});
        }
        await btn(p,'stockFitDetails').click();
        assert.match(await btn(p,'shoppingSummary').textContent(),/还缺 841 颗/);
        await p.keyboard.press('Escape');
        assert.deepEqual(await exportPdf(p),first,'checking a shortage does not alter printable material');
        await drawer(p,narrow);await btn(p,'stockOpenBtn').click();await btn(p,'stockStrictBtn').click();
        await btn(p,'stockDone').click();
        await p.waitForFunction(()=>document.querySelector('#stockFitSummary').textContent.includes('841 颗的库存未录入'));
        await drawer(p,narrow);await btn(p,'stockOpenBtn').click();
        await btn(p,'stockFilter').fill('H7');
        const count=p.locator('.stk-input[data-code="H7"]');await count.fill('841');await count.press('Tab');
        await btn(p,'stockDone').click();
        await btn(p,'loader').waitFor({state:'hidden'});
        await p.waitForFunction(()=>document.querySelector('#stockFit').hidden);
        // No second solve: if using a separate tab, a stock change must
        // immediately affect readiness and the shopping dialog.
        const owner=other||p;
        if(other)await other.bringToFront();
        if(await btn(owner,'beginnerToggle').getAttribute('aria-expanded')==='false')await btn(owner,'beginnerToggle').click();
        await drawer(owner,narrow);
        await btn(owner,'stockOpenBtn').click();
        // Without a second tab, closing Stock really regenerates the chart.
        // Keep unknown colors disallowed in this fallback control case, so
        // the remaining unstocked peg is still explicitly missing instead.
        if(!other)await btn(owner,'stockStrictBtn').click();
        await btn(owner,'stockFilter').fill('H7');
        const otherQty=owner.locator('.stk-input[data-code="H7"]');
        await otherQty.fill('840');await otherQty.press('Tab');
        if(other)await p.bringToFront();else await btn(owner,'stockDone').click();
        await p.waitForFunction(()=>document.querySelector('#stockFitSummary').textContent.includes('缺 1 颗'));
        await btn(p,'stockFitDetails').click();
        assert.match(await btn(p,'shoppingSummary').textContent(),/还缺 1 颗/);
        await p.keyboard.press('Escape');if(other)await other.close();
        assert.deepEqual(await exportPdf(p),first,'an inventory change does not rewrite this monochrome chart');
        await btn(p,'diagramToolsSummary').click();await btn(p,'cellEditBtn').click();
        await btn(p,'cellEditColor').selectOption('-1');await btn(p,'cellEditApply').click();
        await p.keyboard.press('Escape');
        await p.waitForFunction(()=>document.querySelector('#stockFit').hidden);
        assert.equal(await btn(p,'beadPill').textContent(),'840 豆');
        await p.keyboard.press('Control+z');
        await p.waitForFunction(()=>document.querySelector('#stockFitSummary').textContent.includes('缺 1 颗'));
        assert.deepEqual(await exportPdf(p),first,'undo restores the exact printed chart and one-peg gap');
        assert.deepEqual(errors,[]);
        console.log(engine+' '+width+' shortage/unknown 841 distinct, full 841 clears it, '+(other?'other tab':'same tab')+' 840 shows missing 1, removing one peg clears, Undo restores gap and PDF.');
      }finally{await c.close()}
    }
  }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
