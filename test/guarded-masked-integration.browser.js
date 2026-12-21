'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const {performance}=require('node:perf_hooks');
const {compareGuardedContours:current}=require('../public/js/guarded-contours.js');
const {optimizeGuarded}=require('../public/js/guarded-beads.js');
const {inventory}=require('../tools/board-stock-swaps.js');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const before=process.env.BEADIFY_CONTOUR_PREVIOUS;
const photo=path.join(__dirname,'..','public','assets','sample-earth.jpg');
async function run(){
  assert.ok(before,'set BEADIFY_CONTOUR_PREVIOUS to the previous source checkout');
  const {compareGuardedContours:old}=require(path.resolve(before,'public/js/guarded-contours.js'));
  const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
  try{
    const c=await b.newContext({viewport:{width:320,height:568},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
    const p=await c.newPage(),errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    await p.goto(url);await p.locator('#esUpload').waitFor();
    const [pick]=await Promise.all([p.waitForEvent('filechooser'),p.locator('#esUpload').click()]);
    await pick.setFiles(photo);await p.locator('#sourceReady').waitFor();
    await p.locator('#boardPlanChoices [data-budget="9"]').click();
    await p.locator('#sourceExtraSummary').click();await p.locator('#esCutout').click();
    await p.locator('#cutoutAuto').click();await p.locator('#cutoutApply').click();
    await p.locator('#mbGenerate').click();await p.locator('#resultActions').waitFor({timeout:120000});
    const active=await p.evaluate(()=>{
      const a=window.BeadifyApp;
      return {data:[...a.state.result],src:[...a._srcGrid],lin:a._advPal().LIN,w:a.state.gridW,h:a.state.gridH};
    });
    const {w,h,lin,data}=active,src=new Uint8ClampedArray(active.src),grid=new Int32Array(data);
    assert.equal(w,87);assert.equal(h,87);
    const holes=data.filter(v=>v===-1).length;
    assert.ok(holes>=w*h*.2&&holes<=w*h*.4);
    const solved=optimizeGuarded(grid,src,lin,w,h);
    assert.ok(solved.grid);
    const report=current(src,grid,solved.grid,lin,w,h);
    assert.deepEqual(report,old(src,grid,solved.grid,lin,w,h));
    assert.ok(report&&!report.block);
    await p.waitForFunction(()=>!!navigator.serviceWorker.controller,null,{timeout:25000});
    await c.setOffline(true);
    await p.locator('#sourceCompareBtn').click();await p.locator('#guardSummary').click();await p.locator('#guardCheck').click();
    await p.locator('#guardApply').waitFor();
    const verified=await p.evaluate(()=>window.BeadifyApp._guardDraft.contour);
    assert.deepEqual(verified,report,'actual offline UI score matches both independent executions');
    await p.locator('#guardApply').click();
    const after=await p.evaluate(()=>[...window.BeadifyApp.state.result]);
    assert.deepEqual(after,[...solved.grid]);
    assert.ok(after.every((v,i)=>(v<0)===(data[i]<0)));
    assert.deepEqual(inventory(after,w,h),inventory(grid,w,h));
    assert.deepEqual(errors,[]);
    const rounds=[[],[]],fns=[old,current];
    for(let i=0;i<12;i++)for(const f of fns)f(src,grid,solved.grid,lin,w,h);
    for(let i=0;i<120;i++)for(const k of (i%2?[1,0]:[0,1])){
      const t=performance.now();fns[k](src,grid,solved.grid,lin,w,h);rounds[k].push(performance.now()-t);
    }
    const counts=rounds.map(r=>r.sort((a,b)=>a-b)).map(r=>[(r[59]+r[60])/2,r[113]]);
    console.log('Real '+w+'x'+h+' NASA cutout used offline, '+holes+' empty positions unchanged, exact chart and material proof, signed edges '+report.before.toFixed(5)+' → '+report.after.toFixed(5)+'. Same-score local compute p50/p95 ms '+JSON.stringify(counts));
  }finally{await b.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
