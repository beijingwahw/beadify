'use strict';
const assert=require('node:assert/strict');
const {allocateGroups}=require('./tone-capacity-proof.js');
const {deltaE2000}=require('../public/js/colormath.js');
const spec=Object.freeze({board:29,lockedRows:2,edgeFloor:10,arcFloor:6,edgesPerBoard:64,thresholds:[8,12,18]});

function bound(pairs,caps){
 const live=[],local=[];
 for(let i=0;i<pairs.length;i++){
  const possible=pairs[i].filter(([a,b])=>caps[a]>0&&caps[b]>0&&(a!==b||caps[a]>=2));
  if(!possible.length){local.push(i);continue;}
  const group=(axis)=>[...new Set(possible.map(v=>v[axis]))].sort((a,b)=>a-b);
  live.push({i,a:group(0),b:group(1)});
 }
 const groups=live.flatMap(v=>[{count:1,colors:v.a},{count:1,colors:v.b}]);
 const flow=allocateGroups(groups,caps);
 const witness=flow.witness;
 assert.deepEqual([...new Set(witness.groups.flatMap(k=>groups[k].colors))].sort((a,b)=>a-b),witness.colors);
 assert.equal(witness.demand-witness.stock,flow.missing);
 assert.equal(flow.used.reduce((s,c)=>s+c,0),flow.covered);
 assert.ok(flow.used.every((v,k)=>v<=caps[k]));
 return {local,covered:flow.covered,uncovered:flow.missing,contention:Math.ceil(flow.missing/2),
  lower:local.length+Math.ceil(flow.missing/2),remaining:2*live.length,witness:{...witness,
   endpoints:witness.groups.map(k=>[live[k/2|0].i,k%2])}};
}
function controls(){
 function brute(pairs,caps){
  const remaining=caps.slice();
  let best=0;
  function rec(i,count){
   if(i===pairs.length){best=Math.max(best,count);return}
   rec(i+1,count);
   for(const [a,b] of pairs[i]){
    if(!remaining[a])continue;
    remaining[a]--;
    if(remaining[b]){
     remaining[b]--;rec(i+1,count+1);remaining[b]++;
    }
    remaining[a]++;
   }
  }
  rec(0,0);
  return pairs.length-best;
 }
 const contentious=[[[0,1]],[[0,2]]];
 const tight=bound(contentious,[1,2,2]);
 assert.equal(tight.local.length,0);assert.equal(tight.lower,1);assert.equal(tight.covered,3);assert.equal(brute(contentious,[1,2,2]),1);
 const hidden=[[[0,1],[2,3]],[[0,3],[2,1]]];
 const relaxation=bound(hidden,[1,1,1,1]);
 assert.equal(relaxation.lower,0);assert.equal(relaxation.covered,4);assert.equal(brute(hidden,[1,1,1,1]),1);
 const local=bound([[[0,0]],[[1,2]]],[1,1,1]);
 assert.equal(local.local.length,1);assert.equal(local.contention,0);assert.equal(local.lower,1);
 let seed=11997;
 const rnd=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed>>>16)%n;};
 let strict=0,tightBounds=0;
 for(let i=0;i<200;i++){
  const caps=Array.from({length:4},()=>rnd(4)),pairs=Array.from({length:2+rnd(5)},()=>Array.from({length:rnd(6)},()=>[rnd(4),rnd(4)]));
  const measured=bound(pairs,caps).lower,exact=brute(pairs,caps);
  assert.ok(measured<=exact,'the required losses can never exceed the true optimum');
  if(exact>measured)strict++; else tightBounds++;
 }
 assert.ok(strict>0&&tightBounds>0);
 return {controls:200,tightBounds,strictRelaxations:strict,
  sharedOneMandatoryFailure:tight.lower,couplingCounterexampleTrueFailures:1,couplingRelaxationCertifiedFailures:relaxation.lower,
  noTwoSameColourFromOneAvailable:local.lower};
}
const diff=(p,i,q,j)=>deltaE2000(p[i],p[i+1],p[i+2],q[j],q[j+1],q[j+2]);
const number=x=>+x.toFixed(6);
function photograph(g,ref,palette,w,h){
 assert.equal(g.length,w*h);
 assert.equal(ref.length,3*w*h);
 const rows=[];
 for(let top=0;top<h;top+=spec.board)for(let left=0;left<w;left+=spec.board){
  const yEnd=Math.min(h,top+spec.board),xEnd=Math.min(w,left+spec.board),c=Array(palette.length/3).fill(0),alternatives=[];
  for(let y=top+spec.lockedRows;y<yEnd;y++)for(let x=left;x<xEnd;x++){
   const i=y*w+x;assert.ok(g[i]>=0&&g[i]<c.length);c[g[i]]++;
   for(const j of [(x+1<xEnd)?i+1:-1,(y+1<yEnd)?i+w:-1]){
    if(j<0)continue;
    const v=ref[3*j]-ref[3*i];
    if(Math.abs(v)>=spec.edgeFloor)alternatives.push({i,j,sign:Math.sign(v),contrast:Math.abs(v)});
   }
  }
  alternatives.sort((a,b)=>b.contrast-a.contrast||a.i-b.i||a.j-b.j);
  const taken=new Set(),edges=[];
  for(const a of alternatives){
   if(edges.length===spec.edgesPerBoard)break;
   if(taken.has(a.i)||taken.has(a.j))continue;
   taken.add(a.i);taken.add(a.j);edges.push(a);
  }
  assert.equal(taken.size,2*edges.length);
  const available=c.flatMap((v,k)=>v>0?[k]:[]);
  const dists=i=>new Map(available.map(k=>[k,diff(ref,3*i,palette,3*k)]));
  const calc=edges.map(e=>({...e,endA:dists(e.i),endB:dists(e.j)}));
  const results={};
  let last=Infinity;
  for(const t of spec.thresholds){
   const options=calc.map(({sign,endA,endB})=>{
    const a=available.filter(k=>endA.get(k)<=t),b=available.filter(k=>endB.get(k)<=t);
    return a.flatMap(u=>b.filter(v=>sign*(palette[3*v]-palette[3*u])>=spec.arcFloor).map(v=>[u,v]));
   });
   const proof=bound(options,c);
   const actual=edges.map(({i,j},k)=>options[k].some(([a,b])=>a===g[i]&&b===g[j]));
   const actualFails=actual.filter(x=>!x).length;
   // A working subset consumes 2 endpoints per fully preserved edge and is
   // therefore also feasible for the projection max-flow relaxation.
   assert.ok(actualFails>=proof.lower&&proof.lower<=last);last=proof.lower;
   results[t]={...proof,actualFails,actualPass:actual.length-actualFails,
    actualCompliant:actual,distinctPairOptions:options.map(p=>p.length)};
  }
  rows.push({board:[left/spec.board,top/spec.board],stock:c,edges:edges.map(e=>({...e,contrast:number(e.contrast)})),results});
 }
 return rows;
}
module.exports={spec,bound,controls,photograph};
if(require.main===module)console.log(JSON.stringify(controls()));
