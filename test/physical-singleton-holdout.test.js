'use strict';
const assert=require('node:assert/strict');
const {refine,inventory,qualifyPhysical}=require('../tools/board-stock-swaps.js');
const {physicalSingles}=require('../tools/pair-contrast.js');
const palette=[[0,0,0],[1,1,1],[.14,.2,.5]];
const flat=(n,v)=>Uint8ClampedArray.from({length:n*4},(_,i)=>i%4===3?255:v);
{
  const w=6,h=3,size=3;
  const input=Int32Array.of(0,1,0,1,0,1,1,0,-1,0,1,0,0,1,0,1,0,1);
  const wanted=Uint8ClampedArray.from({length:w*h*4},(_,i)=>i%4===3?255:(Math.floor(i/4)%w<3?30:220));
  for(const method of ['guarded','craft-first']){
    const a=refine(input,wanted,palette,w,h,size,method);
    assert.deepEqual(a,refine(input,wanted,palette,w,h,size,method));
    assert.deepEqual(inventory(input,w,h,size),inventory(a.grid,w,h,size));
    assert.equal(a.grid[8],-1);
    assert.ok(physicalSingles(a.grid,w,h,size).physicalSingles<physicalSingles(input,w,h,size).physicalSingles);
    assert.ok(a.energyAfter<=a.energyBefore*(method==='guarded'?1:1.035)+1e-10);
  }
}
{
  const grid=Int32Array.of(0,0,1,1);
  for(const method of ['guarded','craft-first'])assert.deepEqual(refine(grid,flat(4,127),palette,4,1,2,method).grid,grid);
  const m={farDE:2,nearDE:9,edgeF1:.5,physicalSingles:24};
  assert.equal(qualifyPhysical(m,{...m,physicalSingles:21}).qualified,true);
  assert.equal(qualifyPhysical(m,{...m,physicalSingles:22}).qualified,false);
  assert.equal(qualifyPhysical(m,{...m,physicalSingles:12,edgeF1:.45}).material,true);
  assert.throws(()=>qualifyPhysical(m,{...m,physicalSingles:25}),/increased/);
}
console.log('physical holdout: protected counts and mask, seam invariants, deterministic exchange, two locked quality rules.');
