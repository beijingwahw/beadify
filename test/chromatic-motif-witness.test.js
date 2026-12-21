'use strict';
const assert=require('node:assert/strict');
const {compareChromaticWitnesses,sourceLab,materialLab}=require('../tools/chromatic-motif-witness.js');
module.exports=function(){
  const w=9,h=5;
  const create=(fn)=>Float64Array.from(Array.from({length:w*h},(_,i)=>fn(i%w,Math.floor(i/w))).flat());
  for(const phase of ['a','b'])for(const axis of ['horizontal','vertical']){
    const position=(x,y)=>axis==='horizontal'?x===w-1:y===h-1;
    const basis=(amount)=>(phase==='a'?[52,amount,0]:[52,0,amount]);
    const correct=create((x,y)=>basis(position(x,y)?20:0));
    const erased=create(()=>basis(0)),reversed=create((x,y)=>basis(position(x,y)?-20:0));
    const neutral=create((x,y)=>[position(x,y)?72:52,0,0]);
    const from=(a,b,c)=>compareChromaticWitnesses(a,b,c,w,h).find(r=>r.axis===axis);
    const boundary=axis==='horizontal'?h:w;
    assert.equal(from(correct,correct,correct).retained,boundary);
    assert.equal(from(correct,correct,erased).lost,boundary);
    assert.equal(from(correct,correct,erased).faded,boundary);
    assert.equal(from(correct,correct,reversed).turned,boundary);
    assert.equal(from(correct,correct,reversed).longestLoss,boundary);
    assert.equal(from(correct,correct,reversed).coherentLosses,1);
    assert.equal(from(correct,erased,correct).gained,boundary);
    assert.equal(from(neutral,neutral,correct).marked,0);
    assert.equal(from(erased,correct,reversed).marked,0);
  }
  const grid=new Uint8Array(w*h),rgba=new Uint8ClampedArray(w*h*4);
  for(let i=0;i<grid.length;i++){
    grid[i]=i%w>4?1:0;
    rgba.set(grid[i]?[255,0,0,255]:[0,255,0,255],4*i);
  }
  assert.deepEqual(sourceLab(rgba,w,h),materialLab(grid,[[0,1,0],[1,0,0]],w,h));
  return 'two chromatic axes × two spatial orientations; reference-true retained, erased, reversed, length-matched runs and neutral negative controls';
};
