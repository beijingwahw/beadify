/* An acceptance check, not the optimizer's loss. Measure signed contours of
   the sampled photo and both proposed grids at the same physical grid scale. */
import {SRGB_LIN_LUT,linearToLabInto} from './colormath.js';
const TAPS=[1/16,4/16,6/16,4/16,1/16],MIN_EDGES=8;
export const MAX_CONTOUR_LOSS=.04;
const lum=(r,g,b)=>r*.2126729+g*.7151522+b*.072175;
const clip=(x, max)=>Math.max(0,Math.min(max-1,x));
function gradients(input,w,h,allowed){
  // Blur in linear light before L*: three-channel convolution followed by the
  // linear Y projection is equivalent to projecting Y then convolving.
  const n=w*h,tmp=new Float64Array(n),light=new Float64Array(n);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x;
    for(let dx=-2;dx<=2;dx++)tmp[i]+=TAPS[dx+2]*input[y*w+clip(x+dx,w)];
  }
  const lab=[0,0,0],whiteSum=lum(1,1,1);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    let Y=0;
    for(let dy=-2;dy<=2;dy++)Y+=TAPS[dy+2]*tmp[clip(y+dy,h)*w+x];
    // D65 L* only depends on Y. Drive the common conversion along neutral
    // gray so its white point and low-light toe stay the same as the solver.
    const neutral=Y/whiteSum;
    linearToLabInto(lab,neutral,neutral,neutral);
    light[y*w+x]=lab[0];
  }
  const gx=new Float64Array(n),gy=new Float64Array(n),strength=new Float64Array(n);
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
    const i=y*w+x,u=i-w,d=i+w;if(!allowed[i])continue;
    gx[i]=(light[u+1]-light[u-1]+2*(light[i+1]-light[i-1])+light[d+1]-light[d-1])/8;
    gy[i]=(light[d-1]-light[u-1]+2*(light[d]-light[u])+light[d+1]-light[u+1])/8;
    strength[i]=Math.hypot(gx[i],gy[i]);
  }
  return {gx,gy,strength};
}
function coverage(a,b,w,h,lim){
  let hit=0,seen=0;
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
    const i=y*w+x,s=a.strength[i];if(s<lim)continue;
    seen++;let same=false;
    for(let dy=-1;dy<=1&&!same;dy++)for(let dx=-1;dx<=1;dx++){
      const j=i+w*dy+dx,t=b.strength[j];
      if(t>=lim&&a.gx[i]*b.gx[j]+a.gy[i]*b.gy[j]>=s*t*Math.SQRT1_2){same=true;break}
    }
    if(same)hit++;
  }
  return seen?hit/seen:0;
}
export function compareGuardedContours(sample,before,after,palette,w,h){
  const n=w*h;
  if(w<3||h<3||sample.length!==4*n||before.length!==n||after.length!==n)return null;
  const source=new Float64Array(n),old=new Float64Array(n),next=new Float64Array(n),good=new Uint8Array(n);
  const paletteY=palette.map(p=>lum(...p));
  let holes=false;
  for(let i=0;i<n;i++){
    const a=before[i],b=after[i];
    if(a<0||b<0||sample[i*4+3]!==255){holes=true;continue}
    if(!Number.isFinite(paletteY[a])||!Number.isFinite(paletteY[b]))return null;
    good[i]=1;
    source[i]=lum(SRGB_LIN_LUT[sample[i*4]],SRGB_LIN_LUT[sample[i*4+1]],SRGB_LIN_LUT[sample[i*4+2]]);
    old[i]=paletteY[a];next[i]=paletteY[b];
  }
  // A derivative of a five-tap blur needs its full radius-three window.
  // The summed mask answers the same clipped-square test without repeatedly
  // scanning up to 49 cells for every peg on a cutout photo.
  const allowed=new Uint8Array(n),weights=[];
  if(!holes)allowed.fill(1);
  else{
    const stride=w+1,integral=new Uint32Array(stride*(h+1));
    for(let y=0;y<h;y++){
      let sum=0;
      for(let x=0;x<w;x++){
        sum+=1-good[y*w+x];
        integral[(y+1)*stride+x+1]=integral[y*stride+x+1]+sum;
      }
    }
    for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
      const lo=Math.max(0,x-3),hi=Math.min(w,x+4);
      const a=Math.max(0,y-3)*stride,b=Math.min(h,y+4)*stride;
      if(integral[b+hi]-integral[a+hi]-integral[b+lo]+integral[a+lo]===0)allowed[y*w+x]=1;
    }
  }
  // Border gradients aren't read. The reference threshold also excludes
  // them, even when the opaque fast path considers every sample valid.
  const ref=gradients(source,w,h,allowed);
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
    const i=y*w+x;if(allowed[i])weights.push(ref.strength[i]);
  }
  if(!weights.length)return null;
  weights.sort((a,b)=>a-b);
  const lim=Math.max(1.5,weights[Math.ceil(weights.length*.85)-1]),count=weights.filter(v=>v>=lim).length;
  if(count<MIN_EDGES)return null;
  const check=grid=>{
    const edges=gradients(grid,w,h,allowed),r=coverage(ref,edges,w,h,lim),p=coverage(edges,ref,w,h,lim);
    return r+p?2*r*p/(r+p):0;
  };
  const a=check(old),b=check(next);
  return {before:a,after:b,referenceEdges:count,block:a-b>MAX_CONTOUR_LOSS};
}
