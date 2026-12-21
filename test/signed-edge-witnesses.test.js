'use strict';
const assert=require('node:assert/strict');
const {SRGB_LIN_LUT}=require('../public/js/colormath.js');
const {referenceOf,measure,signedEdgeWitnessMask}=require('../tools/photo-bench-metrics.js');
const colors=[[20,33,150],[255,220,147],[98,40,20],[83,165,126]];
const pal={LIN:colors.map(c=>c.map(v=>SRGB_LIN_LUT[v]))};
let s=707;
const next=()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return s>>>16};
let edits=0,witnessCount=0;
for(const [w,h] of [[3,3],[9,8],[14,21],[29,22],[31,37],[53,37]]){
  for(let t=0;t<12;t++){
    const n=w*h,base=Int32Array.from({length:n},()=>next()%4),source=new Uint8ClampedArray(n*4);
    for(let i=0;i<n;i++){
      const idx=next()%4===0?next()%4:base[i];
      source.set([...colors[idx],255],4*i);
    }
    const ref=referenceOf(source,w,h),report=signedEdgeWitnessMask(ref,base,pal);
    assert.deepEqual(report,signedEdgeWitnessMask(ref,base,pal));
    const original=measure(ref,base,pal,4);
    assert.equal(original.sourceEdges,report.referenceEdges);
    if(report.referenceEdges)assert.equal(+((report.witnesses.length/report.referenceEdges).toFixed(5)),original.edgeRecall);
    for(const [i,j] of report.witnesses){
      assert.ok(Math.abs(i%w-j%w)<=1&&Math.abs(Math.floor(i/w)-Math.floor(j/w))<=1);
      const x=j%w,y=Math.floor(j/w);
      for(let yy=Math.max(0,y-3);yy<=Math.min(h-1,y+3);yy++)
        for(let xx=Math.max(0,x-3);xx<=Math.min(w-1,x+3);xx++)assert.ok(report.mask[yy*w+xx]);
    }
    for(let k=0;k<3;k++){
      const draft=Int32Array.from(base,(v,i)=>report.mask[i]?v:next()%4);
      assert.ok(measure(ref,draft,pal,4).edgeRecall>=original.edgeRecall-1e-12);
      edits+=draft.reduce((n,v,i)=>n+(v!==base[i]),0);
    }
    witnessCount+=report.witnesses.length;
  }
}
assert.ok(witnessCount>500&&edits>500);
console.log('signed-edge witness stencils: deterministic, exact previous reference coverage, no recall decline after arbitrary edits outside complete protected stencils');
