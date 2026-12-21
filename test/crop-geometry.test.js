'use strict';
const assert=require('node:assert/strict');
const {cropBetween,rotateCropRect,touchCropCorner}=require('../public/js/crop-geometry.js');
const a={x:20,y:35},b={x:140,y:125},W=250,H=174;
assert.deepEqual(cropBetween(a,b,W,H),{x:20,y:35,w:120,h:90});
assert.deepEqual(cropBetween(b,a,W,H),{x:20,y:35,w:120,h:90});
assert.deepEqual(cropBetween(a,b,W,H,true),{x:20,y:35,w:90,h:90});
assert.deepEqual(cropBetween(b,a,W,H,true),{x:50,y:35,w:90,h:90});
assert.deepEqual(cropBetween({x:-10,y:8},{x:400,y:250},W,H),{x:0,y:8,w:250,h:166});
assert.equal(cropBetween({x:20,y:35},{x:26,y:90},W,H),null);
assert.equal(cropBetween({x:NaN,y:35},b,W,H),null);
{
  const r={x:15,y:23,w:81,h:49};
  const cw=rotateCropRect(r,240,180,1);
  assert.deepEqual(cw,{x:108,y:15,w:49,h:81});
  assert.deepEqual(rotateCropRect(cw,180,240,-1),r);
  assert.deepEqual(rotateCropRect(r,240,180,-1),{x:23,y:144,w:49,h:81});
  const opposite=rotateCropRect(cw,180,240,1);
  const third=rotateCropRect(opposite,240,180,1);
  assert.deepEqual(rotateCropRect(third,180,240,1),r);
  assert.deepEqual(rotateCropRect({x:0,y:0,w:240,h:180},240,180,1),{x:0,y:0,w:180,h:240});
  assert.equal(rotateCropRect({x:Infinity,y:0,w:12,h:12},100,100,1),null);
  assert.equal(rotateCropRect(r,240,180,0),null);
}

{
  const full={x:0,y:0,w:384,h:384},scale=152/384;
  assert.equal(touchCropCorner(full,384-10/scale,384-10/scale,scale,scale),'se');
  assert.equal(touchCropCorner(full,10/scale,384-10/scale,scale,scale),'sw');
  assert.equal(touchCropCorner(full,384-12/scale,384-12/scale,scale,scale),null,'outside 16 CSS pixels');
  const small={x:60,y:78,w:22,h:18};
  assert.equal(touchCropCorner(small,71,87,.4,.4),null,'the interior remains movable when targets overlap');
  assert.equal(touchCropCorner(small,81,79,.4,.4),'ne','closest wins instead of the first matching corner');
  assert.equal(touchCropCorner(small,71,78,.4,.4),'nw','the tie remains deterministic');
}

console.log('crop geometry: same arbitrary rectangle in both directions, bounded square plus CSS-space touch targets and deterministic overlap');
