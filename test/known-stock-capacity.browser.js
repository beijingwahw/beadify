'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),pw=require('playwright');
const {createHash}=require('node:crypto'),{byId}=require('../public/js/brands.js');
const e=process.env,engine=e.BEADIFY_CAP_ENGINE||'chromium',baseline=e.BEADIFY_CAP_BASELINE==='1';
const w=+(e.BEADIFY_CAP_WIDTH||320),phone=w===320,situation=e.BEADIFY_CAP_CASE||'impossible';
const URL=e.BEADIFY_URL||'http://127.0.0.1:3000/',kind=(p,n)=>p.locator('#'+n);
const file=path.join(__dirname,'..','public','assets','sample-earth.jpg'),code=byId('mard').buildPalette(96,true).map(v=>v.code);
const sha=x=>createHash('sha256').update(x).digest('hex');
(async()=>{
 const full=situation==='unknown'?[]:situation==='impossible'?code.map(()=>96):
   JSON.parse(await fs.readFile(e.BEADIFY_CAP_PUBLIC_REPORT,'utf8')).cases.find(x=>x.photo==='earth'&&x.boardCap===1&&x.k===8).stock;
 const seed=Object.fromEntries(full.map((v,i)=>[code[i],v]));
 const b=await pw[engine].launch(engine==='chromium'?{executablePath:e.CHROMIUM_EXECUTABLE||undefined}:{});
 try{
  const c=await b.newContext({viewport:{width:w,height:phone?568:900},isMobile:phone&&engine!=='firefox',hasTouch:phone,
    acceptDownloads:true,reducedMotion:'reduce',serviceWorkers:'block'});
  try{
   await c.addInitScript(({stock,strict})=>{
    window.localStorage.setItem('beadify:stock:v1',JSON.stringify({mard:stock}));
    window.localStorage.setItem('beadify:settings:v3',JSON.stringify({useStock:true,stockStrict:strict,maxColors:8}));
   },{stock:seed,strict:situation!=='unknown'});
   const p=await c.newPage(),errors=[],extra=[];
   p.on('pageerror',err=>errors.push(err.message));
   p.on('request',r=>{if(!r.url().startsWith(new globalThis.URL(URL).origin+'/')&&!r.url().startsWith('blob:'))extra.push(r.url())});
   await p.goto(URL,{waitUntil:'domcontentloaded'});
   const[pick]=await Promise.all([p.waitForEvent('filechooser'),kind(p,'esUpload').click()]);await pick.setFiles(file);
   await kind(p,'sourceReady').waitFor();
   await p.locator('#boardPlanChoices [data-budget="1"]').click();
   await kind(p,phone?'mbGenerate':'esGenerate').click();await kind(p,'resultActions').waitFor({timeout:45000});
   const notice=kind(p,'stockFitSummary');await notice.waitFor();
   const text=await notice.textContent();
   assert.match(text,situation==='unknown'?/841 颗的库存未录入/:/按当前库存缺 \d+ 颗/);
   if(baseline||situation==='unknown')assert.doesNotMatch(text,/限.{0,4}色|单靠换色|凑齐数量/);
   else if(situation==='impossible')assert.match(text,/缺 73 颗.*限 8 色，换色也不会减少缺料量。/);
   else assert.match(text,/缺 676 颗.*限 8 色，另选色号可以凑齐数量，但不保证照片效果。/);
   const snapshots=await p.evaluate(()=>{
    const a=window.BeadifyApp;return {grid:[...a.state.result],paint:a.state.srcName,
       stock:window.localStorage.getItem('beadify:stock:v1'),beads:a.getColorCounts().reduce((n,e)=>n+e[1],0)};
   });
   assert.equal(snapshots.beads,841);
   const[d]=await Promise.all([p.waitForEvent('download'),kind(p,'boardsPdfBtn').click()]);
   const bytes=await fs.readFile(await d.path());assert.match(bytes.subarray(0,12).toString(),/^%PDF-/);
   const result={engine,w,situation,grid:sha(Buffer.from(snapshots.grid)),paper:sha(bytes),stock:snapshots.stock};
   if(e.BEADIFY_CAP_REFERENCE)assert.deepEqual(result,JSON.parse(await fs.readFile(e.BEADIFY_CAP_REFERENCE,'utf8')));
   if(e.BEADIFY_CAP_OUT)await fs.writeFile(e.BEADIFY_CAP_OUT+'.json',JSON.stringify(result,null,2));
   if(!baseline&&situation==='impossible'){
    await kind(p,'diagramToolsSummary').click();await kind(p,'cellEditBtn').click();
    await kind(p,'cellEditColor').selectOption('-1');await kind(p,'cellEditApply').click();
    await p.keyboard.press('Escape');
    await p.waitForFunction(()=>{
     const a=window.BeadifyApp,text=document.querySelector('#stockFitSummary').textContent;
     if(a.getColorCounts().reduce((n,e)=>n+e[1],0)!==840)return false;
     return text.includes('重新配色也至少缺 72 颗')||
       /按当前库存缺 72 颗.*换色也不会减少缺料量/.test(text);
    });
    await kind(p,'canvasWrap').focus();await p.keyboard.press('Control+z');
    await p.waitForFunction(()=>document.querySelector('#stockFitSummary').textContent.includes('缺 73 颗')&&document.querySelector('#stockFitSummary').textContent.includes('不会减少缺料量'));
    const[undo]=await Promise.all([p.waitForEvent('download'),kind(p,'boardsPdfBtn').click()]);
    assert.deepEqual(await fs.readFile(await undo.path()),bytes,'one deleted peg and Undo restore exact paper and stock lower bound');
   }
   assert.deepEqual(errors,[]);assert.deepEqual(extra,[]);
   console.log(engine,w,situation,text);
  }finally{await c.close()}
 }finally{await b.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
