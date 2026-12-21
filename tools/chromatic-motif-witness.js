'use strict';
const {SRGB_LIN_LUT,linearToLabInto}=require('../public/js/colormath.js');
const FILTER=[1,4,6,4,1];
const clamp=(v,n)=>Math.min(Math.max(v,0),n-1);
const cosine45=Math.SQRT1_2;
function lowPassLab(linear,w,h,stride=1){
  const row=new Float64Array(linear.length),out=new Float64Array(linear.length),tmp=[0,0,0];
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const d=3*(y*w+x);
    for(let k=-2;k<=2;k++){
      const s=3*(y*w+clamp(x+k*stride,w)),g=FILTER[k+2]/16;
      for(let c=0;c<3;c++)row[d+c]+=g*linear[s+c];
    }
  }
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const d=3*(y*w+x);tmp.fill(0);
    for(let k=-2;k<=2;k++){
      const s=3*(clamp(y+k*stride,h)*w+x),g=FILTER[k+2]/16;
      for(let c=0;c<3;c++)tmp[c]+=g*row[s+c];
    }
    linearToLabInto(tmp,tmp[0],tmp[1],tmp[2]);out.set(tmp,d);
  }
  return out;
}
function sourceLab(rgba,w,h,stride){
  if(rgba.length!==4*w*h)throw new RangeError('photo grid shape changed');
  const linear=new Float64Array(3*w*h);
  for(let i=0;i<w*h;i++){
    if(rgba[4*i+3]!==255)throw new RangeError('opaque-source research cohort only');
    for(let c=0;c<3;c++)linear[3*i+c]=SRGB_LIN_LUT[rgba[4*i+c]];
  }
  return lowPassLab(linear,w,h,stride);
}
function materialLab(grid,lin,w,h,stride){
  if(grid.length!==w*h)throw new RangeError('chart grid shape changed');
  const linear=new Float64Array(3*w*h);
  for(let i=0;i<w*h;i++){
    const c=lin[grid[i]];
    if(!c||c.length!==3)throw new RangeError('unknown or empty physical shade in opaque cohort');
    linear.set(c,3*i);
  }
  return lowPassLab(linear,w,h,stride);
}
const vector=(lab,i,j)=>[lab[3*j+1]-lab[3*i+1],lab[3*j+2]-lab[3*i+2]];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1];
function compareChromaticWitnesses(reference,prior,candidate,w,h,min=5){
  if([reference,prior,candidate].some(a=>a.length!==3*w*h))throw new RangeError('Lab comparison grid shape changed');
  const orientations=[];
  for(const across of [true,false]){
    const result={axis:across?'horizontal':'vertical',marked:0,retained:0,earlier:0,lost:0,gained:0,turned:0,faded:0,coherentLosses:0,longestLoss:0,examples:[]};
    const spans=across?w-1:h-1,length=across?h:w,offset=across?1:w;
    for(let p=0;p<spans;p++){
      let count=0,last=null,end=-1;
      const finish=()=>{
        if(count>=3){
          result.coherentLosses++;result.longestLoss=Math.max(result.longestLoss,count);
          if(result.examples.length<5)result.examples.push({col:(across?p:end-count+1)+1,row:(across?end-count+1:p)+1,length:count});
        }
        count=0;last=null;
      };
      for(let t=0;t<length;t++){
        const i=across?t*w+p:p*w+t,j=i+offset;
        const ref=vector(reference,i,j),s=Math.hypot(...ref);
        const L=Math.abs(reference[3*j]-reference[3*i]);
        if(s<min||s<2*L){finish();continue}
        result.marked++;
        function assess(v){
          const magnitude=Math.hypot(...v);
          if(magnitude<.6*s)return 0;
          return dot(ref,v)>=cosine45*s*magnitude?1:2;
        }
        const a=assess(vector(prior,i,j)),b=assess(vector(candidate,i,j));
        if(a===1)result.earlier++;
        if(b===1)result.retained++;
        if(a!==1&&b===1)result.gained++;
        if(a===1&&b!==1){
          result.lost++;if(b===2)result.turned++;else result.faded++;
          if(last&&dot(ref,last)<cosine45*s*Math.hypot(...last))finish();
          count++;end=t;last=ref;
        }else finish();
      }
      finish();
    }
    orientations.push(result);
  }
  return orientations;
}
module.exports={sourceLab,materialLab,compareChromaticWitnesses};
