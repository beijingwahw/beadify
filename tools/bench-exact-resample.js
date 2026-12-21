'use strict';
const assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
const path=require('node:path');
const baseline=require('../test/fixtures/legacy-area.cjs');
const {resampleLinear,getExactByteEncoder}=require('../public/js/resample.js');
const {linearToSrgb255}=require('../public/js/colormath.js');
const {loadPhoto}=require('./bench-craft.js');

function time(f,src,sw,sh,w,h){
  const start=performance.now();const bytes=f(src,sw,sh,w,h);return {ms:performance.now()-start,bytes};
}
const middle=a=>a.slice().sort((a,b)=>a-b)[Math.floor(a.length/2)];
let x=260172;
function next(n){x=(Math.imul(x,1103515245)+12345)>>>0;return (x>>>14)%n}
function pixels(w,h,alpha){
  return new Uint8ClampedArray(w*h*4).map((_,i)=>i%4===3&&!alpha?255:next(256));
}
function compare(){
  const e=getExactByteEncoder(),bits=new ArrayBuffer(8);
  const view=new DataView(bits);
  for(let i=1;i<256;i++){
    let lo=0,hi=1;
    for(;;){
      const mid=(lo+hi)/2;if(mid===lo||mid===hi)break;
      if(linearToSrgb255(mid)<i)lo=mid;else hi=mid;
    }
    view.setFloat64(0,hi);
    const at=view.getBigUint64(0);
    for(let offset=-4n;offset<=4n;offset++){
      view.setBigUint64(0,at+offset);
      const v=view.getFloat64(0);
      assert.equal(e(v),linearToSrgb255(v),'byte rounding at exact transition and nearby values');
    }
  }
  for(let i=0;i<1000000;i++){
    const v=next(2**18)/2**18+next(2**12)/2**30;
    assert.equal(e(v),linearToSrgb255(v));
  }
  for(let i=0;i<240;i++){
    const [sw,sh,w,h]=Array.from({length:4},()=>1+next(90));
    const src=pixels(sw,sh,i%2===0);
    const a=baseline(src,sw,sh,w,h),b=resampleLinear(src,sw,sh,w,h);
    assert.deepEqual(b,a,`bit-exact random grid ${sw}×${sh} -> ${w}×${h}`);
  }
  console.log('240 randomized mixed-alpha, opaque and anisotropic grids bit-exact');
}
function perf(label,src,sw,sh,w,h,n=9){
  const bn=[baseline,resampleLinear];
  const base=bn[0](src,sw,sh,w,h);
  for(const f of bn)assert.deepEqual(f(src,sw,sh,w,h),base);
  const ts=[[],[]];
  for(let i=0;i<n;i++)for(let j=0;j<2;j++){
    const mode=(j+i)%2;ts[mode].push(time(bn[mode],src,sw,sh,w,h).ms);
  }
  const [before,after]=ts.map(middle);
  console.log(`${label} ${sw}x${sh} -> ${w}x${h}: ${before.toFixed(2)} -> ${after.toFixed(2)} ms, fast ${(before/after).toFixed(2)}x`);
}
compare();
const sample=loadPhoto('Earth',path.join(__dirname,'../public/assets/sample-earth.jpg'));
perf(sample.name,sample.rgba,sample.w,sample.h,29,29);
perf(sample.name,sample.rgba,sample.w,sample.h,87,87);
const landscape=pixels(2048,1152,false);
perf('wide opaque',landscape,2048,1152,116,65);
perf('wide opaque compact',landscape,2048,1152,29,16);
const portrait=pixels(1152,2048,true);
perf('portrait partial alpha',portrait,1152,2048,48,85);
const large=pixels(4096,2048,false);
perf('large source cap',large,4096,2048,2048,1024,5);
