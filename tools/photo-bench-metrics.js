'use strict';
/* Offline research metrics intentionally independent of the optimizer.
   Gaussian approximations overlap and then score every cell; unlike CROWN,
   they are not the optimizer's disjoint fixed-block target. */
const CM=require('../public/js/colormath.js');
const {singletonStats}=require('../public/js/pipeline.js');
const tap=[1,4,6,4,1];
const clamp=(a,lo,hi)=>Math.max(lo,Math.min(hi,a));
const mean=xs=>xs.reduce((sum,x)=>sum+x,0)/xs.length;
const round=x=>+x.toFixed(5);
const order=(a,b)=>a-b;
const percentile=(xs,p)=>xs[Math.min(xs.length-1,Math.max(0,Math.ceil(xs.length*p)-1))];

function blur(raw,w,h,stride){
  const xPass=new Float64Array(raw.length),out=new Float64Array(raw.length);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const a=(y*w+x)*3;
    for(let k=-2;k<=2;k++){
      const l=(y*w+clamp(x+k*stride,0,w-1))*3,m=tap[k+2]/16;
      for(let c=0;c<3;c++)xPass[a+c]+=m*raw[l+c];
    }
  }
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const a=(y*w+x)*3;
    for(let k=-2;k<=2;k++){
      const l=(clamp(y+k*stride,0,h-1)*w+x)*3,m=tap[k+2]/16;
      for(let c=0;c<3;c++)out[a+c]+=m*xPass[l+c];
    }
  }
  return out;
}

function srgb(source){
  const out=new Float64Array(source.length*3/4);
  for(let i=0;i<source.length/4;i++){
    if(source[4*i+3]!==255)throw new Error('This photo benchmark accepts opaque photos only.');
    for(let channel=0;channel<3;channel++)out[3*i+channel]=CM.SRGB_LIN_LUT[source[4*i+channel]];
  }
  return out;
}
function labField(linear){
  const l=new Float64Array(linear.length),at=[0,0,0];
  for(let i=0;i<linear.length;i+=3){
    CM.linearToLabInto(at,linear[i],linear[i+1],linear[i+2]);l.set(at,i);
  }
  return l;
}
function gradients(lab,w,h){
  const size=w*h,x=new Float64Array(size),y=new Float64Array(size),g=new Float64Array(size);
  for(let j=1;j<h-1;j++)for(let i=1;i<w-1;i++){
    const k=(j*w+i),a=k*3, up=a-3*w, dn=a+3*w;
    x[k]=(lab[up+3]-lab[up-3]+2*(lab[a+3]-lab[a-3])+lab[dn+3]-lab[dn-3])/8;
    y[k]=(lab[dn-3]-lab[up-3]+2*(lab[dn]-lab[up])+lab[dn+3]-lab[up+3])/8;
    g[k]=Math.hypot(x[k],y[k]);
  }
  return {x,y,g};
}

function edgeScore(source,target,threshold,w,h){
  // Strong brightness edges by reference q85 (floor 1.5 L* per cell),
  // identical threshold for both sides; accept within one cell and 45
  // degrees of the directed reference gradient, not opposite polarity.
  function hits(a,b){
    let seen=0,found=0;
    for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
      const i=y*w+x;if(a.g[i]<threshold)continue;
      seen++;
      let good=false;
      for(let dy=-1;dy<=1&&!good;dy++)for(let dx=-1;dx<=1;dx++){
        const j=i+dy*w+dx;
        if(b.g[j]>=threshold&&a.x[i]*b.x[j]+a.y[i]*b.y[j]>=Math.SQRT1_2*a.g[i]*b.g[j]){
          good=true;break;
        }
      }
      if(good)found++;
    }
    return {seen,fraction:seen?found/seen:0};
  }
  const recall=hits(source,target),precision=hits(target,source);
  const r=recall.fraction,p=precision.fraction;
  return {edgeF1:round(r+p?2*r*p/(r+p):0),edgeRecall:round(r),edgePrecision:round(p),
    sourceEdges:recall.seen,targetEdges:precision.seen,edgeBias:round(mean(source.g.map((v,i)=>Math.abs(v-target.g[i]))))};
}
function delta(aF,bF){
  const vals=new Float64Array(aF.length/3);
  for(let i=0,j=0;i<aF.length;i+=3,j++)
    vals[j]=CM.deltaE2000(aF[i],aF[i+1],aF[i+2],bF[i],bF[i+1],bF[i+2]);
  return vals;
}

