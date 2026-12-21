'use strict';
/* Research-only: a certificate of material count, not color fidelity. */
const {rgbToLabInto,deltaE2000}=require('../public/js/colormath.js');
const sum=(ids,qty)=>ids.reduce((s,k)=>s+qty[k],0);
const eps=1e-9;
function certify(seats,stock,k,seed=[]){
  if(!Number.isSafeInteger(seats)||seats<1||seats>262144||!Array.isArray(stock)||!stock.length||stock.length>1024||
    !Number.isSafeInteger(k)||k<1||k>stock.length||!Array.isArray(seed)||new Set(seed).size!==seed.length||
    seed.length>k||seed.some(i=>!Number.isInteger(i)||i<0||i>=stock.length))return {reason:'unsupported'};
  if(stock.some(v=>!Number.isSafeInteger(v)||v<0))return {reason:'unverified-stock'};
  const qty=stock.map(v=>Math.min(v,seats));
  const ranked=Array.from(qty.keys()).filter(i=>qty[i]>0).sort((a,b)=>qty[b]-qty[a]||a-b);
  const reserve=ranked.slice(0,k),bound=sum(reserve,qty),selected=sum(seed,qty);
  if(selected>=seats)return {reason:'already-feasible',selected,bound,reserve,qty,ranked};
  if(bound<seats)return {reason:'infeasible',selected,bound,missing:seats-bound,reserve,qty,ranked};
  return {reason:'reserve-feasible',selected,bound,reserve,qty,ranked};
}
function chooseMaterialReserve(source,flatLab,stock,k,seed=[]){
  if(!(source instanceof Uint8ClampedArray)||source.length%4||source.length>1048576||
    !(flatLab instanceof Float64Array)||flatLab.length!==(stock?.length??0)*3||flatLab.some(v=>!Number.isFinite(v)))return {reason:'unsupported'};
  let seats=0;
  for(let i=3;i<source.length;i+=4)if(source[i]>=128)seats++;
  const c=certify(seats,stock,k,seed),{reason,selected,bound,reserve,qty,ranked}=c;
  if(reason!=='reserve-feasible')return {reason,selected,bound,missing:c.missing};
  // Midpoints of 96 equal occupied-rank strata, deterministic under crop/alpha.
  const n=Math.min(96,seats),labs=new Float64Array(n*3),weights=new Uint32Array(n),scratch=[0,0,0];
  const stratum=(i)=>Math.floor(i*seats/n),mid=i=>Math.floor((stratum(i)+stratum(i+1)-1)/2);
  let step=0,p=0;
  for(let i=0;i<source.length;i+=4){
    if(source[i+3]<128)continue;
    if(p<n&&step===mid(p)){
      rgbToLabInto(scratch,source[i],source[i+1],source[i+2]);
      labs.set(scratch,3*p);weights[p]=stratum(p+1)-stratum(p);p++;
    }
    step++;
  }
  const one=(i,j)=>deltaE2000(labs[3*i],labs[3*i+1],labs[3*i+2],flatLab[3*j],flatLab[3*j+1],flatLab[3*j+2]);
  const cols=new Array(stock.length),importance=[];
  for(const v of ranked){
    const d=cols[v]=Float64Array.from(weights,(_,i)=>one(i,v));let all=0;
    for(let i=0;i<n;i++)all+=weights[i]*d[i];
    importance.push([v,all]);
  }
  // Sensible blend of image-relevant colors, reserve and existing choices;
  // every cost still represents a physical catalog index. Verify capacity at
  // every step before scoring; a nice partial set is never reported feasible.
  importance.sort((a,b)=>a[1]-b[1]||a[0]-b[0]);
  const candidates=[...new Set([...reserve,...seed.filter(i=>qty[i]>0),...ranked.slice(0,32),...importance.slice(0,32).map(x=>x[0])])].sort((a,b)=>a-b);
  const colors=reserve.slice().sort((a,b)=>a-b);
  const first=new Float64Array(n),second=new Float64Array(n),owner=new Int32Array(n);
  const assign=()=>{
    first.fill(Infinity);second.fill(Infinity);owner.fill(-1);
    for(let k=0;k<colors.length;k++)for(let i=0;i<n;i++){
      const d=cols[colors[k]][i];
      if(d<first[i]){second[i]=first[i];first[i]=d;owner[i]=k}
      else if(d<second[i])second[i]=d;
    }
    let cost=0;for(let i=0;i<n;i++)cost+=weights[i]*first[i];return cost;
  };
  let capacity=sum(colors,qty),cost=assign(),initialCost=cost,changes=0;
  for(let pass=0;pass<2;pass++){
    let slot=-1,replacement=-1,best=cost;
    const live=new Set(colors);
    for(let a=0;a<colors.length;a++)for(const v of candidates){
      if(live.has(v)||capacity-qty[colors[a]]+qty[v]<seats)continue;
      const d=cols[v];let trial=0;
      for(let i=0;i<n;i++)trial+=weights[i]*Math.min(d[i],owner[i]===a?second[i]:first[i]);
      if(trial<best-eps){best=trial;slot=a;replacement=v}
    }
    if(slot<0)break;
    capacity+=qty[replacement]-qty[colors[slot]];
    colors[slot]=replacement;colors.sort((a,b)=>a-b);cost=assign();changes++;
  }
  if(sum(colors,qty)<seats||cost>initialCost+eps)throw new Error('invalid selected material reserve');
  return {reason:'reserve-feasible',seats,selected,bound,initial:reserve.slice().sort((a,b)=>a-b),
    colors,capacity,initialSketch:initialCost/seats,finalSketch:cost/seats,changes};
}
module.exports={certify,chooseMaterialReserve};
