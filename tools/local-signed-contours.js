'use strict';
/* Research-only screen-grid diagnostic, never an app decoder or solver. */
const assert=require('node:assert/strict');
const {SRGB_LIN_LUT}=require('../public/js/colormath.js');
const lum=(r,g,b)=>.2126729*r+.7151522*g+.072175*b;
const clip=(x,n)=>Math.max(0,Math.min(n-1,x));
const win=7,thresholds={percentile:.85,absolute:.012,minEvidence:7,minBefore:.75,minLoss:5,minLostShare:.40};
const neighbors=[[0,0],[-1,0],[0,-1],[1,0],[0,1],[-1,-1],[1,-1],[-1,1],[1,1]];
function peaks(gray,w,h){
 const n=w*h,u=new Float64Array(n),v=new Float64Array(n),gx=new Float64Array(n),gy=new Float64Array(n),
    m=new Float64Array(n),maxima=new Uint8Array(n);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const i=y*w+x;u[i]=(gray[y*w+clip(x-1,w)]+2*gray[i]+gray[y*w+clip(x+1,w)])/4;
 }
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const i=y*w+x;v[i]=(u[clip(y-1,h)*w+x]+2*u[i]+u[clip(y+1,h)*w+x])/4;
 }
 const magnitudes=[];
 for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
   const i=y*w+x;
   gx[i]=(v[i+1]-v[i-1])/2;gy[i]=(v[i+w]-v[i-w])/2;m[i]=Math.hypot(gx[i],gy[i]);magnitudes.push(m[i]);
 }
 for(let y=2;y<h-2;y++)for(let x=2;x<w-2;x++){
   const i=y*w+x,a=Math.abs(gx[i]),b=Math.abs(gy[i]);
   if(!m[i])continue;
   const diagonal=Math.SQRT2+1;
   const d=a>b*diagonal?1:b>a*diagonal?w:1+(gx[i]*gy[i]>=0?w:-w);
   maxima[i]=+(m[i]>m[i-d]&&m[i]>=m[i+d]);
 }
 magnitudes.sort((a,b)=>a-b);
 return {gx,gy,m,maxima,p85:magnitudes[Math.ceil(magnitudes.length*thresholds.percentile)-1]??0};
}
function link(a,b,w,h,lim){
 const n=a.m.length,ref=[];
 for(let i=0;i<n;i++)if(a.maxima[i]&&a.m[i]>=lim)ref.push(i);
 ref.sort((i,j)=>a.m[j]-a.m[i]||i-j);
 const recall=new Uint8Array(n);
 const lists=ref.map(i=>{
   const row=Math.floor(i/w),col=i%w,targets=[];
   for(const [dx,dy] of neighbors){
     const x=col+dx,y=row+dy,j=y*w+x;
     if(x<0||y<0||x>=w||y>=h||!b.maxima[j]||b.m[j]<lim)continue;
     const cos=(a.gx[i]*b.gx[j]+a.gy[i]*b.gy[j])/(a.m[i]*b.m[j]);
     if(cos>=Math.SQRT1_2){targets.push(j);}
   }
   recall[i]=+!!targets.length;
   return targets;
 });
 const owner=new Int32Array(n).fill(-1),visit=new Int32Array(n),unique=new Uint8Array(n);
 function find(index,stamp){
   for(const j of lists[index]){
     if(visit[j]===stamp)continue;
     visit[j]=stamp;
     if(owner[j]===-1||find(owner[j],stamp)){owner[j]=index;return true;}
   }
   return false;
 }
 for(let i=0;i<ref.length;i++)find(i,i+1);
 for(const id of owner)if(id>=0)unique[ref[id]]=1;
 // Maximum matching can diagnose ambiguous duplicate witnesses, but only
 // zero candidate edges in the full tolerance makes a conservative loss.
 const any=recall.reduce((s,q)=>s+q,0),exclusive=unique.reduce((s,q)=>s+q,0);
 return {ref,recall,any,exclusive,reused:any-exclusive};
}
const positions=n=>{
 const out=[];for(let x=0;x<=n-win;x+=2)out.push(x);
 if(n>=win&&out.at(-1)!==n-win)out.push(n-win);
 return out;
};
function localSignedAudit(src,before,after,colors,w,h){
 assert.ok(w*h>0&&w*h<=8192&&src.length===4*w*h&&before.length===w*h&&after.length===w*h);
 const n=w*h,r=new Float64Array(n),p=new Float64Array(n),q=new Float64Array(n),py=colors.map(c=>lum(...c));
 for(let i=0;i<n;i++){
   assert.equal(src[4*i+3],255);
   assert.ok(Number.isFinite(py[before[i]])&&Number.isFinite(py[after[i]]),'explicit opaque reference');
   r[i]=lum(SRGB_LIN_LUT[src[4*i]],SRGB_LIN_LUT[src[4*i+1]],SRGB_LIN_LUT[src[4*i+2]]);
   p[i]=py[before[i]];q[i]=py[after[i]];
 }
 const a=peaks(r,w,h),b=peaks(p,w,h),c=peaks(q,w,h);
 const lim=Math.max(a.p85,thresholds.absolute),old=link(a,b,w,h,lim),next=link(a,c,w,h,lim);
 const isReference=new Uint8Array(n),loss=new Uint8Array(n);
 for(const i of old.ref){isReference[i]=1;loss[i]=+(old.recall[i]&&!next.recall[i]);}
 const candidates=[];let score=null,eligibleWindows=0;
 for(const y of positions(h))for(const x of positions(w)){
   let known=0,held=0,found=0,lost=0;
   for(let j=y;j<y+win;j++)for(let i=j*w+x;i<j*w+x+win;i++){
     known+=isReference[i];held+=old.recall[i];found+=next.recall[i];lost+=loss[i];
   }
   if(known<thresholds.minEvidence||held<known*thresholds.minBefore)continue;
   eligibleWindows++;
   const row={x,y,size:win,known,held,found,lost,net:held-found};
   if(!score||row.net>score.net||(score.net===row.net&&row.lost>score.lost))score=row;
   if(row.net>=thresholds.minLoss&&row.lost>=known*thresholds.minLostShare)candidates.push(row);
 }
 const view=({any,exclusive,reused})=>({any,exclusive,reused});
 return {sourceNodes:old.ref.length,limit:+lim.toFixed(9),eligibleWindows,old:view(old),next:view(next),worst:score,candidates};
}
module.exports={localSignedAudit,thresholds};
