'use strict';
const assert=require('node:assert/strict');
const {compareGuardedContours}=require('../public/js/guarded-contours.js');
const {referenceOf,measure}=require('../tools/photo-bench-metrics.js');
const {SRGB_LIN_LUT}=require('../public/js/colormath.js');
const colors=[[77,160,129],[242,230,106],[170,90,60],[53,62,150]];
const palette=colors.map(c=>c.map(v=>SRGB_LIN_LUT[v]));
const w=22,h=21,base=Int32Array.from({length:w*h},(_,i)=>i%w<w/2?0:1);
const opposite=Int32Array.from(base,c=>1-c);
const source=Uint8ClampedArray.from({length:w*h*4},(_,i)=>i%4===3?255:colors[base[i>>2]][i%4]);
const clean=compareGuardedContours(source,base,opposite,palette,w,h);
assert.equal(clean.before,1);assert.equal(clean.after,0);assert.ok(clean.block);
assert.equal(compareGuardedContours(source,base,base,palette,w,h).block,false);
const flat=new Uint8ClampedArray(source.length).fill(255);
assert.equal(compareGuardedContours(flat,base,base,palette,w,h),null);
const late=source.slice();for(let i=0;i<base.length;i++)if(i%w>=7&&i%w<=14)late[4*i+3]=0;
assert.equal(compareGuardedContours(late,base,opposite,palette,w,h),null,'cutout edges are not scored as photo contours');
let seed=17299;
const next=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed>>>16};
let tried=0;
for(let rep=0;rep<24;rep++){
  const image=Uint8ClampedArray.from(source,(_,i)=>i%4===3?255:next()%256);
  const a=Int32Array.from(base,()=>next()%4),b=Int32Array.from(base,()=>next()%4);
  const got=compareGuardedContours(image,a,b,palette,w,h);
  if(!got)continue;
  const ref=referenceOf(image,w,h);
  for(const [chart,score] of [[a,got.before],[b,got.after]]){
    const prior=measure(ref,chart,{LIN:palette},4);
    assert.equal(got.referenceEdges,prior.sourceEdges);
    assert.equal(+score.toFixed(5),prior.edgeF1);
  }
  tried++;
}
assert.equal(tried,24);
console.log('guarded photo contours: exact independent signed-edge parity, reversal protection and conservative mask exclusions.');
