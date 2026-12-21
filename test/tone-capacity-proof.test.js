'use strict';
const assert=require('node:assert/strict');
const {allocateGroups,gridToneTargets,toneCapacity}=require('../tools/tone-capacity-proof.js');
const {rgbToLab}=require('../public/js/colormath.js');

function brute(cells,stock,i=0){
  if(i>=cells.length)return 0;
  let best=brute(cells,stock,i+1);
  for(const c of cells[i])if(stock[c]>0){stock[c]--;best=Math.max(best,1+brute(cells,stock,i+1));stock[c]++}
  return best;
}
function test(){
  let seed=0x606a5a9;
  const pick=n=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)>>>8)%n;
  for(let j=0;j<320;j++){
    const p=1+pick(4),n=1+pick(7),caps=Array.from({length:p},()=>pick(5));
    const cells=Array.from({length:n},()=>Array.from({length:p},(_,i)=>i).filter(()=>pick(2)));
    const grouped=new Map();
    for(const colors of cells){const k=String(colors);if(!grouped.has(k))grouped.set(k,{colors,count:0});grouped.get(k).count++}
    const groups=[...grouped.values()],x=allocateGroups(groups,caps),v=x.witness;
    assert.equal(x.covered,brute(cells,caps.slice()));
    assert.equal(x.missing,n-x.covered);
    assert.equal(x.used.reduce((a,b)=>a+b,0),x.covered);
    assert.ok(x.used.every((m,i)=>m>=0&&m<=caps[i]));
    // Independent min-cut certificate: expand input groups and take union of
    // admissible actual colours. No residual graph routine is reused.
    const union=[...new Set(v.groups.flatMap(i=>groups[i].colors))].sort((a,b)=>a-b);
    assert.deepEqual(union,v.colors);
    assert.equal(v.demand,v.groups.reduce((a,i)=>a+groups[i].count,0));
    assert.equal(v.stock,union.reduce((a,i)=>a+caps[i],0));
    assert.equal(v.demand-v.stock,x.missing);
  }
  const lab=Float64Array.from([[0,0,0],[255,255,255],[255,0,0]].flatMap(x=>rgbToLab(...x)));
  const data=Uint8ClampedArray.from([0,0,0,255,0,0,0,128,255,255,255,255,10,10,10,255,255,0,0,127]);
  const s=gridToneTargets(data,lab);
  assert.equal(s.targets.length,3);
  const low=toneCapacity(s,[0,1],[2,2,null],.01),wide=toneCapacity(s,[0,1],[2,2,null],18);
  assert.equal(low.needed,4);assert.equal(low.missing,1);assert.equal(low.direct,1);assert.equal(low.quantity,0);
  assert.equal(wide.direct,0);assert.equal(wide.missing,1);assert.equal(wide.contention,1);
  assert.deepEqual(wide.used,[2,1]);
  assert.equal(toneCapacity(s,[0,1],[2,null,5],18),null);
  assert.equal(toneCapacity(s,[0,0],[2,2,5],18),null);
  assert.equal(toneCapacity(s,[0,4],[2,2,5],18),null);
  assert.equal(toneCapacity(s,[0,1],[2,2,5],NaN),null);
  assert.equal(toneCapacity(gridToneTargets(new Uint8ClampedArray(4),lab),[0],[2,2,5],5),null);
  assert.equal(gridToneTargets(new Uint8Array(5),lab),null);
  return 'fixed shade stock/ΔE coverage: 320 exhaustive small assignments; independently verified cut, exact alpha, zero/unknown distinction';
}
module.exports=test;
