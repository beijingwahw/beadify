'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto'),{performance}=require('node:perf_hooks');
const {loadPhoto}=require('./bench-craft.js');
const {referenceOf,measure}=require('./photo-bench-metrics.js');
const {physicalSingles}=require('./pair-contrast.js');
const {assemblyEffort}=require('./assembly-effort.js');
const {inventory}=require('./board-stock-swaps.js');
const {reconstruct}=require('../public/js/board-motif-reconstruction.js');
const {process:convert,pickSubset}=require('../public/js/pipeline.js');
const {largestGridWithinBoards}=require('../public/js/board-plan.js');
const {byId}=require('../public/js/brands.js');
const {buildPaletteCtx,createMatcher}=require('../public/js/colormath.js');
const {effectiveCtx,params}=require('../public/js/physical.js');
const {resampleLinear}=require('../public/js/resample.js');
const {optimizeGuarded}=require('../public/js/guarded-beads.js');
const {compareGuardedContours}=require('../public/js/guarded-contours.js');
const development=require('./symmetric-assembly-photos.json');
const pal=buildPaletteCtx(byId('mard').buildPalette(96,true)),eff=effectiveCtx(pal,params({}));
const select=createMatcher(eff.LAB,eff.C);
const coarse=process.env.BEADIFY_COARSE_MOTIFS==='1';
const q=v=>+v.toFixed(6),modes=coarse?['existingGuard','pairOnly','atomicMotifs','coarseMotifs']:['existingGuard','pairOnly','atomicMotifs'];
const median=xs=>{const a=[...xs].sort((x,y)=>x-y),m=a.length>>1;return q(a.length%2?a[m]:(a[m-1]+a[m])/2)};
const caps=Object.freeze({minSingles:3,minSinglesFraction:.1,nearDE:.12,farDE:.15,edgeF1:.025,severeDE:.30,severeEdge:.04});
function supply(base,used){
 const count=new Uint32Array(pal.LAB.length/3),stock=new Uint32Array(count.length);
 for(const i of base){assert.ok(i>=0);count[i]++}
 const smallest=used.slice().sort((a,b)=>count[a]-count[b]||a-b);
 for(const v of used)stock[v]=1+Math.floor(count[v]*.72);
 const target=Math.ceil(1.06*base.length),n=stock.reduce((sum,v)=>sum+v,0);
 for(let i=0;i<target-n;i++)stock[smallest[i%smallest.length]]++;
 return stock;
}
function settings(src,w,h,cap){
 return {src,gridW:w,gridH:h,pal,phys:true,maxColors:cap,mode:'perfect',metric:'hellwig',crown:true,adaptive:true,
   dither:'fs',clean:false,lutKey:'physical-motifs:mard-96'};
}
function stockRespect(grid,stock){
 const used=new Uint32Array(stock.length);
 for(const v of grid){assert.ok(v>=0&&v<stock.length,'exact occupied palette index');assert.ok(++used[v]<=stock[v],'exact capacity')}
 return [...used];
}
function result(before,after){
 const d=Object.fromEntries(['nearDE','farDE','edgeF1','physicalSingles','horizontalRuns','verticalRuns','rowColorGroups'].map(key=>[key,q(after[key]-before[key])]));
 const eligible=d.physicalSingles<=-Math.max(caps.minSingles,Math.ceil(before.physicalSingles*caps.minSinglesFraction));
 return {...d,qualified:eligible&&d.horizontalRuns<=0&&d.verticalRuns<=0&&d.nearDE<=caps.nearDE&&d.farDE<=caps.farDE&&d.edgeF1>=-caps.edgeF1,
  severe:d.nearDE>caps.severeDE||d.farDE>caps.severeDE||d.edgeF1<-caps.severeEdge};
}
function prepare(photo,w,h,cap){
 const src=resampleLinear(photo.rgba,photo.w,photo.h,w,h),opt=settings(src,w,h,cap),ref=referenceOf(src,w,h);
 const materials=Array.from(pickSubset(src,w,h,cap,eff.LAB,select)).sort((a,b)=>a-b);
 assert.ok(materials.length>=2&&materials.length<=cap);
 const from=convert(opt,materials).result,stock=supply(from,materials);
 const before=convert({...opt,stock:Array.from(stock)},materials).result;
 return {src,ref,before,stock,materials};
}
function main(){
 const folder=process.argv[2],out=process.argv[3],additional=process.argv[4];
 assert.ok(folder&&out,'usage: node tools/bench-board-motif-reconstruction.js FIXTURE_DIR OUT_DIR [FROZEN_MANIFEST]');
 const rows=additional?JSON.parse(fs.readFileSync(additional)):development;
 const photos=rows.map(row=>{
  const f=path.join(folder,row.file),sha=createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  assert.equal(sha,row.sha256,row.id);
  return {row,...loadPhoto(row.id,f)};
 });
 const records=[];
 for(const p of photos)for(const boardCap of [1,4])for(const colorCap of [12,24]){
  const {gridW:w,gridH:h,boards}=largestGridWithinBoards(p.w,p.h,boardCap,12,128);
  const {src,ref,before,stock,materials}=prepare(p,w,h,colorCap);
  const use=stockRespect(before,stock),counts=inventory(before,w,h),original=before.slice();
  const metrics=g=>({...measure(ref,g,eff,colorCap),...physicalSingles(g,w,h),...assemblyEffort(g,w,h)});
  const base=metrics(before),summary={photo:p.row.id,w,h,boards,boardCap,colorCap,stock:[...stock],materials,base,by:{}};
  for(const k of modes){
   let first;const solveMs=[];
   for(let i=0;i<3;i++){
    const start=performance.now();
    const next=k==='existingGuard'?optimizeGuarded(before,src,eff.LIN,w,h):
       reconstruct(before,src,eff.LIN,w,h,{stock,allowMotifs:k!=='pairOnly',coarseStructure:k==='coarseMotifs'});
    solveMs.push(q(performance.now()-start));
    if(first)assert.deepEqual(next,first,'deterministic output and audit');
    first=next;
   }
   if(k!=='existingGuard')assert.ok(first.grid,first.reason);
   const chart=first.grid||before;
   assert.deepEqual(original,before);
   assert.deepEqual(stockRespect(chart,stock),use);
   assert.deepEqual(inventory(chart,w,h),counts);
   const score=metrics(chart),deltas=result(base,score);
   if(k!=='existingGuard'){
    assert.equal(first.final.singles,score.physicalSingles);assert.equal(first.final.horizontalRuns,score.horizontalRuns);
    assert.equal(first.final.verticalRuns,score.verticalRuns);assert.ok(deltas.horizontalRuns<=0&&deltas.verticalRuns<=0&&deltas.physicalSingles<=0);
   }
   const verification=compareGuardedContours(src,before,chart,eff.LIN,w,h);
   const {grid:_ignored,...proof}=first;
   summary.by[k]={score,deltas,solveMs,proof,currentAppContourVeto:verification?.block??null};
   console.log([p.row.id,w+'x'+h,colorCap,k,deltas.qualified?'pass':'not-pass',deltas.severe?'severe':'ordinary',deltas.physicalSingles,deltas.edgeF1,proof.blocks||0].join('\t'));
  }
  records.push(summary);
 }
 const summary=Object.fromEntries(modes.map(k=>{
  const m=records.map(r=>r.by[k]),passing=records.filter(r=>r.by[k].deltas.qualified);
  return [k,{subjects:new Set(passing.map(r=>r.photo)).size,passing:passing.length,severe:m.filter(v=>v.deltas.severe).length,
   isolatedReductionMedian:median(m.map(v=>-v.deltas.physicalSingles)),horizontalReductionMedian:median(m.map(v=>-v.deltas.horizontalRuns)),
   verticalReductionMedian:median(m.map(v=>-v.deltas.verticalRuns)),worstEdgeDelta:Math.min(...m.map(v=>v.deltas.edgeF1)),
   worsenedHorizontal:m.filter(v=>v.deltas.horizontalRuns>0).length,worsenedVertical:m.filter(v=>v.deltas.verticalRuns>0).length,
   medianCandidateMs:median(m.map(v=>median(v.solveMs))),blocks:m.reduce((sum,v)=>sum+(v.proof.blocks||0),0)}];
 }));
 const mot=summary.atomicMotifs,pair=summary.pairOnly;
 const goal=additional?Math.ceil(records.length/2):12,subjects=additional?Math.min(4,rows.length):4;
 const stagePass=mot.passing>=goal&&mot.subjects>=subjects&&mot.severe===0&&
  (mot.passing-pair.passing>=2||mot.isolatedReductionMedian-pair.isolatedReductionMedian>=3);
 const coarseCases=coarse?records.filter(r=>r.by.atomicMotifs.deltas.severe):[];
 const coarsePass=coarse&&summary.coarseMotifs.passing>=Math.max(goal,mot.passing-3)&&summary.coarseMotifs.subjects>=subjects&&
  summary.coarseMotifs.severe===0&&coarseCases.every(r=>!r.by.coarseMotifs.deltas.severe);
 const report={node:process.version,fixtures:rows.map(({id,sha256})=>({id,sha256})),gate:{...caps,goal,subjects},summary,stagePass,...(coarse?{coarsePass}:null),records};
 fs.mkdirSync(out,{recursive:true});
 fs.writeFileSync(path.join(out,additional?(coarse?'coarse-motif-confirmation.json':'motif-confirmation.json'):(coarse?'coarse-motif-development.json':'motif-development.json')),JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify({goal,subjects,summary,stagePass,...(coarse?{coarsePass}:null)},null,2));
}
if(require.main===module)main();
module.exports={prepare,result,pal,eff};
