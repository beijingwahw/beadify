'use strict';
const {SRGB_LIN_LUT,linearToSrgb255}=require('../public/js/colormath.js');
const Y=(s,i)=>.2126*s[3*i]+.7152*s[3*i+1]+.0722*s[3*i+2];
const light=y=>y>216/24389?116*Math.cbrt(y)-16:y*(24389/27);
function pairTargets(src,w,h,variant){
  if(src.length!==w*h*4||w*h===0||!['checker','signed'].includes(variant))throw new Error('invalid contrast target');
  const old=new Float64Array(w*h*3),next=new Float64Array(w*h*3),luma=new Float64Array(w*h),lum=new Float64Array(w*h);
  for(let i=0;i<w*h;i++){
    if(src[4*i+3]!==255)throw new Error('contrast study requires opaque cells');
    for(let k=0;k<3;k++)old[3*i+k]=SRGB_LIN_LUT[src[4*i+k]];
    luma[i]=Y(old,i);lum[i]=light(luma[i]);
  }
  next.set(old);
  const pairs=[];
  const room=(a,b,c)=>Math.min(1-old[3*a+c],old[3*b+c]);
  function put(a,b,change){
    pairs.push([a,b]);
    for(let k=0;k<3;k++){
      next[3*a+k]+=change[k];next[3*b+k]-=change[k];
    }
  }
  if(variant==='checker'){
    for(let y=0;y<h;y++)for(let x=0;x+1<w;x+=2){
      const i=y*w+x,j=i+1,a=y&1?j:i,b=y&1?i:j;
      put(a,b,[0,1,2].map(c=>.10*room(a,b,c)));
    }
  }else{
    const diff=(a,b)=>Math.abs(lum[a]-lum[b]);
    function existing(i,j){
      const strength=diff(i,j);
      if(strength<1.5||strength>12)return;
      const a=luma[i]>=luma[j]?i:j,b=a===i?j:i;
      const d=Math.min(.35*Math.abs(luma[i]-luma[j]),.020,room(a,b,0),room(a,b,1),room(a,b,2));
      if(d>0)put(a,b,[d,d,d]);
    }
    for(let y=0;y+1<h;y+=2)for(let x=0;x+1<w;x+=2){
      const a=y*w+x,b=a+1,c=a+w,d=c+1;
      if(diff(a,b)+diff(c,d)>=diff(a,c)+diff(b,d)){existing(a,b);existing(c,d)}
      else{existing(a,c);existing(b,d)}
    }
  }
  const data=new Uint8ClampedArray(src),n=w*h;
  let changed=0,maxMeanError=0,maxEncodedMeanError=0;
  for(let i=0;i<n;i++){
    let diff=false;
    for(let c=0;c<3;c++){
      const v=next[i*3+c];
      if(v< -1e-12||v>1+1e-12)throw new Error('contrast target escapes sRGB gamut');
      const byte=linearToSrgb255(v);
      diff=diff||byte!==src[4*i+c];data[4*i+c]=byte;
    }
    if(diff)changed++;
  }
  for(const [a,b] of pairs)for(let c=0;c<3;c++){
    const original=(old[3*a+c]+old[3*b+c])/2;
    maxMeanError=Math.max(maxMeanError,Math.abs((next[3*a+c]+next[3*b+c])/2-original));
    const encoded=(SRGB_LIN_LUT[data[4*a+c]]+SRGB_LIN_LUT[data[4*b+c]])/2;
    maxEncodedMeanError=Math.max(maxEncodedMeanError,Math.abs(encoded-original));
  }
  if(maxMeanError>1e-12)throw new Error('pair linear mean is not preserved');
  return {data,pairs:pairs.length,changed,maxMeanError,maxEncodedMeanError};
}
function physicalSingles(grid,w,h,size=29){
  if(grid.length!==w*h||!Number.isInteger(size)||size<1)throw new Error('invalid independent physical geometry');
  let singles=0,beads=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x,c=grid[i];if(c<0)continue;
    beads++;
    const shared=(x>0&&x%size!==0&&grid[i-1]===c)||(x+1<w&&(x+1)%size!==0&&grid[i+1]===c)||
      (y>0&&y%size!==0&&grid[i-w]===c)||(y+1<h&&(y+1)%size!==0&&grid[i+w]===c);
    if(!shared)singles++;
  }
  return {physicalSingles:singles,physicalSingleShare:beads?singles/beads:0};
}
const gates=Object.freeze({minEdgeF1:.020,maxPrecisionLoss:.020,maxFarIncrease:.100,maxNearIncrease:.150,maxSinglesIncrease:.005,defaultMinimum:12,materialFar:.30,materialSingles:.02});
function judge(base,test){
  const diff={edgeF1:test.edgeF1-base.edgeF1,edgePrecision:test.edgePrecision-base.edgePrecision,
    farDE:test.farDE-base.farDE,nearDE:test.nearDE-base.nearDE,
    physicalSingleShare:test.physicalSingleShare-base.physicalSingleShare};
  const breakage=[],tol=1e-9;
  if(diff.edgeF1+tol<gates.minEdgeF1)breakage.push('edge');
  if(diff.edgePrecision+tol< -gates.maxPrecisionLoss)breakage.push('precision');
  if(diff.farDE-tol>gates.maxFarIncrease)breakage.push('far');
  if(diff.nearDE-tol>gates.maxNearIncrease)breakage.push('near');
  if(diff.physicalSingleShare-tol>gates.maxSinglesIncrease)breakage.push('physical singles');
  return {diff,breakage,qualified:!breakage.length,material:diff.farDE>gates.materialFar+tol||diff.physicalSingleShare>gates.materialSingles+tol};
}
module.exports={pairTargets,physicalSingles,gates,judge};
