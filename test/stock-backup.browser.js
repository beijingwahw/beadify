'use strict';
/* Disposable browser stock: exported file, same code across brands, exact reload. */
const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const path=require('node:path');
const pw=require('playwright');
const engine=process.env.BEADIFY_STOCK_BROWSER||'chromium',baseline=process.env.BEADIFY_STOCK_BASELINE==='1';
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const storage=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('beadify:stock:v1')||'{}'));
async function open(p,narrow){
  if(narrow&&await p.locator('#mbControls').getAttribute('aria-expanded')==='false')await p.locator('#mbControls').click();
  if(await p.locator('#beginnerToggle').getAttribute('aria-expanded')==='false')await p.locator('#beginnerToggle').click();
  await p.locator('#stockOpenBtn').click();
  await p.locator('#stockOverlay').waitFor();
}
async function set(p,code,count){
  await p.locator('#stockFilter').fill(code);
  const cell=p.locator('.stk-input[data-code="'+code+'"]');
  await cell.fill(String(count));await cell.press('Tab');
}
async function brand(p,id){await p.locator('#brandGrid [data-brand="'+id+'"]').click()}
async function begin(p,text){
  await p.locator('#stockImportBtn').click();await p.locator('#stockImportText').fill(text);
  await p.locator('#stockImportApply').click();
  const message=p.locator('#stockImportResult');await message.waitFor();
  return {message:(await message.textContent()).trim(),ok:await message.evaluate(el=>el.classList.contains('ok'))};
}
const closeImport=p=>p.locator('#stockImportCancel').click();
const closeStock=p=>p.locator('#stockDone').click();
(async()=>{
  const b=await pw[engine].launch(engine==='chromium'?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{});
  try{
    for(const width of [320,1366]){
      const narrow=width===320,c=await b.newContext({viewport:{width,height:narrow?568:900},hasTouch:narrow,isMobile:narrow&&engine!=='firefox',
        acceptDownloads:true,reducedMotion:'reduce',serviceWorkers:'block'});
      try{
        const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));await p.goto(url);
        await open(p,narrow);await set(p,'A1',124);await set(p,'A2',0);
        assert.equal((await storage(p)).mard.A1,124);
        const [d]=await Promise.all([p.waitForEvent('download'),p.locator('#stockExportBtn').click()]);
        assert.equal(d.suggestedFilename(),'beadify-stock-mard.csv');
        const csv=await readFile(await d.path(),'utf8');
        await closeStock(p);await brand(p,'manman');await open(p,narrow);await set(p,'A1',27);
        const beginState=await storage(p);
        assert.equal(beginState.manman.A1,27);
        const foreign=await begin(p,csv);
        if(process.env.BEADIFY_SHOTS_DIR)await p.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,engine+'-'+width+'-stock-brand.png')});
        if(!baseline)assert.match(await p.locator('#stockImportApply').textContent(),/导入到 漫漫/);
        await closeImport(p);
        const afterForeign=await storage(p);
        const huge=await begin(p,'A1,'+'9'.repeat(400));await closeImport(p);
        const afterHuge=await storage(p);
        if(baseline){
          assert.match(csv,/^\uFEFF?code,qty/m);
          assert.equal(foreign.ok,true);assert.equal(afterForeign.manman.A1,124);
          assert.equal(huge.ok,true);assert.equal(afterHuge.manman.A1,0);
          console.log(engine+' '+width+' baseline actual exported MARD A1 124 replaces Manman A1 27; invalid 400 digits silently replace it with zero.');
          continue;
        }
        assert.equal(csv.replace(/^\uFEFF/,''),'brand,code,qty\nmard,A1,124\nmard,A2,0\n');
        assert.deepEqual(afterForeign,beginState);assert.equal(foreign.ok,false);assert.match(foreign.message,/MARD.*漫漫/);
        assert.deepEqual(afterHuge,beginState);assert.equal(huge.ok,false);assert.match(huge.message,/数量/);
        const mixed=await begin(p,'brand\tcode\tqty\nmanman\tA1\t80\nmard\tA1\t124');await closeImport(p);
        assert.equal(mixed.ok,false);assert.deepEqual(await storage(p),beginState);
        const legacy=await begin(p,'code,qty\nＡ１：２８\nNOT-A-CODE 9');await closeImport(p);
        assert.equal(legacy.ok,true);assert.match(legacy.message,/跳过.*未标品牌.*漫漫/);assert.equal((await storage(p)).manman.A1,28);
        await closeStock(p);await brand(p,'mard');await open(p,narrow);await set(p,'A1',2);await set(p,'A2',19);
        const round=await begin(p,csv);assert.equal(round.ok,true);assert.match(round.message,/2 色/);await closeImport(p);await closeStock(p);
        const final=await storage(p);
        assert.deepEqual(final,{mard:{A1:124,A2:0},manman:{A1:28}});
        await p.reload();assert.deepEqual(await storage(p),final);assert.deepEqual(errors,[]);
        console.log(engine+' '+width+' actual stock backup: all mismatched/invalid inputs made no changes; legacy was labeled; official CSV restored only MARD including explicit zero, reload equal.');
      }finally{await c.close()}
    }
  }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
