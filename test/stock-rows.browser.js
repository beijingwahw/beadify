'use strict';
const assert=require('node:assert/strict');
const pw=require('playwright');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const engine=process.env.BEADIFY_STOCK_BROWSER||'chromium',baseline=process.env.BEADIFY_STOCK_BASELINE==='1';
const key='beadify:stock:v1';
const btn=(p,id)=>p.locator('#'+id);
const stock=(p)=>p.evaluate(k=>JSON.parse(localStorage.getItem(k)||'{}').mard||{},key);
async function open(p,narrow){
  if(await btn(p,'beginnerToggle').getAttribute('aria-expanded')==='false')await btn(p,'beginnerToggle').click();
  if(narrow&&await btn(p,'mbControls').getAttribute('aria-expanded')==='false')await btn(p,'mbControls').click();
  await btn(p,'stockOpenBtn').click();
}
const row=(p,code)=>p.locator('.stk-input[data-code="'+code+'"]');
async function set(p,code,n){
  await btn(p,'stockFilter').fill(code);
  await row(p,code).fill(String(n));await row(p,code).press('Tab');
}
const memory=(p,code,value)=>p.waitForFunction(({code,value})=>window.BeadifyApp.stockData.mard?.[code]===value,{code,value},{polling:200});
(async()=>{
  const b=await pw[engine].launch(engine==='chromium'?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{});
  try{
    for(const width of [320,1366]){
      const narrow=width===320,c=await b.newContext({viewport:{width,height:narrow?568:900},isMobile:narrow&&engine!=='firefox',hasTouch:narrow,
        serviceWorkers:'block',reducedMotion:'reduce'});
      await c.addInitScript(key=>{
        window.holdStockRefresh=false;
        window.addEventListener('storage',ev=>{
          if(window.holdStockRefresh&&ev.key===key)ev.stopImmediatePropagation();
        },{capture:true});
      },key);
      try{
        const a=await c.newPage(),tab=await c.newPage(),errors=[];
        for(const p of [a,tab]){p.on('pageerror',e=>errors.push(e.message));await p.goto(url)}
        await open(a,narrow);await open(tab,narrow);
        await set(a,'A1',10);await set(a,'A2',11);
        await memory(tab,'A1',10);await memory(tab,'A2',11);
        await tab.evaluate(()=>window.holdStockRefresh=true);
        await set(a,'A1',101);
        assert.deepEqual(await stock(tab),{A1:101,A2:11});
        assert.equal(await tab.evaluate(()=>window.BeadifyApp.stockData.mard.A1),10,'receiving page still holds the old snapshot');
        await set(tab,'A2',202);
        if(baseline){
          assert.deepEqual(await stock(a),{A1:10,A2:202});
          console.log(engine+' '+width+' baseline: writing A2=202 from a stale second tab reverts another tab’s A1=101 back to 10 in the same brand.');
          continue;
        }
        assert.deepEqual(await stock(a),{A1:101,A2:202});
        await memory(a,'A2',202);
        // Relative controls use the currently saved quantity, not a stale tab.
        await set(a,'A1',93);
        assert.equal(await tab.evaluate(()=>window.BeadifyApp.stockData.mard.A1),101);
        await btn(tab,'stockFilter').fill('A1');
        const plus=tab.locator('.stk-stepbtn[data-code="A1"][data-dir="up"]');
        await plus.click();
        assert.deepEqual(await stock(a),{A1:94,A2:202});
        // Different-code import merges by physical entry too.
        await set(a,'A2',91);
        await btn(tab,'stockImportBtn').click();await btn(tab,'stockImportText').fill('mard,A3,74');
        await btn(tab,'stockImportApply').click();
        assert.deepEqual(await stock(a),{A1:94,A2:91,A3:74});
        await tab.reload();assert.deepEqual(await stock(tab),{A1:94,A2:91,A3:74});
        assert.deepEqual(errors,[]);
        console.log(engine+' '+width+' stale tabs retain both same-brand rows, +/- rebases on actual stock, importing A3 preserves newer A2; all values exact after reload.');
      }finally{await c.close()}
    }
  }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
