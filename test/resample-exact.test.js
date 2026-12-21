'use strict';
const assert=require('node:assert/strict');
const before=require('./fixtures/legacy-area.cjs');
const {resampleLinear:after,getExactByteEncoder}=require('../public/js/resample.js');
const CM=require('../public/js/colormath.js');
let seed=19;
const rnd=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed>>>13)%n};
for(let i=0;i<120;i++){
  const [sw,sh,w,h]=Array.from({length:4},()=>1+rnd(102));
  const src=new Uint8ClampedArray(sw*sh*4).map(()=>rnd(256));
  assert.deepEqual(after(src,sw,sh,w,h),before(src,sw,sh,w,h));
}
for(const [sw,sh,w,h] of [[333,246,163,123],[175,384,129,193],[640,400,250,140],[83,93,203,203],[612,456,30,22]]){
  const img=new Uint8ClampedArray(sw*sh*4).map((_,i)=>i%4===3&&(i%13===0)?0:rnd(256));
  assert.deepEqual(after(img,sw,sh,w,h),before(img,sw,sh,w,h),'dense output remains byte-exact');
}
const encode=getExactByteEncoder(),raw=new DataView(new ArrayBuffer(8));
for(let want=1;want<=255;want++){
  let lo=0,hi=1;
  for(;;){
    const mid=(lo+hi)/2;if(mid===lo||mid===hi)break;
    if(CM.linearToSrgb255(mid)<want)lo=mid;else hi=mid;
  }
  raw.setFloat64(0,hi);
  const key=raw.getBigUint64(0);
  for(let jump=-8n;jump<=8n;jump++){
    raw.setBigUint64(0,key+jump);
    const value=raw.getFloat64(0);
    assert.equal(encode(value),CM.linearToSrgb255(value));
  }
}
console.log('resample exact: 120 random dimensions, dense and large-source grids, and both sides of all 255 byte transitions pinned.');
