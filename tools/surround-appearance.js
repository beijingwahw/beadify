'use strict';
/* Development-only display-appearance audit, not spectral material color. */
const assert=require('node:assert/strict');
const {buildHellwigCond,rgbToHellwig,rgbToHellwigJabInto}=require('../public/js/appearance.js');
const CONDITIONS=[
  {name:'ordinary',LA:64,Yb:20,surround:'average'},
  {name:'lower-adaptation',LA:12,Yb:20,surround:'average'},
  {name:'dim-surround',LA:4,Yb:10,surround:'dim'}
];
const toRgb=v=>{
  const x=Math.max(0,Math.min(1,v));
  return 255*(x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055);
};
const sum=v=>v.reduce((a,b)=>a+b,0),mean=v=>sum(v)/v.length;
const bounded=(x,n)=>Math.min(n-1,Math.max(0,x));
const tap=[1,4,6,4,1].map(v=>v/16);
const rgb=(value,c,a)=>rgbToHellwigJabInto(a,value,value,value,c);
const delta=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const midStep=cond=>{
  const a=[0,0,0],b=[0,0,0];rgb(96,cond,a);rgb(112,cond,b);return delta(a,b);
};
const states=CONDITIONS.map(c=>({...c,cond:buildHellwigCond(c.LA,c.Yb,c.surround)}));
const ordinaryStep=midStep(states[0].cond);
for(const s of states)s.scale=ordinaryStep/midStep(s.cond);

function blur(field,w,h,step){
  const row=new Float64Array(field.length),smooth=new Float64Array(field.length);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)for(let d=-2;d<=2;d++){
    const p=3*(y*w+x),q=3*(y*w+bounded(x+d*step,w)),weight=tap[d+2];
    for(let c=0;c<3;c++)row[p+c]+=field[q+c]*weight;
  }
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)for(let d=-2;d<=2;d++){
    const p=3*(y*w+x),q=3*(bounded(y+d*step,h)*w+x),weight=tap[d+2];
    for(let c=0;c<3;c++)smooth[p+c]+=row[q+c]*weight;
  }
  return smooth;
}
function perceptual(linear,state){
  const a=[0,0,0],out=new Float64Array(linear.length);
  for(let i=0;i<linear.length;i+=3){
    rgbToHellwigJabInto(a,toRgb(linear[i]),toRgb(linear[i+1]),toRgb(linear[i+2]),state.cond);
    for(let c=0;c<3;c++)out[i+c]=a[c]*state.scale;
  }
  return out;
}
function directions(p,w,h){
  const x=new Float64Array(w*h),y=new Float64Array(w*h),g=new Float64Array(w*h),lengths=[];
  for(let j=1;j<h-1;j++)for(let i=1;i<w-1;i++){
    const k=j*w+i,o=k*3,u=o-3*w,d=o+3*w;
    x[k]=(p[u+3]-p[u-3]+2*(p[o+3]-p[o-3])+p[d+3]-p[d-3])/8;
    y[k]=(p[d-3]-p[u-3]+2*(p[d]-p[u])+p[d+3]-p[u+3])/8;
    g[k]=Math.hypot(x[k],y[k]);lengths.push(g[k]);
  }
  lengths.sort((a,b)=>a-b);
  return {x,y,g,lim:Math.max(1.5,lengths[Math.ceil(lengths.length*.85)-1])};
}
function alignment(a,b,w,h){
  const lim=a.lim;
  function fraction(one,two){
    let n=0,hits=0;
    for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
      const i=y*w+x,s=one.g[i];if(s<lim)continue;n++;
      let good=false;
      for(let dy=-1;dy<=1&&!good;dy++)for(let dx=-1;dx<=1;dx++){
        const j=i+dy*w+dx,t=two.g[j];
        if(t>=lim&&one.x[i]*two.x[j]+one.y[i]*two.y[j]>=s*t*Math.SQRT1_2){good=true;break}
      }
      hits+=Number(good);
    }
    return [n,n?hits/n:0];
  }
  const [n,r]=fraction(a,b),[m,p]=fraction(b,a);
  return {edgeF1:n<8?null:r+p?2*r*p/(r+p):0,edgeRecall:n<8?null:r,sourceEdges:n,targetEdges:m,limit:lim};
}
function loss(a,b){
  const d=[];
  for(let i=0;i<a.length;i+=3)d.push(Math.hypot(a[i]-b[i],a[i+1]-b[i+1],a[i+2]-b[i+2]));
  return mean(d);
}
function fields(raw,w,h){
  const mid=blur(raw,w,h,1),far=blur(mid,w,h,2);
  return states.map(s=>({near:perceptual(raw,s),far:perceptual(far,s),edge:directions(perceptual(mid,s),w,h)}));
}
function scores(ref,chart,w,h){
  return fields(chart,w,h).map((v,i)=>({near:loss(ref[i].near,v.near),far:loss(ref[i].far,v.far),...alignment(ref[i].edge,v.edge,w,h)}));
}

function synthetic(){
  const a=[0,0,0];
  const w=18,h=18,n=w*h,neutral=new Float64Array(n*3).fill(.18),checker=new Float64Array(n*3);
  for(let i=0;i<n;i++)checker.fill(((i%w+Math.floor(i/w))%2)?.26:.10,3*i,3*i+3);
  const ref=fields(neutral,w,h),self=scores(ref,neutral,w,h),check=scores(ref,checker,w,h);
  assert.ok(self.every(r=>r.near===0&&r.far===0&&r.edgeF1===null));
  assert.ok(check.every(r=>r.near>0&&r.far<r.near*.1),'linear light spatial blur reduces an alternating high-frequency checker');
  for(const c of states){
    const spread=midStep(c.cond)*c.scale;assert.ok(Math.abs(spread-ordinaryStep)<1e-12);
    let last=-1;
    for(const v of [0,4,16,32,64,96,112,160,224,255]){
      rgb(v,c.cond,a);assert.ok(a[0]>last&&a.every(Number.isFinite));last=a[0];
    }
    const set=[60,113,167],r=rgbToHellwig(...set,c.cond),theta=r.h*Math.PI/180;
    rgbToHellwigJabInto(a,...set,c.cond);
    assert.ok(delta(a,[r.J,r.M*Math.cos(theta),r.M*Math.sin(theta)])<1e-9,'allocation-free matches the full set of correlates');
  }
  return {sameInputZero:true,grayMonotone:true,standardizedGrayStep:ordinaryStep,
    highFrequencyRatios:check.map(r=>r.far/r.near),threeCorrelateChecks:true};
}
module.exports={states,fields,scores,synthetic};
