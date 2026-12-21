/* Same-source independent proof for optional cutout recoloring, never the default converter. */
import {SRGB_LIN_LUT as linear,linearToLabInto,deltaE2000} from './colormath.js';
const taps=[1,4,6,4,1],clamp=(x,n)=>Math.max(0,Math.min(x,n-1));
const limits=Object.freeze({near:.12,far:.15});
function matteRim(grid,sample,w,h){
  const n=w*h;
  if(grid.length!==n||sample.length!==4*n)return null;
  const rim=new Uint8Array(n);
  let occupied=0,edges=0,part=0;
  for(let i=0;i<n;i++){
    if(grid[i]<0)continue;
    occupied++;
    const x=i%w,y=Math.floor(i/w);
    const exposed=(x>0&&grid[i-1]<0)||(x+1<w&&grid[i+1]<0)||
      (y>0&&grid[i-w]<0)||(y+1<h&&grid[i+w]<0);
    const partial=sample[4*i+3]!==255;
    if(exposed)edges++;
    if(partial)part++;
    if(exposed||partial)rim[i]=1;
  }
  return {occupied,edges,part,rim};
}
function sameRim(sample,before,after,w,h){
  if(before.length!==after.length)return false;
  const shape=matteRim(before,sample,w,h);
  return !!shape&&shape.occupied>0&&shape.occupied<before.length&&shape.rim.every((on,i)=>!on||before[i]===after[i]);
}
function blur(input,w,h,stride,channels){
  const tmp=new Float64Array(input.length),out=new Float64Array(input.length);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const o=(y*w+x)*channels;
    for(let k=-2;k<=2;k++){
      const p=(y*w+clamp(x+k*stride,w))*channels,f=taps[k+2]/16;
      for(let c=0;c<channels;c++)tmp[o+c]+=input[p+c]*f;
    }
  }
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const o=(y*w+x)*channels;
    for(let k=-2;k<=2;k++){
      const p=(clamp(y+k*stride,h)*w+x)*channels,f=taps[k+2]/16;
      for(let c=0;c<channels;c++)out[o+c]+=tmp[p+c]*f;
    }
  }
  return out;
}
function score(target,view,weight){
  let sum=0,total=0;
  const lab=[0,0,0],actual=[0,0,0];
  for(let i=0;i<weight.length;i++){
    const a=weight[i],o=3*i;if(a<=0)continue;
    total+=a;
    linearToLabInto(lab,target[o],target[o+1],target[o+2]);
    linearToLabInto(actual,view[o],view[o+1],view[o+2]);
    sum+=a*deltaE2000(...lab,...actual);
  }
  return sum/total;
}
function appearance(sample,before,after,palette,w,h){
  const n=w*h;
  if(!n||before.length!==n||after.length!==n||sample.length!==4*n)return null;
  const weights=Float64Array.from(before,v=>v>=0?1:0);
  if(!weights.some(v=>v))return null;
  for(let i=0;i<n;i++){
    if(weights[i]!==Number(after[i]>=0))return null;
    if((sample[4*i+3]>=128)!==(before[i]>=0))return null;
    if(before[i]>=0&&(!palette[before[i]]||!palette[after[i]]))return null;
  }
  const far=(a,k)=>blur(blur(a,w,h,1,k),w,h,2,k),farWeight=far(weights,1);
  const plates=[.10,.80].map(plate=>{
    const a=new Float64Array(3*n),b=new Float64Array(3*n),c=new Float64Array(3*n);
    for(let i=0;i<n;i++){
      const alpha=sample[4*i+3]/255,back=(1-alpha)*plate;
      for(let k=0;k<3;k++){
        const p=3*i+k;
        a[p]=alpha*linear[sample[4*i+k]]+back;
        b[p]=weights[i]?palette[before[i]][k]:plate;
        c[p]=weights[i]?palette[after[i]][k]:plate;
      }
    }
    const targetFar=far(a,3);
    const nearBefore=score(a,b,weights),nearAfter=score(a,c,weights);
    const farBefore=score(targetFar,far(b,3),farWeight),farAfter=score(targetFar,far(c,3),farWeight);
    const near=nearAfter-nearBefore,farDiff=farAfter-farBefore;
    return {plate,nearBefore,nearAfter,farBefore,farAfter,near,far:farDiff,
      pass:Number.isFinite(near+farDiff)&&near<=limits.near&&farDiff<=limits.far};
  });
  return {plates,pass:plates.every(x=>x.pass)};
}
export {matteRim,sameRim,appearance as compareCutoutAppearance,limits};
