/* Post-color silhouette repair for optional review. Keep shared pegs
   byte-for-byte identical; fills use chart colors and actually free stock. */
import {rgbToLabInto,deltaE2000} from './colormath.js';

const MAX_FLIPS=64;
const MAX_DELTA_E=22;

// Capacitated minimum cost assignment on a small bipartite graph. Greedy
// nearest choices can consume the only color a later cell can use. Shortest
// augmenting paths can reassign those earlier choices without exceeding stock.
export function assignMatteColors(offers,capacities){
  const count=offers.length,colors=capacities.length;
  const source=0,left=1,right=1+count,sink=right+colors,n=sink+1;
  const graph=Array.from({length:n},()=>[]);
  function link(a,b,cap,cost,color=-1){
    const front={end:b,cap,cost,rev:graph[b].length,color};
    const back={end:a,cap:0,cost:-cost,rev:graph[a].length,color:-1};
    graph[a].push(front);graph[b].push(back);
  }
  for(let i=0;i<count;i++){
    link(source,left+i,1,0);
    for(const {color,cost} of offers[i])if(capacities[color]>0)link(left+i,right+color,1,cost,color);
  }
  for(let j=0;j<colors;j++)if(capacities[j]>0)link(right+j,sink,capacities[j],0);
  const potential=new Float64Array(n),distance=new Float64Array(n);
  const seen=new Uint8Array(n),from=new Int32Array(n),arc=new Int32Array(n);
  for(let sent=0;sent<count;sent++){
    distance.fill(Infinity);distance[source]=0;seen.fill(0);from.fill(-1);
    for(let j=0;j<n;j++){
      let u=-1,best=Infinity;
      for(let v=0;v<n;v++)if(!seen[v]&&distance[v]<best){u=v;best=distance[v]}
      if(u<0)break;
      seen[u]=1;
      // Settle all finite distances before updating potentials, not just the
      // sink. Remaining tentative distances could make the next residual
      // reduced arc cost negative.
      for(let k=0;k<graph[u].length;k++){
        const e=graph[u][k];if(!e.cap)continue;
        const d=best+e.cost+potential[u]-potential[e.end];
        if(d<distance[e.end]){distance[e.end]=d;from[e.end]=u;arc[e.end]=k}
      }
    }
    if(!Number.isFinite(distance[sink]))return null;
    for(let v=0;v<n;v++)if(Number.isFinite(distance[v]))potential[v]+=distance[v];
    for(let v=sink;v!==source;v=from[v]){
      const e=graph[from[v]][arc[v]];
      e.cap--;graph[v][e.rev].cap++;
    }
  }
  return offers.map((_,i)=>graph[left+i].find(e=>e.color>=0&&e.cap===0)?.color??-1);
}

export function repairFixedPalette({result,mask,src,w,h,pal,stock=null,maxDelta=MAX_DELTA_E}){
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||result.length!==w*h||mask.length!==w*h
    ||src.length!==w*h*4||!pal?.LAB||pal.LAB.length%3||!Number.isFinite(maxDelta)||maxDelta<0)
    throw new RangeError('repairFixedPalette: invalid image or palette shape');
  const n=pal.LAB.length/3;
  if(stock&&stock.length!==n)throw new RangeError('repairFixedPalette: stock must align to palette');
  const used=new Uint32Array(n),remaining=new Uint32Array(n),add=[],remove=[];
  for(let i=0;i<result.length;i++){
    const index=result[i],wanted=Boolean(mask[i]);
    if(index>=n||index< -1||!Number.isInteger(index))throw new RangeError('repairFixedPalette: invalid index');
    if(index>=0){used[index]++;if(wanted)remaining[index]++;else remove.push(i)}
    else if(wanted)add.push(i);
  }
  const declined=reason=>({applied:false,reason,grid:result,added:0,removed:0,maxDE:0});
  if(!add.length&&!remove.length)return declined('unchanged');
  if(add.length+remove.length>MAX_FLIPS)return declined('work-limit');
  const eligible=[];
  for(let k=0;k<n;k++)if(used[k])eligible.push(k);
  const cap=Int32Array.from(eligible,k=>{
    const have=stock?.[k];
    return have===undefined||have===-1?add.length:Math.min(add.length,Math.max(0,Math.floor(have)-remaining[k]));
  });
  const tmp=new Float64Array(3),offers=[];
  for(const i of add){
    rgbToLabInto(tmp,src[i*4],src[i*4+1],src[i*4+2]);
    const choices=[];
    for(let ci=0;ci<eligible.length;ci++){
      const k=eligible[ci],j=3*k;
      const d=deltaE2000(tmp[0],tmp[1],tmp[2],pal.LAB[j],pal.LAB[j+1],pal.LAB[j+2]);
      if(!Number.isFinite(d)||d>maxDelta)continue;
      if(cap[ci])choices.push({color:ci,cost:Math.round(d*1024),d});
    }
    if(!choices.length)return declined('no-suitable-color-in-stock');
    offers.push(choices);
  }
  const placement=assignMatteColors(offers,cap);
  if(!placement||placement.some(i=>i<0))return declined('no-complete-stock-assignment');
  const grid=new Int32Array(result);let maxDE=0;
  for(const i of remove)grid[i]=-1;
  for(let i=0;i<add.length;i++){
    grid[add[i]]=eligible[placement[i]];
    maxDE=Math.max(maxDE,offers[i].find(o=>o.color===placement[i]).d);
  }
  return {applied:true,reason:null,grid,added:add.length,removed:remove.length,maxDE};
}
