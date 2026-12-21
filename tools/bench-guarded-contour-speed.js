'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {performance}=require('node:perf_hooks');
const {compareGuardedContours:current}=require('../public/js/guarded-contours.js');
const {SRGB_LIN_LUT}=require('../public/js/colormath.js');
assert.ok(process.argv[2],'usage: node tools/bench-guarded-contour-speed.js PREVIOUS_CHECKOUT_PATH');
const {compareGuardedContours:old}=require(path.resolve(process.argv[2],'public/js/guarded-contours.js'));
let s=1331;
const next=()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return s>>>24};
function fixture(w,h,mask,deep=false){
  const n=w*h,c=()=>deep?next()%32:next(),pal=Array.from({length:96},()=>[c(),c(),c()].map(v=>SRGB_LIN_LUT[v]));
  const src=new Uint8ClampedArray(4*n),base=Int32Array.from({length:n},()=>next()%96),nextGrid=base.slice();
  for(let i=0;i<n;i++){
    const x=i%w,y=Math.floor(i/w);
    const alpha=mask===1&&x>=w*.28&&x<w*.48||mask===2&&(x%7===0||y%5===0)||mask===3&&next()<3?0:255;
    src.set([c(),c(),c(),alpha],4*i);
    if(alpha<255){base[i]=nextGrid[i]=-1;continue}
    if(i%4===0)nextGrid[i]=next()%96;
  }
  return [src,base,nextGrid,pal,w,h];
}
let exact=0;
for(let i=0;i<80;i++){
  const x=fixture(3+next()%35,3+next()%28,i%4,i%7===0);
  assert.deepEqual(current(...x),old(...x));exact++;
}
for(const [w,h,mask] of [[29,22,0],[58,39,0],[128,64,0],[128,64,1],[128,64,3]]){
  const data=fixture(w,h,mask);assert.deepEqual(current(...data),old(...data));exact++;
  const buckets=[[],[]],fns=[old,current];
  for(let i=0;i<12;i++)for(const f of fns)f(...data);
  for(let i=0;i<60;i++)for(const k of (i%2?[1,0]:[0,1])){
    const start=performance.now();fns[k](...data);buckets[k].push(performance.now()-start);
  }
  const m=buckets.map(a=>a.sort((x,y)=>x-y)).map(a=>({p50:(a[29]+a[30])/2,p95:a[56]}));
  console.log(w+'x'+h,'mask',mask,JSON.stringify(m));
}
console.log(exact+' exact comparisons (including every result number and veto decision).');
