'use strict';
const assert=require('node:assert/strict');
const {buildStructure}=require('../public/js/coarse-signed-structure.js');
const {reconstruct}=require('../public/js/board-motif-reconstruction.js');
const {assemblyEffort}=require('../tools/assembly-effort.js');
const {inventory}=require('../tools/board-stock-swaps.js');
const {SRGB_LIN_LUT}=require('../public/js/colormath.js');
const shades=[28,96,158,224],pal=shades.map(x=>Array(3).fill(SRGB_LIN_LUT[x]));
let proofCount=0,pendingRejected=0,moved=0,contours=0,w=25,h=19;
for(let j=0;j<24;j++){
 const n=w*h,grid=new Int32Array(n),photo=new Uint8ClampedArray(n*4),stock=new Uint32Array(pal.length),locked=new Uint8Array(n);
 for(let i=0;i<n;i++){
  const x=i%w,y=Math.floor(i/w),dark=x<((y%8)+10),c=dark?(i%17===0?1:0):(i%9===0?2:3);
  grid[i]=c;stock[c]++;
  const white=(j*11+y*7+x*13)%18,gray=dark?30+white:210+white;
  photo.set([gray,gray,gray,255],4*i);
  if((y+j)%7===0)locked[i]=1;
 }
 const proof=buildStructure(grid,photo,pal,w,h);
 assert.ok(proof.protectedCount>15&&proof.quietCount>0);
 assert.deepEqual([proof.verify(grid).mismatch,proof.verify(grid).violations],[0,0]);
 for(let x=4;x<17;x++){
  const p=9*w+x,q=9*w+x+6;
  if(grid[p]===grid[q])continue;
  const old=[grid[p],grid[q]],next=[old[1],old[0]];
  if(!proof.consider([p,q],old,next))pendingRejected++;
 }
 assert.equal(proof.verify(grid).mismatch,0,'a merely inspected move never mutates the witness ledger');
 let size=7+(j%5);
 const result=reconstruct(grid,photo,pal,w,h,{stock,locked,size,coarseStructure:true});
 assert.ok(result.grid,result.reason);
 assert.deepEqual([result.coarseProof.mismatch,result.coarseProof.violations],[0,0]);
 contours+=result.coarseProof.protectedCount;
 proofCount+=result.coarseProof.quietCount;
 moved+=result.pairs+result.blocks;
 assert.deepEqual(inventory(grid,w,h,size),inventory(result.grid,w,h,size));
 const a=assemblyEffort(grid,w,h,size),b=assemblyEffort(result.grid,w,h,size);
 assert.ok(b.horizontalRuns<=a.horizontalRuns&&b.verticalRuns<=a.verticalRuns);
 for(let i=0;i<grid.length;i++)if(locked[i])assert.equal(result.grid[i],grid[i]);
}
assert.ok(contours>300&&proofCount>300&&pendingRejected>0&&moved>0);
const hole=new Int32Array(w*h).fill(-1),transparent=new Uint8ClampedArray(w*h*4);
assert.equal(buildStructure(hole,transparent,pal,w,h),null,'no coarse guarantee is implied without any fully backed contours');
console.log('coarse contour: 24 grids, '+contours+' signed and '+proofCount+' quiet-area guards rederived from scratch; rejected '+pendingRejected+' destructive trials, retained '+moved+' physical moves.');
