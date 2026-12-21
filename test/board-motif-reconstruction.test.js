'use strict';
const assert=require('node:assert/strict');
const {reconstruct}=require('../public/js/board-motif-reconstruction.js');
const {assemblyEffort}=require('../tools/assembly-effort.js');
const {inventory}=require('../tools/board-stock-swaps.js');
const {physicalSingles}=require('../tools/pair-contrast.js');
const CM=require('../public/js/colormath.js');
const shades=[32,96,160,224];
const lin=shades.map(shade=>Array(3).fill(CM.SRGB_LIN_LUT[shade]));
const channels=(n,random)=>new Uint8ClampedArray(Array.from({length:n*4},(_,i)=>i%4===3?255:random()%256));
let raw=0x5534727;
const rand=()=>{raw=(Math.imul(raw,1664525)+1013904223)>>>0;return raw>>>12};
function checkWitness(old,next,src,w,h){
 const L=i=>.2126*CM.SRGB_LIN_LUT[src[4*i]]+.7152*CM.SRGB_LIN_LUT[src[4*i+1]]+.0722*CM.SRGB_LIN_LUT[src[4*i+2]];
 function check(a,b){
  if(old[a]<0||old[b]<0)return 0;
  const desired=L(b)-L(a),sign=Math.sign(desired);
  const previous=(lin[old[b]][0]-lin[old[a]][0])*sign;
  if(Math.abs(desired)<.08||previous<.2*Math.abs(desired))return 0;
  assert.ok((lin[next[b]][0]-lin[next[a]][0])*sign+1e-12>=Math.min(previous,.45*Math.abs(desired)));
  return 1;
 }
 let total=0;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const i=y*w+x;if(x+1<w)total+=check(i,i+1);if(y+1<h)total+=check(i,i+w);
 }
 return total;
}
let effects=0,motifs=0,witnesses=0;
for(let scene=0;scene<48;scene++){
 const w=3+rand()%23,h=3+rand()%25,size=2+rand()%9,n=w*h;
 const grid=Int32Array.from({length:n},()=>rand()%4),src=channels(n,rand),lock=new Uint8Array(n),cap=new Uint16Array(4);
 for(let i=0;i<n;i++){
  if((i+scene)%11===0){grid[i]=-1;src[4*i+3]=127}
  else cap[grid[i]]++;
  if((Math.floor(i/w)+scene)%6===0)lock[i]=1;
 }
 const before=grid.slice(),orig=src.slice(),opt={size,locked:lock,stock:cap},result=reconstruct(grid,src,lin,w,h,opt);
 assert.ok(result.grid,result.reason);assert.deepEqual(grid,before);assert.deepEqual(src,orig);
 assert.deepEqual(result,reconstruct(grid,src,lin,w,h,opt),'all search, rules and exact counters deterministic');
 assert.deepEqual(inventory(result.grid,w,h,size),inventory(grid,w,h,size));
 for(let i=0;i<n;i++){assert.equal(result.grid[i]<0,grid[i]<0);if(lock[i])assert.equal(result.grid[i],grid[i])}
 const effort=assemblyEffort(result.grid,w,h,size);
 assert.equal(result.final.horizontalRuns,effort.horizontalRuns);
 assert.equal(result.final.verticalRuns,effort.verticalRuns);
 assert.equal(result.final.singles,physicalSingles(result.grid,w,h,size).physicalSingles);
 assert.ok(result.final.energy<=result.initial.energy);
 witnesses+=checkWitness(grid,result.grid,src,w,h);
 effects+=result.pairs+result.blocks;motifs+=result.blocks;
 if(scene===0){
  const less=cap.map(v=>v? v-1:0);
  assert.equal(reconstruct(grid,src,lin,w,h,{...opt,stock:less}).reason,'infeasible seed stock');
  const allLocked=lock.slice().fill(1);const no=reconstruct(grid,src,lin,w,h,{...opt,locked:allLocked});
  assert.deepEqual(no.grid,grid);assert.equal(no.pairs+no.blocks,0);
  const mismatch=src.slice();mismatch[3]=255-mismatch[3];
  assert.equal(reconstruct(grid,mismatch,lin,w,h,opt).reason,'invalid seed geometry');
 }
}
assert.ok(effects>100&&motifs>20&&witnesses>300,'test actually exercises all ledgers including nontrivial atomic plates');
console.log('physical motifs: 48 seeded mask/lock/stock charts, proof rebalance, '+effects+' changes, '+motifs+' atomic blocks, '+witnesses+' verified signed edge witnesses; infeasible exact.');
