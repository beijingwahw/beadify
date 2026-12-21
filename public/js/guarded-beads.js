/* Optional proposal only: two guarded swaps never change the quantities
   per physical board and cannot touch user-confirmed rows. */
import {SRGB_LIN_LUT} from './colormath.js';
import {MAX_GUARDED_CELLS} from './guarded-beads-proof.js';
const weights=[1,.25,.25],kernel=[.25,.5,.25],dirs=[[1,0],[-1,1],[0,1],[1,1]];
const clip=(i,n)=>Math.max(0,Math.min(i,n-1));
const opp=(r,g,b)=>[.2126*r+.7152*g+.0722*b,r-g,b-(r+g)/2];
const boardOf=(x,y,size)=>[Math.floor(x/size),Math.floor(y/size)];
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
function* guardedSteps(before,src,lin,w,h,locked,size,slice){

  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||!Number.isInteger(size)||size<1||
    w*h>MAX_GUARDED_CELLS||!(before instanceof Int32Array)||before.length!==w*h||
    !(src instanceof Uint8ClampedArray)||src.length!==w*h*4||!Array.isArray(lin)||
    locked&&(!(locked instanceof Uint8Array)||locked.length!==w*h))return {reason:'not-available'};
  if(lin.some(v=>!Array.isArray(v)||v.length!==3||!v.every(Number.isFinite)))return {reason:'not-available'};
  const palette=lin.map(v=>opp(...v));
  for(const i of before)if(!Number.isInteger(i)||i< -1||i>=palette.length)return {reason:'not-available'};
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
  const energyBefore=sumEnergy(fields);
  const neighbors=physicalNeighbors(w,h,size);
  const rectangle=Array.from({length:n},(_,i)=>i),singletonStart=localCount(grid,neighbors,rectangle);
  let singletonChange=0;
  if(!singletonStart)return {reason:'no-gain'};

  let tracked=energyBefore,swaps=0;
  for(let round=0;round<2;round++){
    for(let q=0;q<n;q++){
      if(slice&&q>0&&q%slice===0)yield;
      const a=round===0?q:n-1-q,ax=a%w,ay=Math.floor(a/w),[bx,by]=boardOf(ax,ay,size);
      if(locked?.[a])continue;
      for(const [dx,dy] of dirs){
        const x=ax+dx,y=ay+dy;
        if(x<0||x>=w||y>=h||Math.floor(x/size)!==bx||Math.floor(y/size)!==by)continue;
        const b=y*w+x,ca=grid[a],cb=grid[b];
        if(ca<0||cb<0||ca===cb||locked?.[b])continue;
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
        if(step>=-1e-12)continue;
        const local=new Set([a,b,...neighbors[a],...neighbors[b]]);
        const oldSingles=localCount(grid,neighbors,local);
        grid[a]=cb;grid[b]=ca;
        const localDelta=localCount(grid,neighbors,local)-oldSingles;
        grid[a]=ca;grid[b]=cb;
        if(localDelta>0)continue;
        singletonChange+=localDelta;
        for(let k=0;k<3;k++){fine[3*a+k]+=delta[k];fine[3*b+k]-=delta[k]}
        for(const [p,s] of impact)for(let k=0;k<3;k++)far[3*p+k]+=delta[k]*s;
        grid[a]=cb;grid[b]=ca;tracked+=step;swaps++;
      }
    }
  }
  const energyAfter=sumEnergy(makeFields(grid,targets,palette,w,h));
  const singletonEnd=localCount(grid,neighbors,rectangle);
  if(Math.abs(energyAfter-tracked)>1e-9*Math.max(1,energyAfter)||energyAfter>energyBefore+1e-10||
    singletonEnd-singletonStart!==singletonChange||singletonChange>0)return {reason:'verification'};
  if(singletonChange===0)return {reason:'no-gain'};
  return {grid,energyBefore,energyAfter,swaps,singletonStart,singletonEnd};
}


// The normal Worker completes the exact same steps without queue boundaries.
export function optimizeGuarded(before,src,lin,w,h,locked=null,size=29){
  return guardedSteps(before,src,lin,w,h,locked,size,0).next().value;
}

// A few browsers cannot start a module Worker for an already cached resource
// when offline. Keep this compatibility path small, interruptible between
// slices, and loaded only on explicit user request after that failure.
export async function optimizeGuardedCooperative(before,src,lin,w,h,locked,active){
  if(w*h>4096)return {reason:'not-available'};
  const task=guardedSteps(before,src,lin,w,h,locked,29,128);
  while(active()){
    await new Promise(resolve=>setTimeout(resolve,0));
    if(!active())break;
    const next=task.next();
    if(next.done)return next.value;
  }
  return {reason:'cancelled'};
}
