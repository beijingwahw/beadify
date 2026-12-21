'use strict';
const assert=require('node:assert/strict');
const {eligibleAdvisorRaster,sampleAdvisorPhoto}=require('../public/js/advisor-sample.js');
const {capPhotoPixels}=require('../public/js/photo-prep.js');
const {resampleLinear}=require('../public/js/resample.js');
const targets=[[29,29],[48,48],[64,64],[96,96],[128,128]];
for(const [w,h,list] of [[384,384,targets],[4097,4096,targets],[2048,2048,targets],[4096,100,targets],[2049,2049,[[-1,10],[29,29]]]]){
 assert.equal(eligibleAdvisorRaster(w,h,list),false);
}
const w=2053,h=2049;
assert.equal(eligibleAdvisorRaster(w,h,targets),true);
const data=new Uint8ClampedArray(w*h*4);
for(let j=0;j<data.length;j+=4){data[j]=(j>>>2)&1;data[j+1]=70+(j%51);data[j+2]=j%256;data[j+3]=255}
function verify(data,method){
 const capped=capPhotoPixels(data,w,h),newer=sampleAdvisorPhoto(data,w,h,targets);
 assert.equal(newer.method,method);
 assert.deepEqual(newer.cap,capped);
 for(let i=0;i<targets.length;i++){
  assert.deepEqual(newer.grids[i],resampleLinear(capped.data,capped.w,capped.h,...targets[i]));
 }
}
verify(data,'prefix');
for(let i=0;i<w*9*4;i+=4)data[i+3]=i%256;
verify(data,'usual');
assert.throws(()=>sampleAdvisorPhoto(new Uint8ClampedArray(4),w,h,targets),/Invalid advisor source/);
console.log('advisor samples: all 5 actual capped planes match for opaque and fractional alpha; invalid/small/extreme paths are refused');
