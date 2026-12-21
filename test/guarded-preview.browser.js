'use strict';
const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const path=require('node:path');
const engines=require('playwright');
const engine=process.env.BEADIFY_BROWSER||'chromium';
const {inventory}=require('../tools/board-stock-swaps.js');
const axe=process.env.BEADIFY_AXE_MODULE?require(process.env.BEADIFY_AXE_MODULE):null;
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const photo=process.env.BEADIFY_GUARD_PHOTO||path.join(__dirname,'..','public','assets','sample-earth.jpg');
async function pdf(p){
  const [d]=await Promise.all([p.waitForEvent('download'),p.locator('#boardsPdfBtn').click()]);
  return readFile(await d.path());
}
const original=p=>p.evaluate(()=>{
  const a=window.BeadifyApp;
  return {grid:Array.from(a.state.result),w:a.state.gridW,h:a.state.gridH,undo:a.undoStack.length,
    source:a.state.srcName,stock:localStorage.getItem('beadify:stock:v1')};
});
async function reveal(p){
  await p.locator('#sourceCompareBtn').click();await p.locator('#sourceCompareOverlay').waitFor();
  const close=p.locator('#sourceCompareClose'),summary=p.locator('#guardSummary');
  await close.focus();await p.keyboard.press('Tab');
  assert.equal(await summary.evaluate(e=>document.activeElement===e),true);
  await p.keyboard.press('Space');await p.locator('#guardCheck').waitFor();
  await p.keyboard.press('Tab');
  assert.equal(await p.locator('#guardCheck').evaluate(e=>document.activeElement===e),true);
}
async function make(p,touch){
  await p.goto(url);
  const [pick]=await Promise.all([p.waitForEvent('filechooser'),p.locator('#esUpload').click()]);
  await pick.setFiles(photo);await p.locator('#sourceReady').waitFor();
  await p.locator('#boardPlanChoices [data-budget="4"]').click();
  await p.locator(touch?'#mbGenerate':'#esGenerate').click();
  await p.locator('#resultActions').waitFor({timeout:90000});
}
async function assembly(p,count){
  await p.locator('#assemblyBtn').click();
  await p.waitForFunction(n=>document.querySelector('#asmHint').textContent.includes('已确认 '+n+' /'),count);
}
async function caseFor(browser,touch,mode){
  const context=await browser.newContext({viewport:touch?{width:320,height:568}:{width:1366,height:900},
    isMobile:touch,hasTouch:touch,acceptDownloads:true,serviceWorkers:mode==='missing'?'block':'allow'});
  try{
    const p=await context.newPage(),errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    if(mode==='missing')await context.route('**/js/guarded-beads-worker.js',route=>route.abort());
    await make(p,touch);
    if(touch&&mode==='normal'&&process.env.BEADIFY_GUARD_FORCE_FALLBACK){
      await p.evaluate(()=>{
        const NativeWorker=window.Worker;
        window.Worker=class extends NativeWorker{
          constructor(source,options){
            if(String(source).includes('guarded-beads-worker.js'))throw new Error('optional Worker disabled for test');
            super(source,options);
          }
        };
      });
    }
    const old=await original(p),oldPDF=await pdf(p);
    if(mode!=='missing'){
      await assembly(p,0);await p.locator('#asmNext').click();
      await p.waitForFunction(()=>document.querySelector('#asmHint').textContent.includes('已确认 1 /'));
      await p.keyboard.press('Escape');
      if(touch){
        await p.waitForFunction(()=>!!navigator.serviceWorker.controller,null,{timeout:25000});
        await context.setOffline(true);
      }
    }
    await reveal(p);
    const caption=p.locator('#sourceComparePatternCaption'),notice=p.locator('#guardStatus');
    const oldRaster=()=>p.locator('#sourceComparePattern').evaluate(c=>c.toDataURL());
    const normal=await oldRaster();
    await p.locator('#guardCheck').click();
    if(mode==='missing'){
      await p.getByText('暂时无法整理，图纸未改动。',{exact:true}).waitFor();
      assert.equal(await p.locator('#guardApply').isVisible(),false);
      await p.keyboard.press('Escape');
      assert.deepEqual(await original(p),old);
      assert.ok((await pdf(p)).equals(oldPDF));
      console.log('Local Worker unavailable: exact previously downloaded PDF and board preserved.');
      assert.deepEqual(errors,[]);return;
    }
    await p.locator('#guardApply').waitFor({timeout:18000});
    if(axe){
      await p.evaluate(axe.source);
      const flags=await p.evaluate(async()=>{
        const r=await window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}});
        return r.violations.map(v=>({id:v.id,targets:v.nodes.map(n=>n.target)}));
      });
      assert.deepEqual(flags,[],'the expanded preview has no automated flags under the tested rule set');
    }
    assert.match(await notice.textContent(),/孤珠 \d+ → \d+ 颗.*每板各色用量不变.*尚未应用/);
    const baseline=(await p.locator('#sourceCompareMetrics').textContent()).match(/孤珠 (\d+) 颗/)[1];
    assert.ok((await notice.textContent()).includes('孤珠 '+baseline+' →'),'comparison and suggestion use the identical physical baseline');
    assert.equal(await p.locator('#statSingles').textContent(),baseline,'palette, comparison and proposal use one shared physical count');

    assert.match(await caption.textContent(),/建议预览/);
    const comparisonDownload=p.locator('#sourceCompareDownload');
    assert.equal(await comparisonDownload.isVisible(),false,'the uncommitted alternative is not presented as downloadable paper');
    const beforeMark=await oldRaster();
    assert.notEqual(beforeMark,normal);
    assert.deepEqual(await original(p),old);
    assert.equal(await p.locator('#toast.show').count(),0,'old download feedback does not obscure compare actions');
    if(process.env.BEADIFY_SHOTS_DIR)await p.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,touch?'guarded-mobile-colors.png':'guarded-desktop-colors.png'),animations:'disabled'});

    await p.locator('#guardMark').check();
    assert.notEqual(await oldRaster(),beforeMark);
    if(process.env.BEADIFY_SHOTS_DIR)await p.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,touch?'guarded-mobile.png':'guarded-desktop.png'),animations:'disabled'});
    await p.locator('#guardCancel').click();
    assert.equal(await oldRaster(),normal);
    assert.equal(await p.locator('#guardApply').isVisible(),false);
    assert.equal(await comparisonDownload.isVisible(),true,'cancel returns to the original chart download');
    await p.locator('#guardCheck').click();
    await p.locator('#guardApply').waitFor({timeout:18000});
    if(!touch){
      // Simulate another open workspace persisting a genuinely confirmed
      // row while this preview is on screen. The draft must never overwrite it.
      await p.evaluate(()=>{
        const a=window.BeadifyApp,records=a.asmLoadAll(),k=a.asmKey();
        records[k].done[0]|=2;a.asmSaveAll(records);
      });
      await p.locator('#guardApply').click();
      assert.match(await notice.textContent(),/拼搭记录有变化，请重新检查/);
      assert.deepEqual(await original(p),old);
      await p.locator('#guardCheck').click();
      await p.locator('#guardApply').waitFor({timeout:18000});
    }
    const kept=touch?1:2;
    await p.locator('#guardApply').click();
    const text=await notice.textContent();
    assert.match(text,/已应用：孤珠 \d+ → \d+ 颗/);
    assert.ok(text.includes('已保留 '+kept+' 行'));
    assert.equal(await p.locator('#statSingles').textContent(),text.match(/→ (\d+) 颗/)[1]);
    const after=await original(p);
    assert.equal(after.undo,old.undo+1);
    assert.equal(after.stock,old.stock);
    assert.deepEqual(inventory(after.grid,old.w,old.h),inventory(old.grid,old.w,old.h));
    assert.ok(after.grid.every((v,i)=>(v<0)===(old.grid[i]<0)));
    assert.deepEqual(after.grid.slice(0,29),old.grid.slice(0,29),'confirmed board 1 first row remains physically exact');
    if(kept===2)assert.deepEqual(after.grid.slice(old.w,old.w+29),old.grid.slice(old.w,old.w+29));
    if(engine==='webkit'&&touch){
      // Linux headless WebKit's offline harness blocks initiating Blob
      // downloads. Confirm the applied preview is offline, then reconnect
      // this test context before checking downloads and exact undo bytes.
      assert.equal(await p.evaluate(()=>navigator.onLine),false);
      await context.setOffline(false);
    }
    await p.keyboard.press('Escape');
    assert.notDeepEqual(await pdf(p),oldPDF);
    await assembly(p,kept);await p.keyboard.press('Escape');
    await p.locator('#canvasWrap').focus();await p.keyboard.press('Control+z');
    assert.deepEqual(await original(p),old);
    assert.ok((await pdf(p)).equals(oldPDF));
    await assembly(p,kept);await p.keyboard.press('Escape');
    assert.deepEqual(errors,[]);
    console.log((touch?'320px offline':'1366px online')+': '+text+' per-board materials, exact row lock, no change on preview cancel, new PDF and byte-exact undo verified.');
  }finally{await context.close()}
}
async function main(){
  assert.ok(['chromium','firefox','webkit'].includes(engine));
  const browser=await engines[engine].launch(engine==='chromium'?{executablePath:process.env.CHROMIUM_EXECUTABLE||undefined}:{});
  console.log(engine+' '+browser.version());
  try{
    await caseFor(browser,true,'normal');
    await caseFor(browser,false,'normal');
    await caseFor(browser,true,'missing');
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
