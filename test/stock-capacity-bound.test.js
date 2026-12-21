'use strict';
const assert=require('node:assert/strict');
const {knownCapacityBound}=require('../public/js/stock-capacity-bound.js');
let seed=9087;
const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed>>>11};
function exhaustive(values,k){
  let best=0;
  for(let mask=0;mask<(1<<values.length);mask++){
    let count=0,sum=0;
    for(let b=0;b<values.length;b++)if(mask&(1<<b)){count++;sum+=values[b]}
    if(count<=k)best=Math.max(best,sum);
  }
  return best;
}
for(let i=0;i<240;i++){
  const values=Array.from({length:2+(random()%9)},()=>random()%100);
  const n=1+(random()%300),k=1+(random()%(values.length+2)),prior=values.slice();
  const proof=knownCapacityBound(n,values,k);
  assert.deepEqual(proof,{limit:Math.min(k,values.length),shortage:Math.max(0,n-exhaustive(values,k))});
  assert.deepEqual(values,prior);
}
assert.deepEqual(knownCapacityBound(841,Array(96).fill(96),8),{limit:8,shortage:73});
assert.deepEqual(knownCapacityBound(840,[0,840,0],1),{limit:1,shortage:0});
for(const bad of [[0,-1],[0,NaN],[0,Infinity],[0,null],[0,4.2]])assert.equal(knownCapacityBound(23,bad,1),null);
assert.equal(knownCapacityBound(841,[80],0),null);
assert.equal(knownCapacityBound(120,new Array(3),2),null);
console.log('stock lower bound: 240 exhaustive subset comparisons, unknown counts never advertise completeness');
