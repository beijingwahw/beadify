/* Independent near/far appearance check for opaque cleanup proposals. */
import {SRGB_LIN_LUT,linearToLabInto,deltaE2000} from './colormath.js';

const t=[1,4,6,4,1],clamp=(x,n)=>Math.max(0,Math.min(x,n-1));
function blur(raw,w,h,stride){
  let a=new Float64Array(raw.length),out=new Float64Array(raw.length);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const dst=3*(y*w+x);
    for(let d=-2;d<=2;d++){
      const src=3*(y*w+clamp(x+d*stride,w)),val=t[d+2]/16;
      for(let k=0;k<3;k++)a[dst+k]+=val*raw[src+k];
    }
  }
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const dst=3*(y*w+x);
    for(let d=-2;d<=2;d++){
      const src=3*(clamp(y+d*stride,h)*w+x),val=t[d+2]/16;
      for(let k=0;k<3;k++)out[dst+k]+=val*a[src+k];
    }
  }
  return out;
}
function error(rgb,ref){
  const u=[0,0,0],v=[0,0,0];let sum=0;
  for(let i=0;i<ref.length;i+=3){
    linearToLabInto(u,ref[i],ref[i+1],ref[i+2]);
    linearToLabInto(v,rgb[i],rgb[i+1],rgb[i+2]);
    sum+=deltaE2000(...u,...v);
  }
  return sum/(ref.length/3);
}
export function compareMotifAppearance(sample,before,after,lin,w,h){
  const ref=new Float64Array(w*h*3),old=new Float64Array(ref.length),next=new Float64Array(ref.length);
  if(before.length!==w*h||after.length!==before.length||sample.length!==4*before.length)return null;
  for(let i=0;i<before.length;i++){
    if(sample[4*i+3]!==255||before[i]<0||after[i]<0||!lin[before[i]]||!lin[after[i]])return null;
    for(let k=0;k<3;k++)ref[3*i+k]=SRGB_LIN_LUT[sample[4*i+k]];
    old.set(lin[before[i]],3*i);next.set(lin[after[i]],3*i);
  }
  const distance=f=>blur(blur(f,w,h,1),w,h,2),targetFar=distance(ref);
  const near=error(next,ref)-error(old,ref),far=error(distance(next),targetFar)-error(distance(old),targetFar);
  return {near,far,allow:Number.isFinite(near)&&Number.isFinite(far)&&near<=.12&&far<=.15};
}
