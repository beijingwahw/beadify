'use strict';
const assert=require('node:assert/strict');
const {analyzeCutout,applyCutoutAlpha,isMaskApplicable,rotateCutout,cropCutout}=require('../public/js/cutout.js');

const generate=(w,h,fn)=>{
  const src=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)src.set(fn(x,y),(y*w+x)*4);
  return src;
};
const w=9,h=9;
const art=generate(w,h,(x,y)=>{
  if(x===4&&y===4)return [21,24,28,255]; // dark interior detail matches outside EXACTLY
  if(x>1&&x<7&&y>1&&y<7)return [201,133,81,255];
  return x===0&&y===0?[0,0,0,0]:[21+x%3,24,28,255];
});
const tool=analyzeCutout(art,w,h);
const guess=tool.corner(9);
assert.ok(guess&&isMaskApplicable(guess.selection),'auto selects a usable border-connected component');
assert.equal(guess.selection.removed,55,'excludes the originally transparent corner and the object');
assert.equal(guess.selection.mask[4*w+4],0,'matching enclosed detail is protected');
const interior=tool.select(4,4,9);
assert.equal(interior.removed,1);
assert.equal(interior.border,false);
assert.ok(!isMaskApplicable(interior),'previewed interior taps do not erase key subject detail');
const alpha=applyCutoutAlpha(new Uint8ClampedArray(art),w,h,guess.selection);
for(let i=0;i<w*h;i++){
  assert.deepEqual(alpha.subarray(i*4,i*4+3),art.subarray(i*4,i*4+3),'does not alter colors');
  assert.ok(alpha[i*4+3]<=art[i*4+3],'never grows the opacity');
}
const blank=generate(w,h,()=>[16,16,16,255]);
assert.equal(analyzeCutout(blank,w,h).corner(16),null,'no automatic near-total erasure');
const ramp=generate(40,2,(x)=>[x*5,x*5,x*5,255]);
const selection=analyzeCutout(ramp,40,2).select(0,0,14);
assert.ok(selection.removed<40&&selection.removed>0,'matching never walks through the full gradient');
const scaledSrc=new Uint8ClampedArray(4*4*4).fill(255);
const hand={w:2,h:2,mask:new Uint8Array([1,0,1,0])};
applyCutoutAlpha(scaledSrc,4,4,hand);
assert.deepEqual([...scaledSrc.filter((_,i)=>i%4===3)].slice(0,4),[0,64,191,255],'center-aligned interpolation is monotone');
const maskA={w:3,h:2,removed:2,mask:new Uint8Array([1,0,0,0,0,1])};
const rotated=rotateCutout(maskA,1);
assert.deepEqual([rotated.w,rotated.h,...rotated.mask],[2,3,0,1,0,0,1,0]);
assert.deepEqual(rotateCutout(rotated,-1),maskA);
assert.deepEqual(cropCutout(maskA,{x:1,y:0,w:2,h:2},3,2),{w:2,h:2,removed:1,mask:new Uint8Array([0,0,0,1])});
assert.equal(cropCutout(maskA,{x:1,y:0,w:1,h:2},3,2),null,'an untouched crop needs no matte');
assert.throws(()=>tool.select(30,0,12),/outside/);
assert.throws(()=>applyCutoutAlpha(new Uint8ClampedArray(4),w,h,hand),/aligned/);
console.log('cutout: edge-connected source color, transparent/interior detail, anchored gradient, near-total guard and alpha projection.');
