'use strict';
const assert=require('node:assert/strict');
const {refine,inventory,qualify}=require('../tools/board-stock-swaps.js');
const palette=[[0,0,0],[1,1,1],[.14,.2,.5]];
const source=(w,h,f)=>{
  const b=new Uint8ClampedArray(w*h*4);
  for(let i=0;i<w*h;i++)b.set([f(i),f(i),f(i),255],i*4);
  return b;
};
{
  const grid=Int32Array.of(0,1,0,1),src=source(4,1,i=>i%2===0?255:0);
  const out=refine(grid,src,palette,4,1,2);
  assert.deepEqual(out.grid,Int32Array.of(1,0,1,0));
  assert.ok(out.energyAfter<out.energyBefore);
  assert.deepEqual(inventory(grid,4,1,2),inventory(out.grid,4,1,2));
  assert.deepEqual(grid,Int32Array.of(0,1,0,1));
  assert.deepEqual(refine(grid,src,palette,4,1,2),out);
}
{
  const grid=Int32Array.of(0,0,1,1),src=source(4,1,i=>i<2?255:0);
  assert.deepEqual(refine(grid,src,palette,4,1,2).grid,grid,'even improving candidates may not cross a board seam');
  const holes=Int32Array.of(0,-1,1,0,1,-1),opaque=source(3,2,i=>i*40);
  const r=refine(holes,opaque,palette,3,2);
  assert.equal(r.grid[1],-1);assert.equal(r.grid[5],-1);
  assert.deepEqual(inventory(holes,3,2),inventory(r.grid,3,2));
  const one=new Int32Array(12).fill(2);
  assert.deepEqual(refine(one,source(4,3,()=>144),palette,4,3).grid,one);
  const flat=Int32Array.of(0,1,1,0);
  assert.deepEqual(refine(flat,source(2,2,()=>188),palette,2,2).grid,flat,'balanced symmetric flat-field control is stable');
}
{
  const m={farDE:2,nearDE:9,edgeF1:.5,physicalSingleShare:.1};
  assert.equal(qualify(m,{...m,farDE:1.90}).qualified,true);
  assert.equal(qualify(m,{...m,farDE:1.90,edgeF1:.475}).qualified,false);
  assert.equal(qualify(m,{...m,farDE:1.90,physicalSingleShare:.13}).material,true);
}
console.log('board-stock lab: exact per-board inventory, transparency, seam, objective, deterministic, symmetric flat control and locked gate.');
