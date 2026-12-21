'use strict';
const assert=require('node:assert/strict');
const {fidelity,workbenchFidelity}=require('../public/js/advisor.js');
const {byId}=require('../public/js/brands.js');
const {buildPaletteCtx}=require('../public/js/colormath.js');
const {effectiveCtx,params}=require('../public/js/physical.js');
const stock=buildPaletteCtx(byId('mard').buildPalette(96,true));const effective=effectiveCtx(stock,params({}));
const fields=['perCell','mean','blockMean','blockP95','bad','singleton','singletons'];
let seed=126092855;const draw=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed>>>8};
const shape=[[1,1],[1,17],[17,1],[3,5],[5,3],[29,19],[29,29],[58,43],[128,96],[192,1365]];
for(const [w,h] of shape)for(const kind of ['dense','holes','bad','empty']){
 const p=new Uint8ClampedArray(w*h*4),grid=new Int32Array(w*h);
 for(let i=0;i<grid.length;i++){
  const a=kind==='empty'||(kind==='holes'&&i%7===0)?0:255;
  p.set([draw()&255,draw()&255,draw()&255,a],i*4);
  grid[i]=a===0?-1:kind==='bad'&&i%13===0?99_999:draw()%effective.LIN.length;
 }
 const full=fidelity(grid,p,effective,w,h),live=workbenchFidelity(grid,p,effective,w,h),expect=Object.fromEntries(fields.map(k=>[k,full[k]]));
 assert.deepEqual(live,expect,`same fields, exact ${w}×${h} ${kind}`);
 assert.equal(Buffer.compare(Buffer.from(live.perCell.buffer),Buffer.from(full.perCell.buffer)),0,'identical 32-bit heat bytes');
 for(const k of ['p95','ms','wms','isolated'])assert.ok(Object.hasOwn(full,k),'full advisor keeps '+k);
}
console.log('live quality: 40 seeded grids, all visible metrics and Float32 heat bytes exactly match the full advisor');
