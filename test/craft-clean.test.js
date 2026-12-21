'use strict';
const assert=require('node:assert/strict');
const CM=require('../public/js/colormath.js');
const BP=require('../public/js/pipeline.js');
const A=require('../public/js/advisor.js');
const {cleanCraft,CRAFT_BLOCK_SLACK}=require('../public/js/craft-clean.js');
const palette=CM.buildPaletteCtx([{hex:'#f7f4e8'},{hex:'#111115'},{hex:'#615c5a'},{hex:'#625d5b'},{hex:'#af3432'}]);
const w=9,h=7,n=w*h;
const labels=new Int32Array(n).fill(0);
const source=new Uint8ClampedArray(n*4);
const eye=3*w+4,noise=5*w+1,crop=6*w+8;
labels[eye]=1;labels[noise]=1;labels[crop]=-1;
for(let i=0;i<n;i++){
  const rgb=palette.RGB[i===eye?1:0];
  source.set(i===crop?[0,0,0,0]:[...rgb,255],4*i);
}
const before=Int32Array.from(labels);
const base=BP.cleanSingletons(labels,w,h);
assert.equal(base.result[eye],0,'the old cleanup removes a true one-bead detail');
const craft=cleanCraft(labels,source,w,h,palette);
assert.equal(craft.result[eye],1,'retain the real dark key point');
assert.equal(craft.result[noise],0,'remove the spurious dark speck');
assert.equal(craft.result[crop],-1,'unchanged transparency');
assert.deepEqual(labels,before,'the input is not mutated');
assert.deepEqual(cleanCraft(labels,source,w,h,palette).result,craft.result,'deterministic');
assert.ok(BP.singletonStats(craft.result,w,h).singletons<BP.singletonStats(labels,w,h).singletons);
const caps=[n-3,-1,-1,-1,-1];
assert.equal(cleanCraft(labels,source,w,h,palette,{stock:caps}).result[noise],1,'do not increase stock debt');
assert.throws(()=>cleanCraft(labels,source,w,h,palette,{stock:[1]}),/stock/);

let state=0x3f5beaf1;
const draw=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/0x100000000);
for(let t=0;t<24;t++){
  const grid=Int32Array.from({length:n},()=>Math.floor(draw()*6)-1);
  const rgba=new Uint8ClampedArray(n*4);
  for(let i=0;i<n;i++){
    const c=grid[i],rgb=palette.RGB[(i%3)?Math.floor(draw()*5):Math.max(0,c)];
    rgba.set([...rgb,c<0?0:255],i*4);
  }
  const opt={stock:[20,20,20,20,20]};
  const next=cleanCraft(grid,rgba,w,h,palette,{...opt,blockSlack:CRAFT_BLOCK_SLACK}).result;
  const ref=A.fidelity(grid,rgba,palette,w,h),got=A.fidelity(next,rgba,palette,w,h);
  assert.ok(got.blockMean<=ref.blockMean+.450001,'regional mean is capped against the same input');
  assert.ok(got.blockP95<=ref.blockP95+.450001,'regional p95 is capped against the same input');
  const oldStats=BP.singletonStats(grid,w,h),newStats=BP.singletonStats(next,w,h);
  assert.ok(newStats.singletons<=oldStats.singletons);
  assert.ok(oldStats.beads===newStats.beads);
  for(let i=0;i<n;i++)assert.equal(next[i]<0,grid[i]<0);
  for(let c=0;c<5;c++){
    assert.ok(next.filter(v=>v===c).length<=Math.max(20,grid.filter(v=>v===c).length));
    if(!grid.includes(c))assert.ok(!next.includes(c));
  }
}
console.log('contour experiment: true detail kept, uncued speck removed; palette, transparency, stock and monotonicity hold.');
