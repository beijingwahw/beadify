'use strict';
const assert=require('node:assert/strict');
const {certify,chooseMaterialReserve}=require('../tools/capacity-aware-palette-core.js');
const {rgbToLab}=require('../public/js/colormath.js');
let seed=53231;
const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed>>>12};
function exhaustive(caps,k,i=0){
 if(k===0||i===caps.length)return 0;
 return Math.max(exhaustive(caps,k,i+1),caps[i]+exhaustive(caps,k-1,i+1));
}
let repaired=0;
for(let i=0;i<140;i++){
 const cap=Array.from({length:3+rand()%7},()=>rand()%25);
 const max=1+rand()%cap.length,need=1+rand()%45;
 const prior=Array.from({length:max},(_,j)=>j);
 const v=certify(need,cap,max,prior),bound=exhaustive(cap.map(x=>Math.min(x,need)),max);
 assert.equal(v.bound,bound);
 if(v.reason==='infeasible')assert.equal(v.missing,need-bound);
 else if(v.reason==='already-feasible')assert.ok(prior.reduce((s,k)=>s+cap[k],0)>=need);
 else{
  const lab=Float64Array.from(cap.flatMap((_,j)=>rgbToLab(25*j,125-10*j,12*j+8)));
  const a=new Uint8ClampedArray(need*8);
  for(let s=0;s<a.length/4;s++)a.set([rand()%256,rand()%256,rand()%256,s%2?255:127],4*s);
  const result=chooseMaterialReserve(a,lab,cap,max,prior),again=chooseMaterialReserve(a,lab,cap,max,prior);
  assert.equal(result.reason,v.reason);assert.equal(result.seats,need);assert.deepEqual(result,again);
  assert.ok(result.capacity>=need&&result.colors.length<=max);
  assert.ok(result.finalSketch<=result.initialSketch+1e-9);
  repaired++;
 }
}
assert.ok(repaired>=10);
assert.equal(certify(12,[-1,5,7],2).reason,'unverified-stock');
assert.equal(certify(12,[100,5,7],2,[0]).reason,'already-feasible');
assert.equal(certify(22,[9,10,11],2).missing,1);
console.log('material reserve: 140 exhaustive subset bounds, '+repaired+' deterministic feasible repairs, cutout demand exact, unknown never certified');
