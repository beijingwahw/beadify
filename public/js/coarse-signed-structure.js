import {SRGB_LIN_LUT as LUT,linearToLabInto} from './colormath.js';
const tap=[1/16,4/16,6/16,4/16,1/16],lum=(r,g,b)=>.2126729*r+.7151522*g+.072175*b;
const white=lum(1,1,1),clip=(x,n)=>Math.max(0,Math.min(x,n-1)),eps=1e-9;
const lab=[0,0,0];
const toLight=y=>{const gray=y/white;linearToLabInto(lab,gray,gray,gray);return lab[0]};
function directBlur(data,w,h){
 const a=new Float64Array(data.length),b=new Float64Array(data.length);
 for(let j=0;j<h;j++)for(let i=0;i<w;i++)for(let t=-2;t<=2;t++)a[j*w+i]+=tap[t+2]*data[j*w+clip(i+t,w)];
 for(let j=0;j<h;j++)for(let i=0;i<w;i++)for(let t=-2;t<=2;t++)b[j*w+i]+=tap[t+2]*a[clip(j+t,h)*w+i];
 return b;
}
function direction(read,i,w){
 const u=i-w,d=i+w;
 return [
  (read(u+1)-read(u-1)+2*(read(i+1)-read(i-1))+read(d+1)-read(d-1))/8,
  (read(d-1)-read(u-1)+2*(read(d)-read(u))+read(d+1)-read(u+1))/8
 ];
}
function accept(x,y,test){
 const mag=Math.hypot(x,y);
 if(test.cap)return mag<=test.cap+eps;
 const proj=x*test.nx+y*test.ny;
 return proj+eps>=test.floor&&proj+eps>=mag*Math.SQRT1_2;
}
function buildStructure(before,photo,lin,w,h){
 const n=w*h,srcY=Float64Array.from(before,(_,i)=>lum(LUT[photo[4*i]],LUT[photo[4*i+1]],LUT[photo[4*i+2]]));
 const palY=lin.map(v=>lum(...v)),gridY=grid=>Float64Array.from(grid,b=>b<0?0:palY[b]);
 const ref=directBlur(srcY,w,h).map(toLight),blur=directBlur(gridY(before),w,h),current=blur.map(toLight);
 const valid=new Uint8Array(n),nx=new Float64Array(n),ny=new Float64Array(n),weights=new Float64Array(n),magnitudes=[];
 for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
  const i=y*w+x;let complete=true;
  for(let yy=Math.max(0,y-3);yy<=Math.min(h-1,y+3)&&complete;yy++)
   for(let xx=Math.max(0,x-3);xx<=Math.min(w-1,x+3);xx++){
    const q=yy*w+xx;if(before[q]<0||photo[4*q+3]!==255){complete=false;break}
   }
  if(!complete)continue;
  valid[i]=1;
  const [dx,dy]=direction(k=>ref[k],i,w);
  nx[i]=dx;ny[i]=dy;weights[i]=Math.hypot(dx,dy);magnitudes.push(weights[i]);
 }
 if(!magnitudes.length)return null;
 magnitudes.sort((a,b)=>a-b);
 const threshold=Math.max(1.5,magnitudes[Math.ceil(magnitudes.length*.85)-1]),limits=new Array(n);
 const invert=Array.from({length:n},()=>[]),foot=Array.from({length:n},()=>[]);
 let protectedCount=0,quietCount=0;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const i=y*w+x;
  for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
   const p=clip(y+dy,h)*w+clip(x+dx,w);
   foot[p].push([i,tap[dx+2]*tap[dy+2]]);
  }
  if(!valid[i])continue;
  const [sx,sy]=direction(k=>current[k],i,w),mag=Math.hypot(sx,sy),m=weights[i];
  if(m>=threshold&&mag>=threshold){
   const dx=nx[i]/m,dy=ny[i]/m,proj=sx*dx+sy*dy;
   if(proj+eps>=mag*Math.SQRT1_2){
    limits[i]={nx:dx,ny:dy,floor:Math.min(proj*.8,threshold*.65)};protectedCount++;
   }
  }
  if(!limits[i]){
   let anyStrong=false;
   for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)if(weights[i+dy*w+dx]>=threshold)anyStrong=true;
   if(!anyStrong){limits[i]={cap:Math.max(mag,threshold*1.20)};quietCount++}
  }
  if(limits[i])for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)
   if(dx||dy)invert[i+dy*w+dx].push(i);
 }
 const candidate=new Float64Array(n),pending=new Float64Array(n),mark=new Uint32Array(n),markedNode=new Uint32Array(n),pegs=[],nodes=[];
 let stamp=0;
 return {
  protectedCount,quietCount,threshold,
  consider(positions,old,next){
   stamp++;pegs.length=0;nodes.length=0;
   for(let i=0;i<positions.length;i++){
    if(old[i]===next[i])continue;
    const diff=palY[next[i]]-palY[old[i]];
    for(const [p,v] of foot[positions[i]]){
     if(mark[p]!==stamp){mark[p]=stamp;pending[p]=0;pegs.push(p)}
     pending[p]+=v*diff;
    }
   }
   for(const p of pegs){
    candidate[p]=toLight(blur[p]+pending[p]);
    for(const i of invert[p])if(markedNode[i]!==stamp){markedNode[i]=stamp;nodes.push(i)}
   }
   const read=p=>mark[p]===stamp?candidate[p]:current[p];
   for(const i of nodes)if(!accept(...direction(read,i,w),limits[i]))return false;
   return true;
  },
  commit(){for(const p of pegs){blur[p]+=pending[p];current[p]=candidate[p]}},
  verify(grid){
   const exact=directBlur(gridY(grid),w,h),light=exact.map(toLight);
   let mismatch=0,violations=0;
   for(let i=0;i<n;i++){
    if(Math.abs(current[i]-light[i])>eps)mismatch++;
    if(limits[i]&&!accept(...direction(k=>light[k],i,w),limits[i]))violations++;
   }
   return {mismatch,violations,protectedCount,quietCount,threshold};
  }
 };
}
export {buildStructure};
