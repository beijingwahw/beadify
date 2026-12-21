'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto'),{performance}=require('node:perf_hooks');
const {certify,chooseMaterialReserve}=require('./capacity-aware-palette-core.js');
const {loadPhoto}=require('./bench-craft.js'),{referenceOf,measure}=require('./photo-bench-metrics.js');
const {physicalSingles}=require('./pair-contrast.js');
const {process:convert,pickSubset}=require('../public/js/pipeline.js');
const {buildPaletteCtx,createMatcher}=require('../public/js/colormath.js');
const {effectiveCtx,params}=require('../public/js/physical.js');
const {largestGridWithinBoards}=require('../public/js/board-plan.js');
const {byId}=require('../public/js/brands.js');
const {resampleLinear}=require('../public/js/resample.js');
const photos=require('./workshop-photos.json');
const pal=buildPaletteCtx(byId('mard').buildPalette(96,true)),eff=effectiveCtx(pal,params({})),select=createMatcher(eff.LAB,eff.C);
const P=pal.RGB.length,q=v=>+v.toFixed(6);
const cases=[];
const folder=process.argv[2],out=process.argv[3];
assert.ok(folder&&out,'usage: node tools/bench-capacity-aware-palette-core.js PHOTO_DIR OUT_DIR');
let affected=0,repaired=0,better=0,severe=0,normal=0,notFeasible=0;
function variant(options,bins,colors){
 const s=performance.now(),p=convert({...options,stock:bins},colors);
 const took=performance.now()-s,used=new Uint32Array(P);
 for(const v of p.result){assert.ok(v>=0&&v<P,'all real opaque source pegs occupy physical color');used[v]++}
 const missing=used.reduce((sum,v,i)=>sum+Math.max(0,v-bins[i]),0);
 assert.equal(p.out,missing,'actual chosen stock shortage is independently counted');
 assert.ok(used.filter(Boolean).length<=options.maxColors,'exact original color cap');
 return {result:p.result,missing,took:q(took),use:Array.from(used).map((n,i)=>[i,n]).filter(v=>v[1])};
}
for(const fixture of photos){
 const file=fixture.repoFile?path.join(__dirname,'..',fixture.repoFile):path.join(folder,fixture.file);
 assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'),fixture.sha256);
 const photo=loadPhoto(fixture.id,file);
 for(const boardCap of [1,4])for(const k of [8,12]){
  const {gridW:w,gridH:h,boards}=largestGridWithinBoards(photo.w,photo.h,boardCap,12,128),src=resampleLinear(photo.rgba,photo.w,photo.h,w,h);
  const ref=referenceOf(src,w,h),score=g=>({...measure(ref,g,eff,k),...physicalSingles(g,w,h)});
  const opt={src,gridW:w,gridH:h,maxColors:k,pal,phys:true,metric:'hellwig',crown:true,adaptive:true,mode:'perfect',dither:'fs',
    lutKey:'physical-capacity-reserve:mard-96'};
  const unrestricted=Array.from(pickSubset(src,w,h,k,eff.LAB,select)),nominal=convert(opt,unrestricted),needed=nominal.result.length;
  const uses=new Uint32Array(P);for(const v of nominal.result)uses[v]++;
  const healthy=Array.from(uses,v=>v?Math.ceil(v*1.08)+2:0);
  // Only selectable named stock is certified; infeasibility uses an exact
  // budget-limited upper bound even though the sum of all material can suffice.
  const allowed=cap=>i=>cap[i]>0;
  const held=Array.from(pickSubset(src,w,h,k,eff.LAB,select,allowed(healthy)));
  const present=chooseMaterialReserve(src,eff.LAB,healthy,k,held);
  assert.equal(present.reason,'already-feasible');normal++;
  const tooFew=Array(P).fill(Math.floor((needed-1)/k));
  const no=certify(needed,tooFew,k,unrestricted);
  assert.equal(no.reason,'infeasible');assert.equal(no.missing,needed-no.bound);notFeasible++;
  const set=new Set(unrestricted),stock=Array.from(uses,v=>v?Math.max(1,Math.floor(v*.2)):0);
  let seed=907+boardCap*997+k*137+fixture.id.split('').reduce((n,c)=>n+c.charCodeAt(0),0);
  const order=Array.from(stock.keys()).filter(i=>!set.has(i)).map(i=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return {i,seed}});
  order.sort((a,b)=>a.seed-b.seed||a.i-b.i);
  for(const {i} of order.slice(0,k))stock[i]=Math.ceil(needed*1.10/k);
  const prior=Array.from(pickSubset(src,w,h,k,eff.LAB,select,allowed(stock)));
  const base=variant(opt,stock);
  const actual=variant(opt,stock,prior);
  assert.deepEqual(actual.result,base.result);
  const start=performance.now(),reserve=chooseMaterialReserve(src,eff.LAB,stock,k,prior),searchMs=q(performance.now()-start);
  const row={photo:fixture.id,w,h,boards,boardCap,k,needed,proof:reserve,searchMs,base:{...score(base.result),missing:base.missing},stock,prior};
  if(base.missing===0){
    assert.equal(reserve.reason,'already-feasible');assert.equal(actual.missing,0);
  }else{
    affected++;
    assert.equal(reserve.reason,'reserve-feasible');
    const top=variant(opt,stock,reserve.initial),proposed=variant(opt,stock,reserve.colors);
    assert.equal(top.missing,0);assert.equal(proposed.missing,0);
    repaired++;
    const a=row.top={...score(top.result),uses:top.use,missing:top.missing},b=row.ranked={...score(proposed.result),uses:proposed.use,missing:proposed.missing};
    row.topComparedWithRanked={near:q(b.nearDE-a.nearDE),far:q(b.farDE-a.farDE),edge:q(b.edgeF1-a.edgeF1),singles:b.physicalSingles-a.physicalSingles};
    row.rankedComparedWithShortage={near:q(b.nearDE-row.base.nearDE),far:q(b.farDE-row.base.farDE),edge:q(b.edgeF1-row.base.edgeF1),singles:b.physicalSingles-row.base.physicalSingles};
    const d=row.topComparedWithRanked;
    if(d.near<-.05&&d.far<-.05)better++;
    if(d.near>.30||d.far>.30||d.edge<-.04||d.singles>Math.max(3,a.physicalSingles*.15))severe++;
  }
  console.log([row.photo,w+'x'+h,k,base.missing,reserve.reason,reserve.changes??0,JSON.stringify(row.topComparedWithRanked??null)].join('\t'));
  cases.push(row);
 }
}
const summary={affected,repaired,better,severe,normal,notFeasible};
fs.mkdirSync(out,{recursive:true});
fs.writeFileSync(path.join(out,'capacity-aware-reserve.json'),JSON.stringify({fixtures:photos.map(({id,sha256})=>({id,sha256})),summary,cases},null,2)+'\n');
console.log(JSON.stringify(summary));
