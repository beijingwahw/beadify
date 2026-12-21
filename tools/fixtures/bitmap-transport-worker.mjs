/* global self, OffscreenCanvas, crypto, performance */
/* Loopback-only experiment, never imported by Beadify. */
import {capPhotoPixels} from '/js/photo-prep.js';
import {applyCutoutAlpha} from '/js/cutout.js';
import {resampleLinear} from '/js/resample.js';
const digest=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',v)),x=>x.toString(16).padStart(2,'0')).join('');
self.onmessage=async e=>{
 const {bitmap,raw,w,h}=e.data;
 try{
  let data=raw;
  const start=performance.now();
  if(bitmap){
   try{
    const cv=new OffscreenCanvas(w,h),cx=cv.getContext('2d',{willReadFrequently:true});
    cx.drawImage(bitmap,0,0);data=cx.getImageData(0,0,w,h).data;
    cv.width=1;
   }finally{bitmap.close()}
  }
  const readTime=performance.now()-start;
  const cap=capPhotoPixels(data,w,h),capped=await digest(cap.data);
  const grids=async()=>Promise.all([29,58].map(n=>{
   const scale=n/Math.max(w,h),gw=Math.max(1,Math.round(w*scale)),gh=Math.max(1,Math.round(h*scale));
   return digest(resampleLinear(cap.data,cap.w,cap.h,gw,gh));
  }));
  const [source,noCut]=await Promise.all([digest(data),grids()]);
  const mw=49,mh=53,mask=new Uint8Array(mw*mh);
  for(let y=0;y<mh;y++)for(let x=0;x<mw;x++)if((x-8)**2+(y-21)**2<99||x<y/4)mask[y*mw+x]=1;
  applyCutoutAlpha(cap.data,cap.w,cap.h,{w:mw,h:mh,mask});
  self.postMessage({source,capped,noCut,cut:await grids(),capCut:await digest(cap.data),readTime});
 }catch(err){self.postMessage({error:String(err?.message||err)})}
};
