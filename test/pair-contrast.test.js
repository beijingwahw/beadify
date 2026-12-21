'use strict';
const assert=require('node:assert/strict');
const {pairTargets,physicalSingles,judge}=require('../tools/pair-contrast.js');
const sample=Uint8ClampedArray.from([80,90,100,255,100,110,120,255,76,80,89,255,96,100,109,255]);
for(const m of ['signed','checker']){
  const q=pairTargets(sample,2,2,m);
  assert.equal(q.pairs,2);
  assert.ok(q.changed>0&&q.maxMeanError<=1e-12);
  assert.deepEqual(q.data.filter((v,i)=>i%4===3),Uint8ClampedArray.of(255,255,255,255));
}
const flat=Uint8ClampedArray.from([87,87,87,255,87,87,87,255,87,87,87,255,87,87,87,255]);
assert.deepEqual(pairTargets(flat,2,2,'signed').data,flat,'signed variant does not invent contrast in a flat region');
assert.ok(pairTargets(flat,2,2,'checker').changed>0,'checker deliberately tests saliency even when there is no real edge');
const border=new Int32Array(58).fill(-1);border[28]=border[29]=2;
assert.equal(physicalSingles(border,58,1).physicalSingles,2,'same-color pegs on opposite sides of seam are each alone');
border[27]=2;assert.equal(physicalSingles(border,58,1).physicalSingles,1);
const b={nearDE:2,farDE:1,edgeF1:.5,edgePrecision:.5,physicalSingleShare:.1};
assert.equal(judge(b,{...b,edgeF1:.521}).qualified,true);
assert.equal(judge(b,{...b,edgeF1:.521,physicalSingleShare:.11}).qualified,false);
assert.equal(judge(b,{...b,edgeF1:.521,farDE:1.32}).material,true);
console.log('research pairs: preserve RGB mean, flat-field sign guard, seam-correct physical singleton count, locked gate');
