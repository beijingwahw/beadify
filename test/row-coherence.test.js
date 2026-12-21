'use strict';
const assert=require('node:assert/strict');
const {assemblyEffort}=require('../tools/assembly-effort.js');
const {inventory,refine}=require('../tools/board-stock-swaps.js');
const {physicalSingles}=require('../tools/pair-contrast.js');
const {SRGB_LIN_LUT}=require('../public/js/colormath.js');
const colors=[[4,5,4],[178,146,38],[231,221,228]];
const lin=colors.map(c=>c.map(v=>SRGB_LIN_LUT[v]));
let rand=176507,accepted=0;
const next=()=>{rand=(Math.imul(1664525,rand)+1013904223)>>>0;return rand>>>16};
for(const [w,h,size] of [[1,1,1],[1,8,3],[8,1,3],[6,9,3],[9,6,4],[10,13,5],[19,31,29]]){
  for(let trial=0;trial<16;trial++){
    const n=w*h,grid=Int32Array.from({length:n},()=>next()%6===0?-1:next()%colors.length);
    const original=Int32Array.from(grid);
    const src=Uint8ClampedArray.from({length:n*4},(_,i)=>i%4===3?(grid[(i-3)/4]<0?0:255):(next()%256));
    if(trial===0)for(let i=0;i<n;i++)if(grid[i]>=0)src.set([...colors[grid[i]],255],4*i);
    const first=assemblyEffort(grid,w,h,size),isolated=physicalSingles(grid,w,h,size).physicalSingles;
    for(const mode of ['horizontal','horizontal+groups','both-strict','both-ledger']){
      const result=refine(grid,src,lin,w,h,size,mode);
      assert.deepEqual(result,refine(grid,src,lin,w,h,size,mode));
      assert.deepEqual(grid,original);
      assert.deepEqual(inventory(grid,w,h,size),inventory(result.grid,w,h,size));
      assert.ok(grid.every((c,i)=>(c<0)===(result.grid[i]<0)));
      assert.ok(result.energyAfter<=result.energyBefore+1e-10);
      assert.ok(physicalSingles(result.grid,w,h,size).physicalSingles<=isolated);
      const last=assemblyEffort(result.grid,w,h,size);
      assert.ok(last.horizontalRuns<=first.horizontalRuns);
      if(mode==='horizontal+groups')assert.ok(last.rowColorGroups<=first.rowColorGroups);
      if(mode.startsWith('both-'))assert.ok(last.verticalRuns<=first.verticalRuns);
      if(trial===0)assert.deepEqual(result.grid,grid);
      accepted+=result.swaps;
    }
  }
}
assert.ok(accepted>200,'exercises accepted as well as rejected swaps');
console.log('row-coherence: deterministic local guards across holes, board seams, fringe rows and empty/no-change cases; '+accepted+' accepted steps');
