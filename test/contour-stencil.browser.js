/* global window, document, navigator */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {createHash}=require('node:crypto'),pw=require('playwright');
const {pdfPageStreams}=require('./pdf-structure.js');
const fixture=require('../tools/symmetric-assembly-photos.json').find(x=>x.id==='sunflower');
const e=process.env,engine=e.BEADIFY_ENGINE||'chromium',u=e.BEADIFY_URL,photo=e.BEADIFY_STENCIL_PHOTO;
const width=Number(e.BEADIFY_WIDTH||320),offline=e.BEADIFY_STENCIL_OFFLINE==='1',shots=e.BEADIFY_STENCIL_SHOTS;
const mono=e.BEADIFY_STENCIL_MONO==='1';
const phone=width===320,height=Number(e.BEADIFY_HEIGHT||(phone?568:900)),id=(p,k)=>p.locator('#'+k),hash=v=>createHash('sha256').update(v).digest('hex');
const state=p=>p.evaluate(()=>{
  const a=window.BeadifyApp;
  return {w:a.state.gridW,h:a.state.gridH,grid:[...a.state.result],history:a.undoStack.length,key:a.asmKey(),brand:a.state.brand,cap:a.state.maxColors,
    stock:a.stockArrayForPalette()};
});
const answer=p=>p.evaluate(()=>{
 const d=window.BeadifyApp._guardDraft;
 return {kind:d.kind,proof:{restored:d.answer.restored,prior:d.answer.prior,checked:d.answer.checked,
  touched:d.answer.touched,printedBoards:d.answer.boards},grid:[...d.answer.data],locked:[...d.locked]};
});
function counts(g,w,h){
 const x=Math.ceil(w/29),n=x*Math.ceil(h/29),out=Array.from({length:n},()=>new Map());
 for(let y=0;y<h;y++)for(let i=0;i<w;i++){
  const a=(y/29|0)*x+(i/29|0),c=g[y*w+i];
  assert.ok(c>=0);out[a].set(c,(out[a].get(c)||0)+1);
 }
 return out.map(b=>[...b].sort((a,b)=>a[0]-b[0]));
}
function legendPdf(p){
 return [...p.matchAll(/Td \((\d+)  ([A-Z][A-Z0-9-]*) x (\d+)\) Tj/g)].map(([,k,code,n])=>[+k,code,+n]);
}
async function pdf(p){
 if(mono){
  await id(p,'paperOptionsBtn').click();await id(p,'paperMono').check();
 }
 const [d]=await Promise.all([p.waitForEvent('download',{timeout:70000}),id(p,mono?'paperDownload':'boardsPdfBtn').click()]);
 if(mono){
  assert.match(d.suggestedFilename(),/-mono\.pdf$/);
  await id(p,'paperOverlay').waitFor({state:'hidden'});
 }
 return fs.readFile(await d.path());
}
async function build(p,preferences=false){
 await p.goto(u,{waitUntil:'domcontentloaded'});
 await id(p,'esUpload').waitFor();
 if(preferences){
  await id(p,'beginnerToggle').click();
  if(phone)await id(p,'mbControls').click();
  await p.locator('#maxColorsGrid [data-mc="24"]').click();
  if(phone)await p.keyboard.press('Escape');
 }
 const [file]=await Promise.all([p.waitForEvent('filechooser'),id(p,'esUpload').click()]);
 await file.setFiles(photo);await id(p,'sourceReady').waitFor();
 await p.locator('#boardPlanChoices [data-budget="4"]').click();
 await id(p,phone?'mbGenerate':'esGenerate').click();
 await id(p,'resultActions').waitFor({timeout:90000});
}
async function open(p){
 await id(p,'sourceCompareBtn').focus();await p.keyboard.press('Enter');await id(p,'sourceCompareOverlay').waitFor();
 assert.equal(await id(p,'guardContourCheck').isVisible(),false,'the alternate is never a primary action');
 await id(p,'guardSummary').click();await id(p,'guardContourCheck').waitFor();
}
async function propose(p){
 await id(p,'guardContourCheck').focus();await p.keyboard.press('Enter');
 await p.waitForFunction(()=>!document.querySelector('#guardActions').hidden||
  /图纸未改动/.test(document.querySelector('#guardStatus').textContent),null,{timeout:45000});
 assert.ok(await id(p,'guardApply').isVisible(),await id(p,'guardStatus').textContent());
 return answer(p);
}
async function assembly(p){
 await id(p,'assemblyBtn').click();await id(p,'assemblyOverlay').waitFor();
}
async function hop(p,board,row){
 const loc=()=>p.evaluate(()=>[window.BeadifyApp.asm.board,window.BeadifyApp.asm.row]);
 let pos=await loc();
 if(pos[0]!==board){
  if(!await id(p,'asmMapPanel').evaluate(n=>n.open))await id(p,'asmMapToggle').click();
  await p.locator('#asmMapPanel [data-board="'+(board+1)+'"]').click();
 }
 pos=await loc();
 for(let i=0;i<30&&pos[1]!==row;i++){
  if(pos[1]>row)await id(p,'asmPrev').click();
  else {await id(p,'asmNext').focus();await p.keyboard.press('ArrowRight');}
  pos=await loc();
 }
 assert.deepEqual(pos,[board,row]);
}
function physicalChanges(original,next){
 assert.deepEqual(counts(next.grid,original.w,original.h),counts(original.grid,original.w,original.h));
 assert.equal(next.kind,'contour');assert.ok(next.proof.restored>=2&&next.proof.checked>next.proof.restored);
 const changed=next.grid.flatMap((c,i)=>c!==original.grid[i]?[i]:[]);
 assert.equal(changed.length,next.proof.touched);
 const across=Math.ceil(original.w/29);
 const printed=[...new Set(changed.map(i=>Math.floor(i/original.w/29)*across+Math.floor((i%original.w)/29)+1))].sort((a,b)=>a-b);
 assert.deepEqual(next.proof.printedBoards,printed);
 assert.ok(changed.every(i=>!next.locked[i]));
 for(const i of changed)assert.ok(Math.floor(i/original.w)%29>=2);
 return changed;
}
async function run(){
 assert.equal(new URL(u).hostname,'127.0.0.1');
 assert.equal(hash(await fs.readFile(photo)),fixture.sha256);
 assert.ok(!offline||engine==='chromium');
 if(shots)await fs.mkdir(shots,{recursive:true});
 const b=await pw[engine].launch(engine==='chromium'?{executablePath:e.CHROMIUM_EXECUTABLE}:{});
 try{
  const c=await b.newContext({viewport:{width,height},hasTouch:phone,isMobile:phone&&engine!=='firefox',
   serviceWorkers:offline?'allow':'block',reducedMotion:'reduce',acceptDownloads:true});
  const a=await c.newPage(),err=[],outside=[];
  const listen=p=>{p.on('pageerror',v=>err.push(v.message));p.on('request',r=>{if(!r.url().startsWith(new URL(u).origin+'/')&&!r.url().startsWith('blob:'))outside.push(r.url());});};
  listen(a);
  try{
   await build(a,true);
   const original=await state(a),paper=await pdf(a);
   assert.deepEqual([original.w,original.h,original.cap,original.brand],[58,38,24,'mard']);
   if(offline){await a.waitForFunction(()=>navigator.serviceWorker.controller);await c.setOffline(true);}
   await open(a);
   const first=await propose(a),changed=physicalChanges(original,first);
   if(height<=400){
    await a.waitForFunction(()=>{
     const q=document.querySelector('#guardMark'),r=q.getBoundingClientRect(),sc=q.closest('.modal-body').getBoundingClientRect();
     return q===document.activeElement&&document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2)===q&&
      [q.closest('label'),document.querySelector('#guardCancel'),document.querySelector('#guardApply')].every(el=>{
       const box=el.getBoundingClientRect();
       return box.height>=44-.6&&box.top>=sc.top-.6&&box.bottom<=sc.bottom+.6;
      });
    },null,{timeout:5000}).catch(async e=>{
     const detail=await a.evaluate(()=>{
      const q=document.querySelector('#guardMark'),r=q.getBoundingClientRect(),bound=x=>[x.top,x.bottom,x.height];
      return {active:document.activeElement.id,hit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.id,check:bound(r),
       body:bound(q.closest('.modal-body').getBoundingClientRect()),scroll:q.closest('.modal-body').scrollTop,
       row:[q.closest('label'),document.querySelector('#guardCancel'),document.querySelector('#guardApply')].map(q=>bound(q.getBoundingClientRect()))};
     });
     throw Error(e.message+' '+JSON.stringify(detail));
    });
    const close=await a.locator('#sourceCompareClose').boundingBox();
    if(close)assert.ok(close.y>=0&&close.y+close.height<=height,'dialog close is still above the fold');
   }
   assert.deepEqual(await state(a),original,'search produces a reversible suggestion, not an edit');
   assert.equal(await id(a,'sourceCompareMetrics').isVisible(),false,'baseline-only measurements must not describe the pending chart');
   if(height===400){
    const visibleArt=await a.evaluate(()=>['sourceCompareImage','sourceComparePattern'].map(k=>{
     const art=document.getElementById(k),box=art.getBoundingClientRect(),scroll=art.closest('.modal-body').getBoundingClientRect();
     return box.top>=scroll.top-.6&&box.bottom<=scroll.bottom+.6;
    }));
    assert.deepEqual(visibleArt,[true,true],'the two actual images remain fully visible at 320×400 in the focused preview');
   }
   if(e.BEADIFY_STENCIL_TABS==='1'){
    const b=await c.newPage();listen(b);await build(b,false);assert.deepEqual(await state(b),original);
    const z=changed[0],across=Math.ceil(original.w/29),y=z/original.w|0,
     hit=(y/29|0)*across+(z%original.w/29|0),row=y%29;
    await assembly(b);await hop(b,hit,row);
    await id(b,'asmNext').click();await b.waitForFunction(()=>document.querySelector('#asmHint').textContent.includes('已确认 1 / '));
    await b.keyboard.press('Escape');
    await a.bringToFront();await id(a,'guardApply').focus();await a.keyboard.press('Enter');
    assert.match(await id(a,'guardStatus').textContent(),/拼搭记录有变化/);
    assert.equal(await id(a,'guardApply').isVisible(),false);
    await a.waitForFunction(()=>document.activeElement.id==='guardContourCheck');
    assert.deepEqual(await state(a),original);
    await a.keyboard.press('Escape');assert.deepEqual(await pdf(a),paper);
    await open(a);
    const replacement=await propose(a);physicalChanges(original,replacement);
    assert.ok(replacement.locked[z],'a newly confirmed row participates in the fresh proof');
    const start=(y*original.w)+29*(hit%across),end=Math.min((y+1)*original.w,start+29);
    assert.deepEqual(replacement.grid.slice(start,end),original.grid.slice(start,end));
    await b.close();
   }else{
    await id(a,'guardCancel').focus();await a.keyboard.press('Enter');
    await a.waitForFunction(()=>document.activeElement.id==='guardContourCheck');
    assert.deepEqual(await state(a),original);await a.keyboard.press('Escape');assert.deepEqual(await pdf(a),paper);
    await open(a);await propose(a);
   }
   const final=await answer(a);physicalChanges(original,final);
   assert.ok((await id(a,'guardStatus').textContent()).includes('重打第 '+final.proof.printedBoards.join('、')+' 板'));
   if(shots)await a.screenshot({path:path.join(shots,engine+(offline?'-offline':'')+(e.BEADIFY_STENCIL_TABS?'-tabs':'')+'-preview.png'),animations:'disabled'});
   await id(a,'guardApply').focus();await a.keyboard.press('Enter');
   assert.equal(await id(a,'guardContourCheck').isVisible(),false,'do not stack another speculative rewrite on an edited draft');
   assert.match(await id(a,'guardStatus').textContent(),/已应用/);
   assert.equal(await id(a,'sourceCompareMetrics').isVisible(),true);
   assert.equal(await id(a,'sourceComparePatternCaption').textContent(),'当前拼豆配色');
   await a.keyboard.press('Escape');
   const applied=await state(a);
   assert.deepEqual(applied.grid,final.grid);assert.equal(applied.history,original.history+1);assert.notEqual(applied.key,original.key);
   const revised=await pdf(a),aPages=pdfPageStreams(paper),bPages=pdfPageStreams(revised);
   assert.notDeepEqual(revised,paper);
   assert.equal(aPages.length,bPages.length);
   assert.deepEqual(aPages.map(legendPdf),bPages.map(legendPdf),'the actual printed materials remain exact per board');
   assert.equal(aPages[0],bPages[0],'whole-project material legend is unchanged');
   assert.deepEqual(aPages.flatMap((page,i)=>page!==bPages[i]?[i]:[]),final.proof.printedBoards,
    'print notice names the actual changed sheets exactly');
   let retainedNumberedCells=0;
   if(mono){
    const oldLegend=new Map(legendPdf(aPages[0]).map(([k,c])=>[k,c]));
    const newLegend=new Map(legendPdf(bPages[0]).map(([k,c])=>[k,c]));
    for(let i=1;i<aPages.length;i++)if(!final.proof.printedBoards.includes(i)){
     const retained=[...aPages[i].matchAll(/\bTm \((\d+)\) Tj/g)].map(([,k])=>+k);
     assert.ok(retained.length>0);
     for(const n of retained){
      assert.ok(oldLegend.has(n));assert.equal(oldLegend.get(n),newLegend.get(n));
     }
     retainedNumberedCells+=retained.length;
    }
    assert.equal(retainedNumberedCells,261);
   }
   if(shots){
    await fs.writeFile(path.join(shots,engine+'-before.pdf'),paper);
    await fs.writeFile(path.join(shots,engine+'-opt-in.pdf'),revised);
   }
   await id(a,'canvasWrap').focus();await a.keyboard.press('Control+z');
   assert.deepEqual(await state(a),original);assert.deepEqual(await pdf(a),paper);
   if(e.BEADIFY_STENCIL_MANUAL==='1'){
    if(!await id(a,'diagramTools').evaluate(q=>q.open))await id(a,'diagramToolsSummary').click();
    await id(a,'cellEditBtn').click();
    await id(a,'cellEditX').fill('1');await id(a,'cellEditX').press('Tab');
    await id(a,'cellEditY').fill('1');await id(a,'cellEditY').press('Tab');
    const v=original.grid.find(k=>k!==original.grid[0]);
    await id(a,'cellEditColor').selectOption(String(v));await id(a,'cellEditApply').click();
    await a.keyboard.press('Escape');assert.equal((await state(a)).grid[0],v);
    await id(a,'sourceCompareBtn').click();await id(a,'guardSummary').click();
    assert.equal(await id(a,'guardContourCheck').isVisible(),false,'do not touch hand-edited coordinates');
    assert.ok(await id(a,'guardCheck').isVisible(),'other existing explicit tools remain available');
    await a.keyboard.press('Escape');await id(a,'canvasWrap').focus();await a.keyboard.press('Control+z');
    assert.deepEqual(await state(a),original);assert.deepEqual(await pdf(a),paper);
    await open(a);await a.keyboard.press('Escape');
   }
   assert.deepEqual(err,[]);assert.deepEqual(outside,[]);
   console.log(JSON.stringify({engine,width,height,manualProtection:e.BEADIFY_STENCIL_MANUAL==='1',actualTransportOffline:offline,crossTabConfirmedRow:e.BEADIFY_STENCIL_TABS==='1',
    ...final.proof,mono,retainedNumberedCells,baselinePDF:hash(paper),approvedPDF:hash(revised),stockAndPrintedLegendExact:true,undoExact:true}));
  }finally{await c.close();}
 }finally{await b.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
