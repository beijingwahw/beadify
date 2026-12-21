// Search kernel for the explicit preview; default quantization never calls it.
import {SRGB_LIN_LUT} from './colormath.js';
import {buildStructure} from './coarse-signed-structure.js';
const kernel=[.25,.5,.25],metric=[1,.25,.25],eps=1e-12,edgeWeight=.15;
const clamp=(v,n)=>Math.max(0,Math.min(v,n-1));
const opp=(r,g,b)=>[.2126*r+.7152*g+.0722*b,r-g,b-(r+g)/2];
const motifs=[[2,0,3,1],[1,3,0,2],[1,0,3,2],[2,3,0,1]];
const steps=[[1,0],[-1,1],[0,1],[1,1]];

function reconstruct(before,src,paletteLinear,w,h,opt={}){
  const {size=29,locked,stock,allowMotifs=true,coarseStructure=false}=opt;
  const n=w*h;
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||n>8192||
    !Number.isInteger(size)||size<1||!(before instanceof Int32Array)||before.length!==n||
    !(src instanceof Uint8ClampedArray)||src.length!==n*4||!Array.isArray(paletteLinear)||!paletteLinear.length||
    paletteLinear.some(v=>!Array.isArray(v)||v.length!==3||!v.every(c=>Number.isFinite(c)&&c>=0&&c<=1))||
    (locked!=null&&(!(locked instanceof Uint8Array)||locked.length!==n))||
    (stock!=null&&(stock.length!==paletteLinear.length||Array.from(stock).some(v=>!Number.isInteger(v)||v<0))))return {reason:'unsupported'};
  const palette=paletteLinear.map(v=>opp(...v)),luma=palette.map(v=>v[0]),use=new Uint32Array(palette.length);
  for(let i=0;i<n;i++){
    const v=before[i];
    if(v< -1||v>=palette.length||(v<0)!==(src[4*i+3]<128))return {reason:'invalid seed geometry'};
    if(v>=0&&++use[v]>(stock?.[v]??Infinity))return {reason:'infeasible seed stock'};
  }
  const grid=Int32Array.from(before);
  const structure=coarseStructure?buildStructure(before,src,paletteLinear,w,h):null;
  const targets=Array.from(grid,(_,i)=>opp(SRGB_LIN_LUT[src[4*i]],SRGB_LIN_LUT[src[4*i+1]],SRGB_LIN_LUT[src[4*i+2]]));
  const support=Array.from(grid,()=>[]),neighbor=Array.from(grid,()=>[]),edgeRefs=Array.from(grid,()=>[]);
  const board=Int32Array.from(grid,(_,i)=>Math.floor((i%w)/size)+Math.ceil(w/size)*Math.floor(Math.floor(i/w)/size));
  const edges=[];
  function addEdge(a,b,axis){
    if(grid[a]<0||grid[b]<0)return;
    const desired=targets[b][0]-targets[a][0],sign=Math.sign(desired),seed=(luma[before[b]]-luma[before[a]])*sign;
    const floor=Math.abs(desired)>=.08&&seed>=.2*Math.abs(desired)?Math.min(seed,.45*Math.abs(desired)):0;
    const physical=board[a]===board[b];
    if(physical){neighbor[a].push(b);neighbor[b].push(a)}
    const id=edges.length;edges.push({a,b,axis,physical,desired,sign,floor});
    edgeRefs[a].push(id);edgeRefs[b].push(id);
  }
  for(let p=0;p<n;p++){
    const x=p%w,y=Math.floor(p/w);
    if(x+1<w)addEdge(p,p+1,0);
    if(y+1<h)addEdge(p,p+w,1);
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
      const origin=clamp(y+dy,h)*w+clamp(x+dx,w);
      support[origin].push([p,kernel[dy+1]*kernel[dx+1]]);
    }
  }
  function buildFields(){
    const fine=new Float64Array(3*n),far=new Float64Array(3*n);
    for(let i=0;i<n;i++)if(grid[i]>=0)for(let k=0;k<3;k++)fine[3*i+k]=palette[grid[i]][k]-targets[i][k];
    for(let i=0;i<n;i++)for(const [p,s] of support[i])for(let k=0;k<3;k++)far[3*p+k]+=s*fine[3*i+k];
    return {fine,far};
  }
  const single=at=>grid[at]>=0&&!neighbor[at].some(j=>grid[j]===grid[at])?1:0;
  function audit(fields){
    let cost=0,horizontal=0,vertical=0,singles=0,filled=0,failed=0;
    for(let i=0;i<3*n;i++)cost+=metric[i%3]*(.20*fields.fine[i]**2+.80*fields.far[i]**2);
    for(let i=0;i<n;i++){if(grid[i]>=0)filled++;singles+=single(i)}
    for(const e of edges){
      const d=luma[grid[e.b]]-luma[grid[e.a]];
      if(e.floor&&d*e.sign+eps<e.floor)failed++;
      cost+=edgeWeight*(d-e.desired)**2;
      if(e.physical&&grid[e.a]===grid[e.b]){if(e.axis===0)horizontal++;else vertical++}
    }
    return {energy:cost,horizontalRuns:filled-horizontal,verticalRuns:filled-vertical,singles,failed};
  }
  const {fine,far}=buildFields(),initial=audit({fine,far});
  const stamps={near:new Uint32Array(n),far:new Uint32Array(n),edge:new Uint32Array(edges.length)};
  const delta=new Float64Array(3*n),farTouched=[],nearTouched=[],edgeTouched=[];
  const have=new Int32Array(4),after=new Int32Array(4),change=new Float64Array(12);
  let trail=initial.energy,trackedSingle=initial.singles,trackedH=initial.horizontalRuns,trackedV=initial.verticalRuns;
  let stamp=0,pairs=0,blocks=0,examined=0,boardShape=0,craftReject=0,edgeReject=0,coarseReject=0;
  const pair=[0,0],block=[0,0,0,0],flip=[1,0];
  function transaction(pos,perm,kind){
    const m=pos.length;
    for(let j=0;j<m;j++){const p=pos[j];if(grid[p]<0||locked?.[p]||board[p]!==board[pos[0]])return false;have[j]=grid[p]}
    let nonzero=false;
    for(let j=0;j<m;j++){after[j]=have[perm[j]];if(after[j]!==have[j])nonzero=true}
    if(!nonzero)return false;
    if(kind===4)boardShape++;
    examined++;stamp++;farTouched.length=0;nearTouched.length=0;edgeTouched.length=0;
    const collect=(i,mark,list)=>{if(mark[i]!==stamp){mark[i]=stamp;list.push(i)}};
    let de=0;
    for(let j=0;j<m;j++){
      const i=pos[j],old=have[j],next=after[j];
      if(old===next)continue;
      collect(i,stamps.near,nearTouched);
      for(const q of neighbor[i])collect(q,stamps.near,nearTouched);
      for(const e of edgeRefs[i])collect(e,stamps.edge,edgeTouched);
      for(let k=0;k<3;k++){
        const d=palette[next][k]-palette[old][k];
        change[3*j+k]=d;
        de+=.20*metric[k]*d*(2*fine[3*i+k]+d);
      }
      for(const [p,s] of support[i]){
        if(stamps.far[p]!==stamp){collect(p,stamps.far,farTouched);delta.fill(0,3*p,3*p+3)}
        for(let k=0;k<3;k++)delta[3*p+k]+=s*change[3*j+k];
      }
    }
    for(const p of farTouched)for(let k=0;k<3;k++){
      const idx=3*p+k,d=delta[idx];
      de+=.80*metric[k]*d*(2*far[idx]+d);
    }
    let dH=0,dV=0,dS=0;
    for(const i of nearTouched)dS-=single(i);
    for(let j=0;j<m;j++)grid[pos[j]]=after[j];
    const oldAt=i=>{for(let j=0;j<m;j++)if(pos[j]===i)return have[j];return grid[i]};
    let admissible=true;
    for(const id of edgeTouched){
      const e=edges[id],oldA=oldAt(e.a),oldB=oldAt(e.b),newA=grid[e.a],newB=grid[e.b];
      const v=luma[newB]-luma[newA],prior=luma[oldB]-luma[oldA];
      if(e.floor&&v*e.sign+eps<e.floor){edgeReject++;admissible=false;break}
      de+=edgeWeight*((v-e.desired)**2-(prior-e.desired)**2);
      if(e.physical){
        const trend=Number(oldA===oldB)-Number(newA===newB);
        if(e.axis===0)dH+=trend;else dV+=trend;
      }
    }
    if(admissible){
      for(const i of nearTouched)dS+=single(i);
      if(dH>0||dV>0||dS>0){craftReject++;admissible=false}
    }
    if(admissible&&de<-eps&&structure&&!structure.consider(pos,have,after)){coarseReject++;admissible=false}
    if(!admissible||de>=-eps){
      for(let j=0;j<m;j++)grid[pos[j]]=have[j];
      return false;
    }
    structure?.commit();
    for(let j=0;j<m;j++)if(have[j]!==after[j])for(let k=0;k<3;k++)fine[3*pos[j]+k]+=change[3*j+k];
    for(const p of farTouched)for(let k=0;k<3;k++)far[3*p+k]+=delta[3*p+k];
    trail+=de;trackedSingle+=dS;trackedH+=dH;trackedV+=dV;
    if(kind===4)blocks++;else pairs++;
    return true;
  }
  for(let pass=0;pass<2;pass++)for(let s=0;s<n;s++){
    const a=pass? n-1-s:s,x=a%w,y=Math.floor(a/w);
    if(grid[a]<0||locked?.[a])continue;
    if(allowMotifs&&x+1<w&&y+1<h){
      block[0]=a;block[1]=a+1;block[2]=a+w;block[3]=a+w+1;
      for(const shape of motifs)if(transaction(block,shape,4))break;
    }
    pair[0]=a;
    for(const [dx,dy] of steps){
      const xx=x+dx,yy=y+dy;
      if(xx<0||xx>=w||yy>=h)continue;
      pair[1]=yy*w+xx;
      transaction(pair,flip,2);
    }
  }
  const final=audit(buildFields());
  if(Math.abs(final.energy-trail)>1e-9*Math.max(1,final.energy)||final.failed||
    final.singles!==trackedSingle||final.horizontalRuns!==trackedH||final.verticalRuns!==trackedV||
    final.energy>initial.energy+eps||final.singles>initial.singles||
    final.horizontalRuns>initial.horizontalRuns||final.verticalRuns>initial.verticalRuns)return {reason:'verification'};
  if(!coarseStructure)return {grid,initial,final,pairs,blocks,examined,boardShape,craftReject,edgeReject};
  const coarseProof=structure?.verify(grid)||null;
  if(coarseProof?.mismatch||coarseProof?.violations)return {reason:'coarse contour verification'};
  return {grid,initial,final,pairs,blocks,examined,boardShape,craftReject,edgeReject,coarseReject,coarseProof};
}
export {reconstruct};
