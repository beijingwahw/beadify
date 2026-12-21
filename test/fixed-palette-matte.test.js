'use strict';
const assert=require('node:assert/strict');
const CM=require('../public/js/colormath.js');
const R=require('../public/js/fixed-palette-matte.js');
const moves=[[{color:0,cost:1},{color:1,cost:2}],[{color:0,cost:3}]];
assert.deepEqual(R.assignMatteColors(moves,[1,1]),[1,0],'global assignment rematches greedy choice');
assert.equal(R.assignMatteColors(moves,[1,0]),null,'cannot exceed real capacity');
assert.deepEqual(R.assignMatteColors([],[]),[]);
// Tiny exact comparator over reproducible capacitated match instances.
let rng=4509;
const next=n=>{rng=(Math.imul(1664525,rng)+1013904223)>>>0;return (rng>>>16)%n};
for(let round=0;round<300;round++){
  const n=1+next(5),m=1+next(4);
  const cap=Array.from({length:m},()=>next(4));
  const offers=Array.from({length:n},()=>Array.from({length:m},(_,color)=>({color,cost:next(11)})).filter(()=>next(4)>0));
  let min=Infinity;
  function exact(i,available,cost){
    if(i===n){min=Math.min(min,cost);return}
    for(const o of offers[i])if(available[o.color]){
      available[o.color]--;exact(i+1,available,cost+o.cost);available[o.color]++;
    }
  }
  exact(0,cap.slice(),0);
  const got=R.assignMatteColors(offers,cap);
  if(!Number.isFinite(min)){assert.equal(got,null);continue}
  assert.ok(got);
  const counts=Array(m).fill(0);
  const total=got.reduce((sum,color,i)=>{
    counts[color]++;
    return sum+offers[i].find(o=>o.color===color).cost;
  },0);
  assert.equal(total,min,'minimal total CIE-based cost');
  assert.ok(counts.every((n,i)=>n<=cap[i]),'physical stock capacity upheld');
}
const pal=CM.buildPaletteCtx([{hex:'#eeeeee',code:'A'},{hex:'#222222',code:'B'},{hex:'#40aa30',code:'never used'}]);
const src=new Uint8ClampedArray([
  238,238,238,255,   34,34,34,255,   238,238,238,126,
  34,34,34,106,     238,238,238,255,  65,170,48,110,
]);
const result=new Int32Array([0,1,-1,-1,0,-1]),w=3,h=2;
const mask=new Uint8Array([1,1,1,1,0,0]);
const input={pal,src,result,w,h,mask,stock:new Int32Array([2,2,0])};
const fixed=R.repairFixedPalette(input);
assert.equal(fixed.applied,true);
assert.deepEqual([...fixed.grid],[0,1,0,1,-1,-1],'remove before capacity calculation; shared pegs unchanged');
assert.deepEqual([...result],[0,1,-1,-1,0,-1],'base chart cannot be mutated');
assert.equal(R.repairFixedPalette({...input,stock:new Int32Array([2,1,0])}).grid,result,'strict missing capacity refuses entire operation');
assert.equal(R.repairFixedPalette({...input,mask:new Uint8Array([1,1,1,1,0,1])}).grid,result,'does not introduce unused shade even when color matches');
assert.equal(R.repairFixedPalette({...input,stock:new Int32Array([-1,-1,0])}).applied,true,'actual unlimited conventions remain valid');
assert.equal(R.repairFixedPalette({...input,mask:new Uint8Array([1,1,0,0,1,0])}).reason,'unchanged');
console.log('fixed-palette matte: globally minimal feasible assignment, strict capacities, no new palette colors and no shared-color changes.');
