'use strict';
const assert=require('node:assert/strict');
const {SRGB_LIN_LUT}=require('../public/js/colormath.js');
const {contourPhotoEligible,verifyContourStencilReview}=require('../public/js/contour-stencil-model.js');
const {findContourStencils}=require('../public/js/contour-stencil-search.js');
const w=12,h=8,base=new Int32Array(w*h),source=new Uint8ClampedArray(4*w*h);
const wanted=[3*w+3,5*w+8],brightness=[88,205];
for(let i=0;i<base.length;i++){
 source.set([brightness[0],brightness[0],brightness[0],255],4*i);
}
for(const i of wanted){
 source.fill(brightness[1],4*i,4*i+3);
 // Both colors are already present but the useful color starts on the
 // opposite short-axis support, outside the first geometry.
 base[i-w]=1;
}
const pal=brightness.map(n=>[SRGB_LIN_LUT[n],SRGB_LIN_LUT[n],SRGB_LIN_LUT[n]]);
const locks=new Uint8Array(base.length),stock=[base.length-2,2];
assert.ok(contourPhotoEligible(base,source,w,h));
const a=findContourStencils(base,source,pal,w,h,locks,stock);
assert.equal(a.method,'contour-stencil');
assert.deepEqual(a,findContourStencils(base,source,pal,w,h,locks,stock));
for(const i of wanted)assert.equal(a.grid[i],1);
const verify=g=>verifyContourStencilReview(base,g,source,pal,w,h,locks);
const r=verify(a.grid);
assert.ok(r.restored>=2&&r.touched>=4);
assert.equal(verify(Array.from(a.grid)),null,'only real typed result accepted');
const wrong=a.grid.slice();wrong[0]=-1;assert.equal(verify(wrong),null);
assert.equal(verify(base),null);
const pinned=a.grid.findIndex((v,i)=>v!==base[i]);
locks[pinned]=1;assert.equal(verify(a.grid),null);
assert.equal(findContourStencils(base,source,pal,w,h,locks,[0,0]).reason,'stock-gap');
const alpha=source.slice();alpha[3]=0;
assert.equal(findContourStencils(base,alpha,pal,w,h,locks,stock).reason,'unavailable');
assert.ok(!contourPhotoEligible(new Int32Array(145*29),new Uint8ClampedArray(4*145*29),145,29),'five boards are out of scope');
assert.deepEqual([...base.slice(0,w*2)],[...a.grid.slice(0,w*2)]);
console.log('contour stencil: opposite supports restore signed edges; stock, visibility, locking and independent acceptance verified');
