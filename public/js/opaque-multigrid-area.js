/* Exact-byte area sampling for several bounded opaque photo grids.
   This prototype is not called by the ordinary conversion path. */
import {SRGB_LIN_LUT as L,linearToSrgb255 as byte} from './colormath.js';
const E=1e-7,MAX_SOURCE=2048,MAX_CELLS=150000;
const span=(n,d)=>{
 const ratio=n/d;
 return Float64Array.from({length:d+1},(_,i)=>Math.min(n,i*ratio));
};
function exactCell(src,sw,sh,w,h,x,y,out){
 const sx=sw/w,sy=sh/h,x0=x*sx,x1=(x+1)*sx,y0=y*sy,y1=(y+1)*sy;
 let r=0,g=0,b=0,z=0;
 for(let j=Math.floor(y0);j<Math.min(sh,Math.ceil(y1));j++){
  const vy=Math.min(y1,j+1)-Math.max(y0,j);
  if(vy<=0)continue;
  for(let i=Math.floor(x0);i<Math.min(sw,Math.ceil(x1));i++){
   const vx=Math.min(x1,i+1)-Math.max(x0,i);
   if(vx<=0)continue;
   const weight=vx*vy,k=(j*sw+i)*4;
   r+=L[src[k]]*weight;g+=L[src[k+1]]*weight;b+=L[src[k+2]]*weight;z+=weight;
  }
 }
 const k=(y*w+x)*4;
 out[k]=byte(r/z);out[k+1]=byte(g/z);out[k+2]=byte(b/z);out[k+3]=255;
}
function compileOpaque(src,sw,sh,targets,mode='area'){
 if(mode!=='area')return {reason:'unsupported sampling mode'};
 if(!Number.isInteger(sw)||!Number.isInteger(sh)||sw<1||sh<1||sw>MAX_SOURCE||sh>MAX_SOURCE||
   !(src instanceof Uint8ClampedArray)||src.length!==4*sw*sh||!Array.isArray(targets)||!targets.length||targets.length>5)
  return {reason:'unsupported source'};
 let cells=0;
 for(const shape of targets){
  if(!Array.isArray(shape)||shape.length!==2)return {reason:'unsupported target'};
  const [w,h]=shape;
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w>sw||h>sh)return {reason:'unsupported target'};
  cells+=w*h;
 }
 if(cells>MAX_CELLS)return {reason:'budget'};
 const P=targets.map(([w,h])=>{
  const X=span(sw,w),Y=span(sh,h);
  const k=new Int32Array(2*sh);k.fill(-1);
  const weight=new Float64Array(2*sh),area=new Float64Array(3*w*h);
  for(let y=0;y<h;y++)for(let sy=Math.floor(Y[y]);sy<Math.min(sh,Math.ceil(Y[y+1]));sy++){
   const v=Math.min(Y[y+1],sy+1)-Math.max(Y[y],sy);
   if(v<=0)continue;
   const slot=2*sy+(k[2*sy]<0?0:1);
   if(k[slot]>=0)throw new Error('source row spans more than two output rows');
   k[slot]=3*w*y;weight[slot]=v;
  }
  return {w,h,X,Y,k,weight,area};
 });
 const r=new Float64Array(sw+1),g=new Float64Array(sw+1),b=new Float64Array(sw+1);
 const integral=(sum,x,frac)=>sum[x]+(frac?(sum[x+1]-sum[x])*frac:0);
 for(let y=0;y<sh;y++){
  for(let x=1;x<=sw;x++){
   const at=(y*sw+x-1)*4;if(src[at+3]!==255)return {reason:'alpha'};
   r[x]=r[x-1]+L[src[at]];g[x]=g[x-1]+L[src[at+1]];b[x]=b[x-1]+L[src[at+2]];
  }
  for(const p of P){
   let lastR=0,lastG=0,lastB=0;
   const k0=p.k[2*y],k1=p.k[2*y+1],v0=p.weight[2*y],v1=p.weight[2*y+1];
   for(let u=0;u<p.w;u++){
    const j=p.X[u+1],x=Math.floor(j),f=j-x,ix=3*u;
    const rr=integral(r,x,f),gg=integral(g,x,f),bb=integral(b,x,f);
    const dr=rr-lastR,dg=gg-lastG,db=bb-lastB;
    if(k0>=0){p.area[k0+ix]+=dr*v0;p.area[k0+ix+1]+=dg*v0;p.area[k0+ix+2]+=db*v0}
    if(k1>=0){p.area[k1+ix]+=dr*v1;p.area[k1+ix+1]+=dg*v1;p.area[k1+ix+2]+=db*v1}
    lastR=rr;lastG=gg;lastB=bb;
   }
  }
 }
 const stable=v=>{const lo=byte(v-E),hi=byte(v+E);return lo===hi?lo:-1};
 let fallback=0;
 const grids=P.map(({w,h,X,Y,area})=>{
  // Identity grids retain exact bytes via the already validated original.
  if(w===sw&&h===sh)return src.slice();
  const data=new Uint8ClampedArray(4*w*h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const i=y*w+x,normal=(X[x+1]-X[x])*(Y[y+1]-Y[y]);
   const rr=stable(area[3*i]/normal),gg=stable(area[3*i+1]/normal),bb=stable(area[3*i+2]/normal);
   if(rr<0||gg<0||bb<0){fallback++;exactCell(src,sw,sh,w,h,x,y,data)}
   else {data[4*i]=rr;data[4*i+1]=gg;data[4*i+2]=bb;data[4*i+3]=255}
  }
  return data;
 });
 const scratch=r.byteLength+g.byteLength+b.byteLength+grids.reduce((n,t)=>n+t.byteLength,0)+P.reduce((n,p)=>n+
  p.X.byteLength+p.Y.byteLength+p.k.byteLength+p.weight.byteLength+p.area.byteLength,0);
 return {grids,fallback,scratch};
}
export {compileOpaque};
