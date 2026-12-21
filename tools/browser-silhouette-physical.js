/* global window, document */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),{createHash}=require('node:crypto'),pw=require('playwright');
const e=process.env,base=e.BEADIFY_URL,engine=e.BEADIFY_SILHOUETTE_ENGINE||'chromium',baseline=e.BEADIFY_SILHOUETTE_BASELINE==='1';
const width=+(e.BEADIFY_SILHOUETTE_WIDTH||320),mobile=width<600;
assert.equal(new URL(base).hostname,'127.0.0.1');
const k=(p,id)=>p.locator('#'+id),sha=v=>createHash('sha256').update(v).digest('hex');
const store='beadify:assembly:v1';
const marks=(p,key)=>p.evaluate(({name,key})=>JSON.parse(window.localStorage.getItem(name)||'{}')[key]?.done||[],{name:store,key});
const isMarked=(m,b,r)=>!!((m[b]||0)&(1<<r));
const haveCount=(p,n)=>p.waitForFunction(n=>document.getElementById('asmHint').textContent.includes('已确认 '+n+' / '),n);
const inspect=p=>p.evaluate(()=>{
 const a=window.BeadifyApp,s=a.state;
 return {h:s.gridH,w:s.gridW,grid:[...s.result],key:a.asmKey(),old:a.photoResultIsOld(),paired:!a.el.sourceCompareOverlay.hidden,
  undo:a.undoStack.length,active:document.activeElement?.id||''};
});
async function download(p){
 const [f]=await Promise.all([p.waitForEvent('download'),k(p,'boardsPdfBtn').click()]);
 const bytes=await fs.readFile(await f.path());
 assert.match(bytes.subarray(0,8).toString(),/^%PDF-/);return sha(bytes);
}
async function openPhoto(p,buffer){
 // The maker is switching tabs for this physical step. Some real browser
 // engines postpone module work in a background page.
 await p.bringToFront();
 await p.goto(base,{waitUntil:'commit',timeout:65000});
 await p.waitForFunction(()=>window.BeadifyApp?.el?.fileInput,{}, {timeout:65000});
 await k(p,'fileInput').setInputFiles({buffer,mimeType:'image/jpeg',name:'Public NASA ISS.jpg'});
 await k(p,'sourceReady').waitFor();
 await k(p,'sourceExtraSummary').click();
 await k(p,'esCutout').click();
 await k(p,'cutoutAuto').click();
 await k(p,'cutoutApply').click();
 await k(p,mobile?'mbGenerate':'esGenerate').click();
 await k(p,'resultActions').waitFor({timeout:65000});
}
async function openCompare(p){
 await k(p,'sourceCompareBtn').click();await k(p,'sourceCompareOverlay').waitFor();
}
async function draft(p){
 await k(p,'silhouetteCheck').click();
 await k(p,'silhouetteApply').waitFor({timeout:10000});
 return p.evaluate(()=>{const d=window.BeadifyApp._silhouetteDraft;return [...d.answer.grid]});
}
async function openAssembly(p){await k(p,'assemblyBtn').click();await k(p,'assemblyOverlay').waitFor()}
async function go(p,target){
 const where=()=>p.evaluate(()=>{const a=window.BeadifyApp.asm;return {board:a.board,row:a.row}});
 let q=await where();
 if(q.board!==target.board){
  const map=k(p,'asmMapPanel');
  if(!await map.evaluate(x=>x.open))await k(p,'asmMapToggle').click();
  await map.locator('[data-board="'+(target.board+1)+'"]').click();
 }
 for(let n=0;n<31;n++){
  q=await where();if(q.board!==target.board||q.row===target.row)break;
  if(q.row>target.row)await k(p,'asmPrev').click();
  else{await k(p,'asmNext').focus();await p.keyboard.press('ArrowRight')}
 }
 assert.deepEqual(await where(),target,'actual keyboard and board map reached intended row');
}
function physical(grid,w,h){
 const out=[];
 const count=Math.ceil(w/29);
 for(let y=0;y<h;y++)for(let c=0;c<count;c++){
  const at=y*w+c*29,len=Math.min(29,w-c*29);
  if(grid.slice(at,at+len).some(v=>v>=0))out.push({board:Math.floor(y/29)*count+c,row:y%29,at,len});
 }
 return out;
}
function applyFromKeyboard(p){return k(p,'silhouetteApply').press('Enter')}
function data({h,w,grid,key,old,undo}){return {h,w,grid,key,old,undo}}
async function exercise(b,bytes,conflict){
 const c=await b.newContext({viewport:{width,height:mobile?568:900},isMobile:mobile&&engine!=='firefox',hasTouch:mobile,
  acceptDownloads:true,reducedMotion:'reduce',serviceWorkers:'block'});
 try{
  const a=await c.newPage(),b=await c.newPage(),errors=[],outside=[];
  for(const p of [a,b]){
   p.on('pageerror',e=>errors.push(e.message));
   p.on('request',r=>{if(!r.url().startsWith(new URL(base).origin+'/')&&!/^(?:blob:|data:)/.test(r.url()))outside.push(r.url())});
  }
  await openPhoto(a,bytes);const old=await inspect(a);
  assert.deepEqual([old.w,old.h,old.old],[48,48,false]);
  const paper=await download(a);
  await openCompare(a);
  const candidate=await draft(a);
  assert.equal(candidate.filter((v,i)=>v!==old.grid[i]).length,2,'actual NASA image gives a nontrivial two-peg edit');
  const rows=physical(old.grid,old.w,old.h),eligible=rows.filter(x=>old.grid.slice(x.at,x.at+x.len).some((v,i)=>v!==candidate[x.at+i])===conflict);
  const r=eligible[0];
  assert.ok(r);const target={board:r.board,row:r.row};
  if(e.BEADIFY_SILHOUETTE_QUOTA==='1'){
   await a.keyboard.press('Escape');await openAssembly(a);await go(a,target);
   await a.evaluate(name=>{
    const method=window.Storage.prototype.setItem;
    window.Storage.prototype.setItem=function(k,v){
     if(k===name)throw Error('disposable quota fixture');
     return method.call(this,k,v);
    };
   },store);
   await k(a,'asmNext').click();await haveCount(a,1);
   assert.equal(isMarked(await marks(a,old.key),r.board,r.row),false,'confirmation is still pending in this real tab');
   await a.keyboard.press('Escape');await openCompare(a);await k(a,'silhouetteCheck').click();
   await a.waitForFunction(()=>document.getElementById('silhouetteStatus').textContent.includes('尚未保存'));
   assert.equal(await k(a,'silhouetteApply').isVisible(),false);
   await a.keyboard.press('Escape');assert.deepEqual(data(await inspect(a)),data(old));assert.equal(await download(a),paper);
   assert.deepEqual(outside,[]);assert.deepEqual(errors,[]);
   console.log(engine,width,'an actual locally unpersisted physical row also guards the exact old chart and PDF');
   return;
  }
  let separate=null;
  if(e.BEADIFY_SILHOUETTE_SEPARATE==='1'){
   assert.equal(conflict,false);
   const cPage=await c.newPage();
   await openPhoto(cPage,bytes);await openCompare(cPage);assert.deepEqual(await draft(cPage),candidate);
   await applyFromKeyboard(cPage);await cPage.keyboard.press('Escape');
   const own=await inspect(cPage);assert.deepEqual(own.grid,candidate);assert.notEqual(own.key,old.key);
   assert.ok(!(await marks(cPage,own.key)).some(Boolean));
   const kept=eligible.find(x=>x.board!==r.board||x.row!==r.row);assert.ok(kept);
   await openAssembly(cPage);await go(cPage,{board:kept.board,row:kept.row});
   await k(cPage,'asmNext').click();await haveCount(cPage,1);
   separate=await marks(cPage,own.key);assert.ok(isMarked(separate,kept.board,kept.row));
   await cPage.close();
  }
  await openPhoto(b,bytes);
  assert.deepEqual(data(await inspect(b)),data(old));
  await openAssembly(b);await go(b,target);await k(b,'asmNext').click();await haveCount(b,1);
  const confirmed=await marks(b,old.key);assert.ok(isMarked(confirmed,r.board,r.row));
  await b.keyboard.press('Escape');
  await a.bringToFront();
  if(!conflict){
   await k(a,'silhouetteCancel').click();assert.deepEqual(await draft(a),candidate);
  }
  await applyFromKeyboard(a);
  const final=await inspect(a);
  if(baseline){
   assert.deepEqual(final.grid,candidate,'baseline actually applies the proposed two changed pegs');
   assert.equal(final.old,true,'baseline also incorrectly detaches the unchanged source photo revision');
   assert.notEqual(final.key,old.key);
   assert.equal(isMarked(await marks(a,final.key),r.board,r.row),false,'baseline has no confirmation in changed chart');
   assert.notEqual(await download(a),paper);
  }else if(conflict){
   assert.deepEqual(data(final),data(old),'old mark and contents must stay exact after a stale apply');
   assert.match(await k(a,'silhouetteStatus').textContent(),/拼搭记录有变化.*重新检查/);
   assert.equal(final.active,'silhouetteCheck','focus must go directly to recheck');
   assert.equal(await k(a,'silhouetteApply').isVisible(),false);
   await k(a,'silhouetteCheck').press('Enter');
   await a.waitForFunction(()=>document.getElementById('silhouetteStatus').textContent.includes('已确认'));
   assert.equal(await k(a,'silhouetteApply').isVisible(),false,'fresh checks never suggest moving a confirmed row');
   await a.keyboard.press('Escape');await k(a,'sourceCompareOverlay').waitFor({state:'hidden'});
   assert.equal(await download(a),paper);
  }else{
   assert.deepEqual(final.grid,candidate);
   assert.equal(final.old,false);assert.equal(final.paired,true);assert.equal(final.active,'silhouetteCheck');
   if(separate){
    assert.deepEqual(await marks(a,final.key),separate,'a matching new chart keeps its own independently confirmed record');
    assert.match(await k(a,'silhouetteStatus').textContent(),/已有自己的拼搭记录/);
   }else assert.ok(isMarked(await marks(a,final.key),r.board,r.row),'a preserved physical row carries its real mark');
   await a.keyboard.press('Escape');await k(a,'sourceCompareOverlay').waitFor({state:'hidden'});
   assert.notEqual(await download(a),paper);
   await openAssembly(a);await haveCount(a,1);await a.keyboard.press('Escape');
   await k(a,'canvasWrap').focus();await a.keyboard.press('Control+z');
   assert.deepEqual(data(await inspect(a)),data(old));assert.equal(await download(a),paper);
   assert.ok(isMarked(await marks(a,old.key),r.board,r.row));
   if(separate)assert.deepEqual(await marks(a,final.key),separate,'undo never erases the independently assembled chart');
   if(mobile)await k(a,'mbControls').click();
   await k(a,'saveLocalBtn').click();
   await a.getByText('已保存到本地画廊',{exact:true}).waitFor();
   await a.reload({waitUntil:'domcontentloaded'});await k(a,'esRestore').click();await k(a,'resultActions').waitFor();
   assert.equal((await inspect(a)).key,old.key);
   await openAssembly(a);await haveCount(a,1);await a.keyboard.press('Escape');
   assert.equal(await download(a),paper,'reload preserves the verified original paper');
  }
  assert.ok(isMarked(await marks(b,old.key),r.board,r.row));
  assert.deepEqual(await download(b),paper);
  assert.deepEqual(outside,[]);assert.deepEqual(errors,[]);
  console.log(JSON.stringify({engine,width,baseline,conflict,separate:!!separate,target:{board:r.board+1,row:r.row+1},prior:old.key,after:final.key,
   pairingLost:final.old,exactPriorPdf:paper,cellsChanged:final.grid.filter((v,i)=>v!==old.grid[i]).length}));
 }finally{await c.close()}
}
(async()=>{
 const bytes=await fs.readFile(e.BEADIFY_SILHOUETTE_PHOTO);
 assert.equal(sha(bytes),'5273a2d6bf17333d175cb16a3eba357a89e6fce8a385e9befe37aad9023ff9a3');
 const b=await pw[engine].launch(engine==='chromium'?{executablePath:e.CHROMIUM_EXECUTABLE||undefined}:{});
 const mode=e.BEADIFY_SILHOUETTE_CASE;
 assert.ok(mode===undefined||mode==='conflict'||mode==='safe');
 try{for(const t of e.BEADIFY_SILHOUETTE_QUOTA==='1'||mode==='conflict'?[true]:
   e.BEADIFY_SILHOUETTE_SEPARATE==='1'||mode==='safe'?[false]:[true,false])await exercise(b,bytes,t)}
 finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
