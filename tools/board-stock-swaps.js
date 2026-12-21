'use strict';
/* Preregistered workshop lab; never loaded by the app. */
const {SRGB_LIN_LUT}=require('../public/js/colormath.js');
const {physicalSingles}=require('./pair-contrast.js');
const {assemblyEffort}=require('./assembly-effort.js');
const weights=[1,.25,.25],kernel=[.25,.5,.25],dirs=[[1,0],[-1,1],[0,1],[1,1]];
const clip=(i,n)=>Math.max(0,Math.min(i,n-1));
const opp=(r,g,b)=>[.2126*r+.7152*g+.0722*b,r-g,b-(r+g)/2];
const boardOf=(x,y,size)=>[Math.floor(x/size),Math.floor(y/size)];
function inventory(grid,w,h,size=29){
  if(grid.length!==w*h)throw new RangeError('inventory geometry');
  const boards=new Map();
  for(let i=0;i<grid.length;i++){
    const color=grid[i];if(color<0)continue;
    const [x,y]=boardOf(i%w,Math.floor(i/w),size),key=y*Math.ceil(w/size)+x;
    if(!boards.has(key))boards.set(key,new Map());
    const counts=boards.get(key);counts.set(color,(counts.get(color)||0)+1);
  }
  return [...boards].sort((a,b)=>a[0]-b[0]).map(([k,v])=>[k,[...v].sort((a,b)=>a[0]-b[0])]);
}
function makeFields(grid,targets,palette,w,h){
  const fine=new Float64Array(grid.length*3),far=new Float64Array(fine.length);
  for(let i=0;i<grid.length;i++){
    const c=grid[i];if(c<0)continue;
    for(let k=0;k<3;k++)fine[3*i+k]=palette[c][k]-targets[i][k];
  }
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x;
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
      const near=clip(y+dy,h)*w+clip(x+dx,w),scale=kernel[dy+1]*kernel[dx+1];
      for(let k=0;k<3;k++)far[3*i+k]+=scale*fine[3*near+k];
    }
  }
  return {fine,far};
}
function sumEnergy({fine,far}){
  let score=0;
  for(let i=0;i<fine.length;i++)score+=weights[i%3]*(.2*fine[i]**2+.8*far[i]**2);
  return score;
}
function physicalNeighbors(w,h,size){
  return Array.from({length:w*h},(_,i)=>{
    const x=i%w,y=Math.floor(i/w),near=[];
    if(x>0&&x%size!==0)near.push(i-1);
    if(x+1<w&&(x+1)%size!==0)near.push(i+1);
    if(y>0&&y%size!==0)near.push(i-w);
    if(y+1<h&&(y+1)%size!==0)near.push(i+w);
    return near;
  });
}
function localCount(grid,neighbors,points){
  let total=0;
  for(const i of points)if(grid[i]>=0&&!neighbors[i].some(j=>grid[j]===grid[i]))total++;
  return total;
}
// Only the two swapped cells and their same-board right neighbors can
// start or stop horizontal runs. Holes and board boundaries reset a run.
function rowMutationPoints(a,b,w,size){
  const points=new Set([a,b]);
  for(const i of [a,b]){
    const x=i%w;if(x+1<w&&(x+1)%size!==0)points.add(i+1);
  }
  return points;
}
function countStarts(grid,points,w,size){
  let count=0;
  for(const i of points){
    const x=i%w;
    if(grid[i]>=0&&(x%size===0||grid[i-1]!==grid[i]))count++;
  }
  return count;
}
function columnMutationPoints(a,b,w,h,size){
  const points=new Set([a,b]);
  for(const i of [a,b]){
    const y=Math.floor(i/w);if(y+1<h&&(y+1)%size!==0)points.add(i+w);
  }
  return points;
}
function countVerticalStarts(grid,points,w,size){
  let count=0;
  for(const i of points){
    const y=Math.floor(i/w);
    if(grid[i]>=0&&(y%size===0||grid[i-w]!==grid[i]))count++;
  }
  return count;
}
function rowGroups(grid,a,b,w,size){
  const rowOf=i=>i-i%w+Math.floor((i%w)/size)*size;
  let sum=0;
  for(const start of new Set([rowOf(a),rowOf(b)])){
    const distinct=new Set(),end=Math.min(start+size,start-start%w+w);
    for(let i=start;i<end;i++)if(grid[i]>=0)distinct.add(grid[i]);
    sum+=distinct.size;
  }
  return sum;
}
function refine(before,src,lin,w,h,size=29,policy='stock-only'){
  if(!['stock-only','guarded','craft-first','horizontal','horizontal+groups','both-strict','both-ledger'].includes(policy))throw new RangeError('unknown research policy');
  const twoAxes=policy==='both-strict'||policy==='both-ledger',ledger=policy==='both-ledger';
  const horizontal=policy==='horizontal'||policy==='horizontal+groups'||twoAxes,groups=policy==='horizontal+groups';

  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||!Number.isInteger(size)||size<1||before.length!==w*h||src.length!==w*h*4)throw new RangeError('invalid lab geometry');
  const palette=lin.map(v=>opp(...v));
  for(const i of before)if(!Number.isInteger(i)||i< -1||i>=palette.length)throw new RangeError('invalid physical color');
  const grid=Int32Array.from(before),n=grid.length;
  const targets=Array.from(grid,(_,i)=>opp(SRGB_LIN_LUT[src[i*4]],SRGB_LIN_LUT[src[i*4+1]],SRGB_LIN_LUT[src[i*4+2]]));
  const influence=Array.from(grid,()=>new Map());
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x;
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
      const from=clip(y+dy,h)*w+clip(x+dx,w),scale=kernel[dy+1]*kernel[dx+1],m=influence[from];
      m.set(i,(m.get(i)||0)+scale);
    }
  }
  const fields=makeFields(grid,targets,palette,w,h),{fine,far}=fields;
  const energyBefore=sumEnergy(fields),rounds=[];
  const neighbors=policy==='stock-only'?null:physicalNeighbors(w,h,size);
  const singletonStart=neighbors?physicalSingles(grid,w,h,size).physicalSingles:0;
  let singletonChange=0,horizontalChange=0,verticalChange=0,groupChange=0;
  const initialEffort=horizontal?assemblyEffort(grid,w,h,size):null;

  let tracked=energyBefore,swaps=0;
  for(let round=0;round<2;round++){
    let accepted=0;
    for(let q=0;q<n;q++){
      const a=round===0?q:n-1-q,ax=a%w,ay=Math.floor(a/w),[bx,by]=boardOf(ax,ay,size);
      for(const [dx,dy] of dirs){
        const x=ax+dx,y=ay+dy;
        if(x<0||x>=w||y>=h||Math.floor(x/size)!==bx||Math.floor(y/size)!==by)continue;
        const b=y*w+x,ca=grid[a],cb=grid[b];
        if(ca<0||cb<0||ca===cb)continue;
        const delta=palette[cb].map((v,k)=>v-palette[ca][k]);
        const impact=new Map(influence[a]);
        for(const [p,v] of influence[b])impact.set(p,(impact.get(p)||0)-v);
        let step=0;
        for(let k=0;k<3;k++){
          const d=delta[k];
          step+=.2*weights[k]*(2*d*(fine[3*a+k]-fine[3*b+k])+2*d*d);
        }
        for(const [p,s] of impact)for(let k=0;k<3;k++){
          const d=delta[k]*s;step+=.8*weights[k]*(2*d*far[3*p+k]+d*d);
        }
        if(policy==='craft-first'?tracked+step>energyBefore*1.035+1e-12:step>=-1e-12)continue;
        if(neighbors){
          const local=new Set([a,b,...neighbors[a],...neighbors[b]]);
          const oldSingles=localCount(grid,neighbors,local);
          const points=horizontal?rowMutationPoints(a,b,w,size):null;
          const vertical=twoAxes?columnMutationPoints(a,b,w,h,size):null;
          const priorRuns=horizontal?countStarts(grid,points,w,size):0;
          const priorVertical=twoAxes?countVerticalStarts(grid,vertical,w,size):0;
          const priorGroups=groups?rowGroups(grid,a,b,w,size):0;
          grid[a]=cb;grid[b]=ca;
          const localDelta=localCount(grid,neighbors,local)-oldSingles;
          const runDelta=horizontal?countStarts(grid,points,w,size)-priorRuns:0;
          const verticalDelta=twoAxes?countVerticalStarts(grid,vertical,w,size)-priorVertical:0;
          const groupDelta=groups?rowGroups(grid,a,b,w,size)-priorGroups:0;
          grid[a]=ca;grid[b]=cb;
          const breaksRunGuard=ledger?
            horizontalChange+runDelta>0||verticalChange+verticalDelta>0||runDelta+verticalDelta>0:
            runDelta>0||verticalDelta>0;
          if((policy==='craft-first'?localDelta>=0:localDelta>0)||breaksRunGuard||groupDelta>0)continue;
          singletonChange+=localDelta;horizontalChange+=runDelta;verticalChange+=verticalDelta;groupChange+=groupDelta;
        }
        for(let k=0;k<3;k++){fine[3*a+k]+=delta[k];fine[3*b+k]-=delta[k]}
        for(const [p,s] of impact)for(let k=0;k<3;k++)far[3*p+k]+=delta[k]*s;
        grid[a]=cb;grid[b]=ca;tracked+=step;swaps++;accepted++;
      }
    }
    rounds.push({accepted,tracked});
  }
  const energyAfter=sumEnergy(makeFields(grid,targets,palette,w,h));
  const cap=policy==='craft-first'?energyBefore*1.035:energyBefore;
  if(Math.abs(energyAfter-tracked)>1e-9*Math.max(1,energyAfter)||energyAfter>cap+1e-10)throw new Error('independent spatial objective disagrees');
  if(neighbors&&(singletonChange>0||physicalSingles(grid,w,h,size).physicalSingles-singletonStart!==singletonChange))
    throw new Error('independent physical singleton count disagrees');
  if(initialEffort){
    const finalEffort=assemblyEffort(grid,w,h,size);
    if(horizontalChange>0||finalEffort.horizontalRuns-initialEffort.horizontalRuns!==horizontalChange||
      twoAxes&&(verticalChange>0||finalEffort.verticalRuns-initialEffort.verticalRuns!==verticalChange)||
      groups&&(groupChange>0||finalEffort.rowColorGroups-initialEffort.rowColorGroups!==groupChange))
      throw new Error('independent physical row counts disagree');
  }
  return {grid,energyBefore,energyAfter,swaps,rounds};
}
const gates=Object.freeze({far:-.08,near:.15,edge:-.015,singleShare:.003,materialFar:.3,materialEdge:-.04,materialSingleShare:.02,holdoutMinimum:8});
function qualify(a,b){
  const d={far:b.farDE-a.farDE,near:b.nearDE-a.nearDE,edge:b.edgeF1-a.edgeF1,singleShare:b.physicalSingleShare-a.physicalSingleShare};
  return {delta:d,qualified:d.far<=gates.far&&d.near<=gates.near&&d.edge>=gates.edge&&d.singleShare<=gates.singleShare,
    material:d.far>gates.materialFar||d.edge<gates.materialEdge||d.singleShare>gates.materialSingleShare};
}
const physicalGates=Object.freeze({minAbsolute:3,minFraction:.10,near:.12,far:.15,edge:-.025,
  materialNear:.30,materialFar:.30,materialEdge:-.04,minCases:8});
function qualifyPhysical(a,b){
  const d={far:b.farDE-a.farDE,near:b.nearDE-a.nearDE,edge:b.edgeF1-a.edgeF1,singles:b.physicalSingles-a.physicalSingles};
  const must=Math.max(physicalGates.minAbsolute,Math.ceil(physicalGates.minFraction*a.physicalSingles));
  if(d.singles>0)throw new Error('the protected singleton count increased');
  return {delta:d,needReduction:must,
    qualified:d.singles<=-must&&d.far<=physicalGates.far&&d.near<=physicalGates.near&&d.edge>=physicalGates.edge,
    material:d.near>physicalGates.materialNear||d.far>physicalGates.materialFar||d.edge<physicalGates.materialEdge};
}
module.exports={inventory,refine,gates,qualify,qualifyPhysical,physicalGates};
