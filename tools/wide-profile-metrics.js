'use strict';
/* D65 transforms from CSS Color 4; this module only serves the offline study. */
const CM=require('../public/js/colormath.js');
const srgb=[
  [.4123907992659595,.357584339383878,.1804807884018343],
  [.2126390058715104,.715168678767756,.0721923153607337],
  [.01933081871559185,.11919477979462599,.9505321522496606]
];
const p3=[
  [.48657094864821615,.265667693169093,.1982172852343625],
  [.2289745640697488,.6917385218365064,.079286914093745],
  [0,.04511338185890264,1.043944368900976]
];
const toSrgb=[
  [3.24096994190452,-1.537383177570095,-.4986107602930034],
  [-.9692436362808796,1.87596750150772,.0415550574071756],
  [.05563007969699366,-.2039769588889765,1.0569715142428784]
];
const mul=(m,r,g,b)=>m.map(q=>q[0]*r+q[1]*g+q[2]*b);
const d65=[.9504559270516716,1,1.0890577507598784];
const f=v=>v>216/24389?Math.cbrt(v):(v*(24389/27)+16)/116;
function lab(x,y,z){
  const xx=f(x/d65[0]),yy=f(y),zz=f(z/d65[2]);
  return [116*yy-16,500*(xx-yy),200*(yy-zz)];
}
function xyFromRgba(rgba,space){
  const out=new Float64Array(3*(rgba.length/4)),mtx=space==='p3'?p3:srgb,lut=CM.SRGB_LIN_LUT;
  for(let i=0;i<rgba.length;i+=4){
    if(rgba[i+3]!==255)throw new Error('study expects opaque JPEG samples');
    out.set(mul(mtx,lut[rgba[i]],lut[rgba[i+1]],lut[rgba[i+2]]),3*i/4);
  }
  return out;
}
function lateSrgb(wide){
  const xyz=xyFromRgba(wide,'p3'),rgba=new Uint8ClampedArray(wide.length);
  let outside=0;
  for(let i=0,k=0;i<xyz.length;i+=3,k+=4){
    const color=mul(toSrgb,xyz[i],xyz[i+1],xyz[i+2]);
    if(color.some(v=>v< -1e-8||v>1+1e-8))outside++;
    for(let j=0;j<3;j++)rgba[k+j]=CM.linearToSrgb255(color[j]);
    rgba[k+3]=255;
  }
  return {rgba,outside};
}
function blur(field,w,h,stride){
  const out=new Float64Array(field.length),pass=new Float64Array(field.length),tap=[1,4,6,4,1];
  const clip=(n,max)=>Math.max(0,Math.min(max-1,n));
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)for(let k=-2;k<=2;k++){
    const a=3*(y*w+x),b=3*(y*w+clip(x+k*stride,w));
    for(let c=0;c<3;c++)pass[a+c]+=tap[k+2]/16*field[b+c];
  }
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)for(let k=-2;k<=2;k++){
    const a=3*(y*w+x),b=3*(clip(y+k*stride,h)*w+x);
    for(let c=0;c<3;c++)out[a+c]+=tap[k+2]/16*pass[b+c];
  }
  return out;
}
function labField(field){
  const out=new Float64Array(field.length);
  for(let i=0;i<field.length;i+=3)out.set(lab(field[i],field[i+1],field[i+2]),i);
  return out;
}
function error(a,b){
  let de=0;
  for(let i=0;i<a.length;i+=3)de+=CM.deltaE2000(a[i],a[i+1],a[i+2],b[i],b[i+1],b[i+2]);
  return de/(a.length/3);
}
function toFar(raw,w,h){return labField(blur(blur(raw,w,h,1),w,h,2))}
function reference(rgba,w,h){
  const raw=xyFromRgba(rgba,'p3');
  return {w,h,near:labField(raw),far:toFar(raw,w,h)};
}
function effectiveXyz(colors){return colors.map(([r,g,b])=>mul(srgb,r,g,b))}
function pregridError(ref,rgba){return error(ref.near,labField(xyFromRgba(rgba,'srgb')))}
function patternScore(ref,grid,xyz){
  const used=new Set(),raw=new Float64Array(3*grid.length);
  for(let i=0;i<grid.length;i++){
    const idx=grid[i];if(!xyz[idx])throw new Error('expected real material for every opaque cell');
    used.add(idx);raw.set(xyz[idx],i*3);
  }
  return {near:error(ref.near,labField(raw)),far:error(ref.far,toFar(raw,ref.w,ref.h)),colors:used.size};
}
function direct(ref,subset,xyz){
  const choices=[...new Set(subset)].sort((a,b)=>a-b).map(idx=>({idx,lab:lab(...xyz[idx])}));
  const out=new Int32Array(ref.w*ref.h);
  for(let i=0;i<out.length;i++){
    let best=Infinity;
    for(const c of choices){
      const d=CM.deltaE2000(ref.near[3*i],ref.near[3*i+1],ref.near[3*i+2],...c.lab);
      if(d<best){best=d;out[i]=c.idx}
    }
  }
  return out;
}
module.exports={earlySrgbError:pregridError,reference,lateSrgb,effectiveXyz,patternScore,direct};
