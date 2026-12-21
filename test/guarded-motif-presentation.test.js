'use strict';
const assert=require('node:assert/strict');
const {compareMotifAppearance,motifPresentation}=require('../public/js/guarded-motif-presentation.js');
const {physicalRuns,stockForUnchangedMaterials}=require('../public/js/guarded-beads-proof.js');
const {referenceOf,measure}=require('../tools/photo-bench-metrics.js');
const {SRGB_LIN_LUT:L,linearToLab}=require('../public/js/colormath.js');
const shades=[24,72,113,159,195,231],palette=shades.map(v=>[L[v],L[v],L[v]]);
let key=32197;
const r=()=>{key=(Math.imul(1664525,key)+1013904223)>>>0;return key>>>16};
for(let n=0;n<20;n++){
 const w=6+n,h=7+n,src=new Uint8ClampedArray(w*h*4),old=new Int32Array(w*h),next=new Int32Array(w*h);
 for(let i=0;i<w*h;i++){
  const v=(r()+i)%256;src.set([v,(v+61)%256,(v+128)%256,255],4*i);
  old[i]=r()%6;next[i]=r()%6;
 }
 const lab=palette.flatMap(v=>linearToLab(...v)),ref=referenceOf(src,w,h);
 const a=measure(ref,old,{LIN:palette,LAB:lab},6),b=measure(ref,next,{LIN:palette,LAB:lab},6);
 const q=compareMotifAppearance(src,old,next,palette,w,h);
 assert.ok(Math.abs(q.near-(b.nearDE-a.nearDE))<1.1e-5);
 assert.ok(Math.abs(q.far-(b.farDE-a.farDE))<1.1e-5);
 assert.equal(q.allow,q.near<=.12&&q.far<=.15);
}
const w=5,h=2,data=new Int32Array(w*h).fill(0),photo=new Uint8ClampedArray(w*h*4).fill(255),locked=new Uint8Array(w*h);
assert.deepEqual(physicalRuns(data,w,h,3),[4,5]);
assert.equal(stockForUnchangedMaterials(data,[9,-1,-1,-1,-1,-1],6),false);
assert.equal(stockForUnchangedMaterials(data,[10,0,0,0,0,0],6),true);
assert.equal(stockForUnchangedMaterials(data,Array.from({length:6},()=>-1),6),true);
assert.equal(stockForUnchangedMaterials(data,[NaN,0,0,0,0,0],6),false);
assert.equal(motifPresentation(data,photo,palette,w,h,locked,[9,0,0,0,0,0]).reason,'stock-gap');
photo[3]=127;data[0]=-1;
assert.equal(motifPresentation(data,photo,palette,w,h,locked).reason,'unavailable');
assert.equal(compareMotifAppearance(photo,data,data,palette,w,h),null);
console.log('motif preview gate: exact physical runs and stock, 20 cross-oracle near/far comparisons and masked compatibility.');

const {matteRim,sameRim,compareCutoutAppearance}=require('../public/js/matte-rim.js');
const {matteMotifPresentation}=require('../public/js/guarded-motif-presentation.js');
const mw=8,mh=8,mgrid=new Int32Array(mw*mh).fill(2),matte=new Uint8ClampedArray(4*mw*mh).fill(255);
const hole=3*mw+4,partial=5*mw+5;
mgrid[hole]=-1;matte[4*hole+3]=0;matte[4*partial+3]=128;
const mask=matteRim(mgrid,matte,mw,mh);
assert.equal(mask.edges,4);assert.equal(mask.part,1);
const candidate=mgrid.slice();candidate[hole-1]=1;
assert.equal(sameRim(matte,mgrid,candidate,mw,mh),false);
candidate[hole-1]=2;candidate[partial]=1;
assert.equal(sameRim(matte,mgrid,candidate,mw,mh),false);
candidate[partial]=2;candidate[5*mw+1]=1;
assert.equal(sameRim(matte,mgrid,candidate,mw,mh),true,'only interior change is eligible for further checks');
const view=compareCutoutAppearance(matte,mgrid,candidate,palette,mw,mh);
const unobserved=matte.slice();unobserved.fill(0,hole*4,hole*4+3);
assert.deepEqual(compareCutoutAppearance(unobserved,mgrid,candidate,palette,mw,mh),view);
assert.equal(matteMotifPresentation(mgrid,matte,palette,mw,mh,new Uint8Array(mgrid.length),new Int32Array(6)).reason,'stock-gap');
console.log('cutout gate: exact exposed-rim material, part alpha, transparent RGB invariance and explicit stock veto');
