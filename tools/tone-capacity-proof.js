'use strict';
const {rgbToLab,deltaE2000}=require('../public/js/colormath.js');

// Research only. A cell joins every chosen physical colour within the declared
// error. Capacity is shared across cells; neither greedy nearest colour nor a
// sum of stock can establish that two different source tones won't compete.
function allocateGroups(groups,caps){
  const needed=groups.reduce((n,g)=>n+g.count,0),P=caps.length,G=groups.length;
  const sink=1+P+G,edges=Array.from({length:sink+1},()=>[]);
  const add=(a,b,n)=>{
    const f={to:b,rev:edges[b].length,n};
    edges[b].push({to:a,rev:edges[a].length,n:0});
    edges[a].push(f);return f;
  };
  const supply=caps.map((n,c)=>add(1+c,sink,Math.min(n,needed)));
  for(let i=0;i<G;i++){
    const g=groups[i],j=1+P+i;
    add(0,j,g.count);
    // N+1, not g.count: every finite source-side cut must include all
    // eligible colours of a reachable group, for a direct witness.
    for(const c of g.colors)add(j,1+c,needed+1);
  }
  const level=new Int32Array(edges.length),cursor=new Int32Array(edges.length),queue=new Int32Array(edges.length);
  const reach=()=>{
    level.fill(-1);level[0]=0;queue[0]=0;
    for(let i=0,j=1;i<j;i++){
      const at=queue[i];
      for(const e of edges[at])if(e.n>0&&level[e.to]<0){level[e.to]=level[at]+1;queue[j++]=e.to}
    }
    return level[sink]>=0;
  };
  const visit=(at,n)=>{
    if(at===sink)return n;
    for(;cursor[at]<edges[at].length;cursor[at]++){
      const e=edges[at][cursor[at]];
      if(e.n===0||level[e.to]!==level[at]+1)continue;
      const sent=visit(e.to,Math.min(n,e.n));
      if(sent){e.n-=sent;edges[e.to][e.rev].n+=sent;return sent}
    }
    return 0;
  };
  let covered=0;
  while(reach()){
    cursor.fill(0);
    for(let sent;(sent=visit(0,needed+1))>0;)covered+=sent;
  }
  const bottleneckGroups=groups.flatMap((_,i)=>level[1+P+i]>=0?[i]:[]);
  const bottleneckColors=caps.flatMap((_,i)=>level[1+i]>=0?[i]:[]);
  const demand=bottleneckGroups.reduce((n,i)=>n+groups[i].count,0);
  const stock=bottleneckColors.reduce((n,i)=>n+Math.min(needed,caps[i]),0);
  return {covered,missing:needed-covered,used:supply.map((e,i)=>Math.min(needed,caps[i])-e.n),
    witness:{groups:bottleneckGroups,colors:bottleneckColors,demand,stock}};
}

// Compute once per unique grid target colour, then compare thresholds and
// fixed K-colour sets without recomputing CIEDE2000. Alpha < 128 is no peg.
function gridToneTargets(src,lab){
  if(!(src instanceof Uint8Array||src instanceof Uint8ClampedArray)||!src.length||src.length%4||
    !(lab instanceof Float64Array)||!lab.length||lab.length%3||lab.some(x=>!Number.isFinite(x)))return null;
  const n=lab.length/3;
  const cache=new Map();
  for(let s=0;s<src.length;s+=4){
    if(src[s+3]<128)continue;
    const rgb=src[s]<<16|src[s+1]<<8|src[s+2];
    let row=cache.get(rgb);
    if(!row){
      const target=rgbToLab(src[s],src[s+1],src[s+2]);
      const dist=new Float64Array(n);
      for(let c=0;c<n;c++)dist[c]=deltaE2000(...target,lab[3*c],lab[3*c+1],lab[3*c+2]);
      row={count:0,dist};cache.set(rgb,row);
    }
    row.count++;
  }
  return {targets:[...cache.values()],colors:n};
}
function toneCapacity(samples,palette,stock,threshold){
  if(!samples||!Array.isArray(palette)||!palette.length||new Set(palette).size!==palette.length||
    !Number.isFinite(threshold)||threshold<0||!stock||stock.length!==samples.colors||
    Array.from(palette).some(i=>!Number.isInteger(i)||i<0||i>=samples.colors||!Number.isSafeInteger(stock[i])||stock[i]<0))return null;
  const packed=new Map();
  let direct=0,needed=0;
  for(const target of samples.targets){
    const colors=palette.flatMap((id,i)=>target.dist[id]<=threshold?[i]:[]);
    const k=colors.join(',');let g=packed.get(k);
    if(!g){g={colors,count:0};packed.set(k,g)}
    g.count+=target.count;needed+=target.count;
    if(!colors.length)direct+=target.count;
  }
  if(!needed)return null;
  const groups=[...packed.values()],caps=palette.map(i=>stock[i]);
  const x=allocateGroups(groups,caps);
  const quantity=Math.max(0,needed-caps.reduce((n,c)=>Math.min(needed,n+Math.min(needed,c)),0));
  return {...x,needed,direct,quantity,contention:x.missing-Math.max(quantity,direct),groups};
}
module.exports={allocateGroups,gridToneTargets,toneCapacity};
