'use strict';
/* Off-product directional wick witnesses, with exact alpha inheritance. */
const {SRGB_LIN_LUT:linear,linearToSrgb255}=require('../public/js/colormath.js');
const {resampleLinear}=require('../public/js/resample.js');
const luminance=(r,g,b)=>.2126*r+.7152*g+.0722*b;
const lum=(d,i)=>luminance(linear[d[4*i]],linear[d[4*i+1]],linear[d[4*i+2]]);
const dirs=[[1,0],[1,1],[0,1],[1,-1]];
function steer(data,srcW,srcH,w,h,base=resampleLinear(data,srcW,srcH,w,h)){
 const fw=4*w,fh=4*h,size=fw*fh;
 const fine=resampleLinear(data,srcW,srcH,fw,fh),l=new Float64Array(size),signed=dirs.map(()=>new Float64Array(size));
 const out=base.slice();let altered=0,weak=0,ambiguous=0;
 for(let i=0;i<size;i++)l[i]=lum(fine,i);
 for(let dir=0;dir<dirs.length;dir++){
  const [nx,ny]=dirs[dir],dx=2*nx,dy=2*ny,v=signed[dir];
  for(let y=Math.abs(dy);y<fh-Math.abs(dy);y++)for(let x=Math.abs(dx);x<fw-Math.abs(dx);x++){
   const at=y*fw+x,a=at-dy*fw-dx,b=at+dy*fw+dx;
   if(fine[4*at+3]<230||fine[4*a+3]<230||fine[4*b+3]<230)continue;
   const u=l[at]-l[a],z=l[at]-l[b];if((u>0)!==(z>0))continue;
   const mn=Math.min(Math.abs(u),Math.abs(z)),mx=Math.max(Math.abs(u),Math.abs(z));
   if(mn>=.10&&mn>=.4*mx)v[at]=u<0?-mn:mn;
  }
 }
 const strongest=new Float64Array(size);
 for(let dir=0;dir<dirs.length;dir++){
  const [nx,ny]=dirs[dir],tx=-2*ny,ty=2*nx,v=signed[dir];
  for(let y=0;y<fh;y++)for(let x=0;x<fw;x++){
   const i=y*fw+x,strength=v[i];
   if(!strength||Math.abs(strength)<=Math.abs(strongest[i]))continue;
   let a=false,b=false;
   for(let drift=-1;drift<=1;drift++){
    const ax=x-tx+drift*nx,ay=y-ty+drift*ny,bx=x+tx+drift*nx,by=y+ty+drift*ny;
    if(ax>=0&&ay>=0&&ax<fw&&ay<fh&&v[ay*fw+ax]*strength>0)a=true;
    if(bx>=0&&by>=0&&bx<fw&&by<fh&&v[by*fw+bx]*strength>0)b=true;
   }
   if(a&&b)strongest[i]=strength;
  }
 }
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const i=y*w+x,root=4*y*fw+4*x,p=i*4;
  if(base[p+3]<230)continue;
  let opacity=true,pos=0,neg=0;
  for(let yy=0;yy<4;yy++)for(let xx=0;xx<4;xx++){
   const cell=root+yy*fw+xx;
   if(fine[4*cell+3]<230)opacity=false;
   pos=Math.max(pos,strongest[cell]);neg=Math.max(neg,-strongest[cell]);
  }
  if(!opacity||!Math.max(pos,neg))continue;
  if(Math.min(pos,neg)>=.75*Math.max(pos,neg)){ambiguous++;continue}
  const polarity=pos>neg?1:-1;
  let n=0,r=0,g=0,b=0;
  for(let yy=0;yy<4;yy++)for(let xx=0;xx<4;xx++){
   const cell=root+yy*fw+xx;if(strongest[cell]*polarity<=0)continue;
   n++;r+=linear[fine[4*cell]];g+=linear[fine[4*cell+1]];b+=linear[fine[4*cell+2]];
  }
  if(n<1||n>6){weak++;continue}
  r/=n;g/=n;b/=n;
  const d=luminance(r,g,b)-lum(base,i);
  if(d*polarity<.055){weak++;continue}
  const a=Math.min(.40,.12/Math.abs(d));
  out[p]=linearToSrgb255((1-a)*linear[base[p]]+a*r);
  out[p+1]=linearToSrgb255((1-a)*linear[base[p+1]]+a*g);
  out[p+2]=linearToSrgb255((1-a)*linear[base[p+2]]+a*b);
  if(out[p]!==base[p]||out[p+1]!==base[p+1]||out[p+2]!==base[p+2])altered++;
 }
 return {data:out,altered,weak,ambiguous};
}
module.exports={steer};
