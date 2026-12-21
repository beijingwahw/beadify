'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {performance}=require('node:perf_hooks');
const {largestGridWithinBoards}=require('../public/js/board-plan.js');
const {resampleLinear}=require('../public/js/resample.js');
const {byId}=require('../public/js/brands.js');
const {buildPaletteCtx}=require('../public/js/colormath.js');
const PH=require('../public/js/physical.js');
const {referenceOf,measure}=require('./photo-bench-metrics.js');
const {cases,solve,photograph,synthetic,analytic}=require('./bench-coherent-subcell.js');
const {steer}=require('./steered-subcell-ridges.js');
const source=require('./symmetric-assembly-photos.json');
const pal=buildPaletteCtx(byId('mard').buildPalette(96,true)),effective=PH.effectiveCtx(pal,PH.params({}));
const names=['area','coherent','ungated','steered'];
const q=x=>+x.toFixed(6);
const med=xs=>{const a=[...xs].sort((x,y)=>x-y),m=Math.floor(a.length/2);return (a[m]+a[Math.floor((a.length-1)/2)])/2};
const phase=[.15,.42,.71],dev=[0,.5,-.65,'vertical'],fresh=[.25,-1,1,2];
function safety(){
 const w=10,h=10,s=10,sw=w*s,sh=h*s;
 const controls=['flat','isolated','step-x','step-y','step-x-off-phase','step-y-off-phase','alpha'];
 for(const kind of controls){
  const data=new Uint8ClampedArray(sw*sh*4);
  for(let y=0;y<sh;y++)for(let x=0;x<sw;x++){
   const color=kind==='isolated'&&x>=50&&x<54&&y>=50&&y<54?0:
    kind.startsWith('step-x')&&x<(kind.endsWith('phase')?53:50)?32:
    kind.startsWith('step-y')&&y<(kind.endsWith('phase')?53:50)?32:198;
   data.set([color,color,color,kind==='alpha'&&x<33?0:255],(y*sw+x)*4);
  }
  const base=resampleLinear(data,sw,sh,w,h),z=steer(data,sw,sh,w,h,base);
  assert.deepEqual(z.data,base,kind+': should not boost long edges, unsupported impulses, or alpha boundaries');
 }
 return controls;
}
function variants(input,w,h){
 const old=cases(input,w,h),t=performance.now();
 const {data,altered:changed,weak,ambiguous}=steer(input.rgba,input.sw,input.sh,w,h,old.area.data);
 const sampleMs=q(performance.now()-t+old.area.sampleMs);
 assert.ok(data.every((x,i)=>i%4!==3||x===old.area.data[i]),'exact alpha evidence preserved');
 return {...old,steered:{data,altered:changed,weak,ambiguous,sampleMs}};
}
function main(){
 const folder=process.argv[2],dest=process.argv[3];
 if(!folder||!dest)throw new Error('usage: node tools/bench-steered-subcell.js HASH_PINNED_PHOTOS OUTPUT_DIR');
 const controls=safety(),lines=[],photos=[],visual=[];
 for(const axis of [...dev,...fresh])for(const off of phase)for(const light of [false,true]){
  const pic=synthetic(axis,off,light),{w,h}=pic,s=variants(pic,w,h),all={};
  for(const name of names){const x=s[name],o=solve(x.data,w,h,12);all[name]={...analytic(pic,o.result),changed:x.altered??null,sampleMs:x.sampleMs,matchMs:o.solveMs}}
  lines.push({id:pic.id,axis,off,light,holdout:fresh.includes(axis),all});
 }
 for(const f of source){
  const p=photograph(f,folder);
  for(const boardCap of [1,4])for(const colorCap of [12,24]){
   const {gridW:w,gridH:h,boards}=largestGridWithinBoards(p.sw,p.sh,boardCap,12,128);assert.ok(boards<=boardCap);
   const s=variants(p,w,h),ref=referenceOf(s.area.data,w,h),all={},grids={};
   for(const name of names){
    const x=s[name],o=solve(x.data,w,h,colorCap);grids[name]=[...o.result];
    all[name]={...measure(ref,o.result,effective,colorCap),changed:x.altered??null,weak:x.weak??null,ambiguous:x.ambiguous??null,sampleMs:x.sampleMs,matchMs:o.solveMs};
   }
   photos.push({id:p.id,sha256:p.sha256,boardCap,colorCap,boards,w,h,all});
   if(boardCap===1&&colorCap===12&&f.id!=='ranger')visual.push({id:f.id,w,h,area:Buffer.from(s.area.data).toString('base64'),grids});
   console.error(p.id,w,h,boardCap,colorCap);
  }
 }
 assert.equal(lines.length,48);assert.equal(photos.length,24);
 const summary=names.map(name=>{
  const feature=(pick,k)=>q(med(lines.filter(pick).map(r=>r.all[name][k]-r.all.area[k])));
  const photoDiff=photos.map(r=>Object.fromEntries(['nearDE','farDE','edgeF1','singleRate'].map(k=>[k,r.all[name][k]-r.all.area[k]])));
  const vals={name,darkGain:feature(r=>!r.light,'f1'),brightGain:feature(r=>r.light,'f1'),
   darkHoldout:feature(r=>r.holdout&&!r.light,'f1'),brightHoldout:feature(r=>r.holdout&&r.light,'f1'),
   darkFalse:feature(r=>!r.light,'falsePositive'),brightFalse:feature(r=>r.light,'falsePositive'),
   edge:q(med(photoDiff.map(r=>r.edgeF1))),qualified:photoDiff.filter(r=>r.nearDE<=.25&&r.farDE<=.10&&r.edgeF1>=-.015&&r.singleRate<=.02).length,
   severe:photoDiff.filter(r=>r.farDE>.40||r.edgeF1<-.08).length,changed:photos.filter(r=>r.all[name].changed>0).length,
   sampleMs:q(med(photos.map(r=>r.all[name].sampleMs)))};
  return {...vals,advanced:vals.darkGain>=.05&&vals.brightGain>=-.02&&vals.darkFalse<=.01&&vals.brightFalse<=.01&&vals.edge>=.003&&vals.qualified>=17&&vals.severe===0};
 });
 fs.mkdirSync(dest,{recursive:true});
 fs.writeFileSync(path.join(dest,'steered-subcell.json'),JSON.stringify({node:process.version,controls,summary,lines,photos},null,2)+'\n');
 fs.writeFileSync(path.join(dest,'visual.json'),JSON.stringify({visual,palette:byId('mard').buildPalette(96,true).map(c=>c.hex)})+'\n');
 console.table(summary);
}
if(require.main===module)main();
module.exports={safety};
