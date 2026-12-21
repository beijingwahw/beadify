'use strict';
const assert=require('node:assert/strict');
const pw=require('playwright');
const engine=process.env.BEADIFY_STOCK_BROWSER||'chromium',baseline=process.env.BEADIFY_STOCK_BASELINE==='1';
const key='beadify:stock:v1',url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const btn=(p,id)=>p.locator('#'+id);
const qty=p=>p.evaluate(k=>JSON.parse(localStorage.getItem(k)||'{}').mard?.A1,key);
const edit=async(row,t)=>{await row.fill(t);const typed=await row.inputValue();await row.press('Tab');return typed};
(async()=>{
  const b=await pw[engine].launch(engine==='chromium'?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{});
  try{
    for(const width of process.env.BEADIFY_STOCK_WIDTH?[+process.env.BEADIFY_STOCK_WIDTH]:[320,1366]){
      const narrow=width===320,c=await b.newContext({viewport:{width,height:narrow?568:900},isMobile:narrow&&engine!=='firefox',
        hasTouch:narrow,serviceWorkers:'block',reducedMotion:'reduce'});
      try{
        const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));await p.goto(url,{waitUntil:'domcontentloaded'});
        if(await btn(p,'beginnerToggle').getAttribute('aria-expanded')==='false')await btn(p,'beginnerToggle').click();
        if(narrow)await btn(p,'mbControls').click();await btn(p,'stockOpenBtn').click();
        await btn(p,'stockFilter').fill('A1');const row=p.locator('.stk-input[data-code="A1"]');
        await edit(row,'63');assert.equal(await qty(p),63);
        const typed=await edit(row,'-1');
        if(baseline){
          assert.equal(await qty(p),0);
          await edit(row,'2.7');assert.equal(await qty(p),2);
          await edit(row,'9007199254740992');assert.equal(await qty(p),9007199254740992);
          console.log(engine+' '+width+' baseline accepts -1→0, 2.7→2 and an unsafe integer, replacing confirmed material quantities.');
          continue;
        }
        assert.equal(await qty(p),63);
        assert.equal(await row.inputValue(),'63');
        if(typed==='-1'&&engine==='chromium')assert.match(await btn(p,'toast').textContent(),/非负整数/);
        for(const t of ['2.7','9007199254740992']){
          await edit(row,t);assert.equal(await qty(p),63);assert.equal(await row.inputValue(),'63');
        }
        await edit(row,'9007199254740991');assert.equal(await qty(p),Number.MAX_SAFE_INTEGER);
        await p.locator('.stk-stepbtn[data-code="A1"][data-dir="up"]').click();
        assert.equal(await qty(p),Number.MAX_SAFE_INTEGER);
        await edit(row,'0');assert.equal(await qty(p),0);
        await edit(row,'');assert.equal(await qty(p),'');
        await edit(row,'41');await p.reload();
        assert.equal(await qty(p),41);assert.deepEqual(errors,[]);
        console.log(engine+' '+width+' invalid direct quantities retain 63; overflow step does not write, empty and confirmed zero differ, exact reload.');
      }finally{await c.close()}
    }
  }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
