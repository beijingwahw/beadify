/* global window,document */
'use strict';
/* Two real same-origin tabs, real public image, confirmations via real controls. */
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),pw=require('playwright');
const {byId}=require('../public/js/brands.js');
const e=process.env,url=e.BEADIFY_URL||'http://127.0.0.1:3000/',engine=e.BEADIFY_MOTIF_ENGINE||'chromium';
const wantMatte=e.BEADIFY_MOTIF_MATTE==='1';
const photo=e.BEADIFY_MOTIF_PHOTO,width=+(e.BEADIFY_MOTIF_WIDTH||320),phone=width<600;
const btn=(p,k)=>p.locator('#'+k),store='beadify:assembly:v1';
const read=p=>p.evaluate(()=>{const a=window.BeadifyApp;return {grid:[...a.state.result],w:a.state.gridW,h:a.state.gridH,key:a.asmKey(),undo:a.undoStack.length}});
const done=(p,key)=>p.evaluate(([s,key])=>JSON.parse(window.localStorage.getItem(s)||'{}')[key]?.done||[],[store,key]);
const isMarked=(bits,b,r)=>!!((bits[b]||0)&(1<<r));
const count=(p,n)=>p.waitForFunction(n=>document.querySelector('#asmHint').textContent.includes('已确认 '+n+' / '),n);
const locate=async p=>p.evaluate(()=>({board:window.BeadifyApp.asm.board,row:window.BeadifyApp.asm.row}));
const labels=async p=>({board:Number((await btn(p,'asmBoardLabel').textContent()).match(/\d+/)[0])-1,row:Number((await btn(p,'asmRowLabel').textContent()).match(/\d+/)[0])-1});
async function download(p){
 const [f]=await Promise.all([p.waitForEvent('download'),btn(p,'boardsPdfBtn').click()]);
 const bytes=await fs.readFile(await f.path());assert.match(bytes.subarray(0,11).toString(),/^%PDF-/);return bytes;
}
async function generate(p){
 await p.bringToFront();await p.goto(url,{waitUntil:'domcontentloaded',timeout:45000});await btn(p,'fileInput').setInputFiles(photo);await btn(p,'sourceReady').waitFor();
 await p.locator('#boardPlanChoices [data-budget="4"]').click();await btn(p,phone?'mbGenerate':'esGenerate').click();
 await btn(p,'resultActions').waitFor({timeout:90000});
}
async function openAssembly(p){await btn(p,'assemblyBtn').click();await btn(p,'assemblyOverlay').waitFor()}
async function reveal(p){
 await btn(p,'sourceCompareBtn').click();await btn(p,'sourceCompareOverlay').waitFor();
 if(!await btn(p,'guardPanel').evaluate(x=>x.open))await btn(p,'guardSummary').click();
 await btn(p,'guardCheck').click();await btn(p,'guardApply').waitFor({timeout:25000});
 const answer=await p.evaluate(()=>{const d=window.BeadifyApp._guardDraft;return {motif:d.answer.motif,matte:!!d.answer.matte,grid:[...d.answer.data],locked:[...d.locked]}});
 assert.equal(answer.motif,true,'the cross-tab challenge exercises the guarded optional motif');
 assert.equal(answer.matte,wantMatte,'also verify the intended cutout or opaque route was exercised');
 return answer;
}
async function gotoRow(p,target){
 const start=await labels(p);
 if(start.board!==target.board){
  if(!await btn(p,'asmMapPanel').evaluate(x=>x.open))await btn(p,'asmMapToggle').click();
  await p.locator('#asmMapPanel [data-board="'+(target.board+1)+'"]').click();
 }
 let here=await labels(p);await btn(p,'asmNext').focus();
 for(let i=0;i<30&&here.board===target.board&&here.row!==target.row;i++){
  if(here.row>target.row)await btn(p,'asmPrev').click();
  else await p.keyboard.press('ArrowRight');
  await btn(p,'asmNext').focus();here=await labels(p);
 }
 assert.deepEqual(here,target,'real navigation reached the would-change assembly row without confirming another one');
 assert.deepEqual(await locate(p),target);
}
async function run(){
 assert.ok(photo,'pass the pinned original named photo fixture');
 const b=await pw[engine].launch(engine==='chromium'?{executablePath:e.CHROMIUM_EXECUTABLE||undefined}:{});
 try{
  const c=await b.newContext({viewport:{width,height:phone?568:900},isMobile:phone&&engine!=='firefox',hasTouch:phone,
   acceptDownloads:true,reducedMotion:'reduce',serviceWorkers:'block'});
  try{
   const codes=byId('mard').buildPalette(96,true).map(x=>x.code);
   await c.addInitScript(codes=>{
    if(window.localStorage.getItem('beadify:stock:v1')===null){
     window.localStorage.setItem('beadify:stock:v1',JSON.stringify({mard:Object.fromEntries(codes.map((s,i)=>[s,225+i%11*29]))}));
     window.localStorage.setItem('beadify:settings:v3',JSON.stringify({useStock:true,stockStrict:true,maxColors:24}));
    }
   },codes);
   const a=await c.newPage(),b=await c.newPage(),errors=[],extra=[];
   for(const p of [a,b]){
    p.on('pageerror',x=>errors.push(x.message));
    p.on('request',x=>{if(!x.url().startsWith(new URL(url).origin+'/')&&!x.url().startsWith('blob:'))extra.push(x.url())});
   }
   await generate(a);await generate(b);const original=await read(a);assert.deepEqual(await read(b),original);
   const paper=await download(a);assert.deepEqual(await download(b),paper);
   await openAssembly(a);await btn(a,'asmNext').click();await count(a,1);await a.keyboard.press('Escape');
   const first=await reveal(a),bpw=Math.ceil(original.w/29);
   const changed=original.grid.findIndex((v,i)=>v!==first.grid[i]);assert.ok(changed>=0&&first.locked.some(Boolean));
   const y=Math.floor(changed/original.w),x=changed%original.w;
   const target={board:Math.floor(y/29)*bpw+Math.floor(x/29),row:y%29};
   const start=(Math.floor(y/29)*29+target.row)*original.w+29*(target.board%bpw);
   const extent=Math.min(29,original.w-29*(target.board%bpw));
   assert.notDeepEqual(first.grid.slice(start,start+extent),original.grid.slice(start,start+extent));
   if(e.BEADIFY_MOTIF_PENDING==='1'){
    await a.keyboard.press('Escape');await openAssembly(a);await gotoRow(a,target);
    await a.evaluate(k=>{const original=window.Storage.prototype.setItem;
     window.Storage.prototype.setItem=function(key,value){if(key===k)throw Error('synthetic quota');return original.call(this,key,value)};
     window.__restoreBeadifyAssemblyStorage=()=>{window.Storage.prototype.setItem=original};
    },store);
    await btn(a,'asmNext').click();await count(a,2);
    assert.equal(isMarked(await done(b,original.key),target.board,target.row),false,'quota fixture keeps the row local to tab A');
    await a.keyboard.press('Escape');await btn(a,'sourceCompareBtn').click();
    if(!await btn(a,'guardPanel').evaluate(x=>x.open))await btn(a,'guardSummary').click();
    await btn(a,'guardCheck').click();
    await a.waitForFunction(()=>!document.querySelector('#guardActions').hidden||document.querySelector('#guardStatus').textContent.includes('尚未保存'));
    const guarded=await btn(a,'guardStatus').textContent();
    if(e.BEADIFY_MOTIF_QUOTA_BASELINE==='1'){
     const loose=await a.evaluate(()=>{const d=window.BeadifyApp._guardDraft;return {grid:[...d.answer.data],locked:[...d.locked]}});
     assert.ok(loose.locked.slice(start,start+extent).every(v=>v===0));
     assert.notDeepEqual(loose.grid.slice(start,start+extent),original.grid.slice(start,start+extent));
     console.log(`${engine} ${width} baseline: an actual local row marked confirmed but not saved after quota failure can move in the offered optional proposal.`);return;
    }
    assert.match(guarded,/本机拼搭进度尚未保存/,guarded);
    assert.equal(await btn(a,'guardApply').isVisible(),false);
    await a.keyboard.press('Escape');assert.deepEqual(await read(a),original);assert.deepEqual(await download(a),paper);
    await openAssembly(a);await count(a,2);
    await a.evaluate(()=>window.__restoreBeadifyAssemblyStorage());await btn(a,'asmPrev').click();
    assert.ok(isMarked(await done(b,original.key),target.board,target.row),'normal row navigation retries the pending saved confirmation');
    await a.keyboard.press('Escape');
    const protectedProposal=await reveal(a);assert.ok(protectedProposal.locked.slice(start,start+extent).every(Boolean));
    assert.deepEqual(protectedProposal.grid.slice(start,start+extent),original.grid.slice(start,start+extent));
    assert.deepEqual(errors,[]);assert.deepEqual(extra,[]);
    console.log(`${engine} ${width}: quota-blocked confirmed row was never eligible for a motif; the old PDF stayed exact, and a retried save let a fresh proposal lock it.`);return;
   }
   await openAssembly(b);await count(b,1);await gotoRow(b,target);
   assert.equal(isMarked(await done(b,original.key),target.board,target.row),false);
   await btn(b,'asmNext').click();await count(b,2);
   const marks=await done(b,original.key);assert.ok(isMarked(marks,target.board,target.row));
   await a.bringToFront();await btn(a,'guardApply').focus();await a.keyboard.press('Enter');
   assert.match(await btn(a,'guardStatus').textContent(),/拼搭记录有变化.*重新检查/);
   assert.equal(await btn(a,'guardApply').isVisible(),false);assert.deepEqual(await read(a),original);
   if(e.BEADIFY_MOTIF_STALE_FOCUS_BASELINE==='1'){
    const actual=await a.evaluate(()=>document.activeElement.id||document.activeElement.tagName);
    assert.notEqual(actual,'guardCheck');console.log(`${engine} ${width}: keyboard stopped on ${actual} when a stale proposal is refused`);
   }else{
    assert.equal(await a.evaluate(()=>document.activeElement.id),'guardCheck','keyboard returns to the immediately usable recompute control');
    await a.keyboard.press('Enter');await btn(a,'guardApply').waitFor({timeout:25000});
    assert.ok(await a.evaluate(([s,e])=>[...window.BeadifyApp._guardDraft.locked.slice(s,e)].every(Boolean),[start,start+extent]));
   }
   await a.keyboard.press('Escape');assert.deepEqual(await download(a),paper);
   await b.keyboard.press('Escape');assert.deepEqual(await download(b),paper);assert.deepEqual(await done(b,original.key),marks);

   const next=await reveal(a);
   assert.ok(next.locked.slice(start,start+extent).every(Boolean));
   assert.ok(original.grid.every((v,i)=>!next.locked[i]||next.grid[i]===v));
   await btn(a,'guardApply').click();await a.keyboard.press('Escape');const applied=await read(a);
   assert.notEqual(applied.key,original.key);assert.deepEqual(applied.grid,next.grid);
   assert.deepEqual(await done(a,applied.key),marks);assert.deepEqual(await done(b,original.key),marks);
   assert.notDeepEqual(await download(a),paper);
   await openAssembly(a);await count(a,2);await a.keyboard.press('Escape');
   await btn(a,'canvasWrap').focus();await a.keyboard.press('Control+z');
   assert.deepEqual(await read(a),original);assert.deepEqual(await download(a),paper);
   await openAssembly(a);await count(a,2);await a.keyboard.press('Escape');
   if(phone)await btn(a,'mbControls').click();await btn(a,'saveLocalBtn').click();
   await a.waitForFunction(()=>document.querySelector('#toast').textContent.includes('已保存到本地画廊'));
   await a.reload();await btn(a,'esRestore').click();await btn(a,'resultActions').waitFor();
   const restored=await read(a);assert.equal(restored.key,original.key);assert.deepEqual(restored.grid,original.grid);
   await openAssembly(a);await count(a,2);await gotoRow(a,target);
   assert.ok(await btn(a,'asmUnmark').isEnabled());await a.keyboard.press('Escape');
   assert.deepEqual(await download(a),paper);assert.deepEqual(await done(a,original.key),marks);
   assert.deepEqual(errors,[]);assert.deepEqual(extra,[]);
   console.log(`${engine} ${width}: tab B confirmed a would-change row (board ${target.board+1}, row ${target.row+1}); stale application rejected, fresh proposal locked both rows, applying/undoing and reload preserved exact expected cells, both confirmations and original PDF${e.BEADIFY_MOTIF_STALE_FOCUS_BASELINE==='1'?'':'; keyboard returned to recompute'}.`);
  }finally{await c.close()}
 }finally{await b.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