function referenceOf(source,w,h){
  if(source.length!==w*h*4||w<3||h<3)throw new Error('Expected a real photo grid at least 3 × 3.');
  const raw=srgb(source),near=labField(raw),smooth=blur(raw,w,h,1),large=blur(smooth,w,h,2);
  const edge=gradients(labField(smooth),w,h);
  const gs=[];
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++)gs.push(edge.g[y*w+x]);
  gs.sort(order);
  const ls=near.filter((_,i)=>i%3===0).sort();
  return {w,h,near,far:labField(large),edge,
    threshold:Math.max(1.5,percentile(gs,.85)),
    light:[.10,.50,.90].map(p=>round(percentile(ls,p)))};
}

function measure(ref,grid,pal,cap){
  const {w,h}=ref;
  if(grid.length!==w*h||w*h===0)throw new Error('Invalid result geometry');
  const colors=new Set(),linear=new Float64Array(w*h*3);
  for(let i=0;i<grid.length;i++){
    const idx=grid[i];
    if(!Number.isInteger(idx)||idx<0||idx>=pal.LIN.length)throw new Error('Invalid result color or lost opaque bead at '+i);
    colors.add(idx);for(let c=0;c<3;c++)linear[i*3+c]=pal.LIN[idx][c];
  }
  if(colors.size>cap)throw new Error('Hard color capacity exceeded: '+colors.size+' / '+cap);
  const local=delta(ref.near,labField(linear));
  const smooth=blur(linear,w,h,1);
  const far=delta(ref.far,labField(blur(smooth,w,h,2)));
  const edge=edgeScore(ref.edge,gradients(labField(smooth),w,h),ref.threshold,w,h);
  const m=singletonStats(grid,w,h);
  return {nearDE:round(mean(local)),nearP95:round(percentile(local.sort(),.95)),
    farDE:round(mean(far)),farP95:round(percentile(far.sort(),.95)),...edge,edgeThreshold:round(ref.threshold),
    colors:colors.size,beads:m.beads,singles:m.singletons,singleRate:round(m.singletons/m.beads)};
}
// Research proof: use the same operator as scoring, but lock a real
// target-gradient witness instead of all source edges at the same coordinate.
function signedEdgeWitnessMask(ref,grid,pal){
  const {w,h}=ref,linear=new Float64Array(w*h*3);
  if(grid.length!==w*h)throw new RangeError('invalid witness geometry');
  for(let i=0;i<w*h;i++){
    if(grid[i]<0||!pal.LIN[grid[i]])throw new RangeError('opaque earlier grid required');
    linear.set(pal.LIN[grid[i]],3*i);
  }
  const target=gradients(labField(blur(linear,w,h,1)),w,h),source=ref.edge;
  const mask=new Uint8Array(w*h),wanted=[];
  let referenceEdges=0;
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
    const i=y*w+x;if(source.g[i]<ref.threshold)continue;
    referenceEdges++;
    const options=[];
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
      const j=i+dy*w+dx;
      if(target.g[j]>=ref.threshold&&source.x[i]*target.x[j]+source.y[i]*target.y[j]>=Math.SQRT1_2*source.g[i]*target.g[j])options.push(j);
    }
    if(options.length)wanted.push({i,options});
  }
  const visit=(centre,fn)=>{
    const x=centre%w,y=Math.floor(centre/w);
    for(let yy=Math.max(y-3,0);yy<=Math.min(y+3,h-1);yy++)
      for(let xx=Math.max(x-3,0);xx<=Math.min(x+3,w-1);xx++)fn(yy*w+xx);
  };
  const witnesses=[];
  wanted.sort((a,b)=>a.options.length-b.options.length||a.i-b.i);
  for(const r of wanted){
    let candidate=-1,best=Infinity;
    for(const k of r.options){
      let added=0;visit(k,j=>{added+=1-mask[j]});
      if(added<best||added===best&&k<candidate){best=added;candidate=k}
    }
    assertWitness(candidate>=0);
    visit(candidate,k=>{mask[k]=1});
    witnesses.push([r.i,candidate]);
  }
  return {mask,witnesses,referenceEdges};
}
function assertWitness(condition){if(!condition)throw new Error('target edge witness unavailable')}
module.exports={referenceOf,measure,percentile,signedEdgeWitnessMask};
