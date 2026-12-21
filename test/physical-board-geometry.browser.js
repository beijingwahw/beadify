/* global window */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),pw=require('playwright');
const {createHash}=require('node:crypto'),{pdfPageStreams}=require('./pdf-structure.js');
const env=process.env,baseline=env.BEADIFY_BOARD_IS_REFERENCE==='1',engine=env.BEADIFY_BOARD_ENGINE||'chromium';
const width=+(env.BEADIFY_BOARD_WIDTH||320),phone=width<600,url=env.BEADIFY_URL||'http://127.0.0.1:3000/';
const id=(p,k)=>p.locator('#'+k),digest=x=>createHash('sha256').update(x).digest('hex');
const expected=[[1,1,29,1,29],[2,30,51,1,29],[3,1,29,30,50],[4,30,51,30,50]];
const assumption='按 29 × 29 格/板计算';
async function planText(p){return id(p,'boardPlanSummary').textContent()}
async function papers(p){
 const [f]=await Promise.all([p.waitForEvent('download'),id(p,'boardsPdfBtn').click()]);
 const bytes=await fs.readFile(await f.path());
 const pages=pdfPageStreams(bytes);
 assert.ok(pages[0].includes('51 x 50 cells')&&pages[0].includes('boards 29 x 29'));
 const boardRanges=pages.map(s=>s.match(/\(BOARD (\d+)\/4 - cols (\d+)-(\d+) x rows (\d+)-(\d+)\)/))
  .filter(Boolean).map(m=>m.slice(1).map(Number));
 assert.deepEqual(boardRanges,expected);
 return {boardRanges,paper:digest(bytes)};
}
(async()=>{
 const source=env.BEADIFY_BOARD_PHOTO;assert.ok(source,'pass the known 510x500 public photo derivative');
 const b=await pw[engine].launch(engine==='chromium'?{executablePath:env.CHROMIUM_EXECUTABLE||undefined}:{});
 try{
  const c=await b.newContext({viewport:{width,height:phone?568:900},isMobile:phone&&engine!=='firefox',hasTouch:phone,
   acceptDownloads:true,reducedMotion:'reduce'});
  try{
   const p=await c.newPage(),errors=[],external=[];
   p.on('pageerror',x=>errors.push(x.message));p.on('request',r=>{if(!r.url().startsWith(new URL(url).origin+'/')&&!r.url().startsWith('blob:'))external.push(r.url())});
   await p.goto(url,{waitUntil:'domcontentloaded'});await id(p,'esUpload').waitFor();
   await id(p,'fileInput').setInputFiles(source);await id(p,'sourceReady').waitFor();
   if(!baseline)assert.ok((await p.locator('.board-preflight-head').textContent()).includes(assumption));
   await p.locator('#boardPlanChoices [data-budget="1"]').click();
   assert.match(await planText(p),/29 × 28 格.*1 板/);
   if(await id(p,'beginnerToggle').getAttribute('aria-expanded')==='false')await id(p,'beginnerToggle').click();
   if(phone&&await id(p,'mbControls').getAttribute('aria-expanded')!=='true')await id(p,'mbControls').click();
   const range=id(p,'beadSize');await range.focus();
   assert.equal(await range.inputValue(),'29');
   // Use the ordinary preset and move the range via the keyboard.
   await p.locator('#beadPresets [data-val="48"]').click();
   await range.focus();assert.equal(await range.inputValue(),'48');
   for(let i=48;i<51;i++)await p.keyboard.press('ArrowRight');
   assert.equal(await range.inputValue(),'51');
   try{
    await p.waitForFunction(()=>{const a=window.BeadifyApp;return !a._pendingJob&&!a._genQueued&&a.state.gridW===51&&a.state.gridH===50&&a.renderer.boardCount()===4},null,{timeout:55000});
   }catch(error){throw new Error('51x50 chart not generated: '+await id(p,'gridPill').textContent(),{cause:error})}
   if(phone&&await id(p,'mbControls').getAttribute('aria-expanded')==='true')await p.keyboard.press('Escape');
   assert.match(await id(p,'gridPill').textContent(),/51\s*[×x]\s*50/);
   assert.equal(await id(p,'boardPill').textContent(),'4 板');
   if(!baseline)assert.equal(await id(p,'boardPill').getAttribute('title'),assumption);
   const {paper,boardRanges}=await papers(p);
   await id(p,'assemblyBtn').click();await id(p,'assemblyOverlay').waitFor();
   if(!await id(p,'asmMapPanel').evaluate(x=>x.open))await id(p,'asmMapToggle').click();
   const labels=await p.locator('#asmBoardMap [data-board]').evaluateAll(nodes=>nodes.map(node=>({
    map:Number(node.dataset.board),range:Array.from(node.title.matchAll(/\d+/g),m=>Number(m[0])),
    label:node.getAttribute('aria-label')})));
   assert.deepEqual(labels.map(x=>x.range),expected);
   assert.deepEqual(labels.map(x=>x.map),[1,2,3,4]);
   assert.ok(labels[0].label.includes('第 1 行第 1 列'));assert.ok(labels[3].label.includes('第 2 行第 2 列'));
   await p.locator('#asmBoardMap [data-board="4"]').click();
   assert.equal(await id(p,'asmBoardLabel').textContent(),'板 4/4');
   assert.equal(await id(p,'asmRowLabel').textContent(),'行 1/21');
   await p.keyboard.press('Escape');await id(p,'assemblyOverlay').waitFor({state:'hidden'});
   if(phone&&await id(p,'mbControls').getAttribute('aria-expanded')!=='true')await id(p,'mbControls').click();
   await id(p,'scanBtn').click();await id(p,'scanRec').waitFor({timeout:95000});
   const recommendation=await p.evaluate(()=>{const a=window.BeadifyApp,r=a._scanRec;return {w:r.gridW,h:r.gridH,model:a.renderer.BOARD_SIZE}});
   assert.equal(recommendation.model,29);
   const {w,h}=recommendation,count=Math.ceil(w/29)*Math.ceil(h/29);
   assert.equal(await id(p,'scanApply').textContent(),'生成 '+count+' 板图纸');
   if(!baseline){
    assert.ok((await id(p,'scanRec').textContent()).includes(assumption));
    assert.ok((await id(p,'scanAnnounce').textContent()).includes(assumption));
   }
   const report={boardRanges,labels,paper,recommendation,count};
   if(env.BEADIFY_BOARD_REFERENCE)assert.deepEqual(report,JSON.parse(await fs.readFile(env.BEADIFY_BOARD_REFERENCE,'utf8')));
   if(env.BEADIFY_BOARD_OUTPUT)await fs.writeFile(env.BEADIFY_BOARD_OUTPUT,JSON.stringify(report,null,2)+'\n');
   assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
   console.log(engine,width,'51x50 physical chart → 4 numbered boards; all limits agree onscreen and in exact PDF (advisor uses the same 29x29 peg assumption).');
  }finally{await c.close()}
 }finally{await b.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
