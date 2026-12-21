/* global self, OffscreenCanvas, crypto, performance */
/* Scratch measurement worker; not wired into the application. */
import {resampleLinear} from '/js/resample.js';
const digest=async buf=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buf)),b=>b.toString(16).padStart(2,'0')).join('');
self.onmessage=async e=>{
  const t=performance.now(),{kind,bitmap,raw,w,h,gw,gh}=e.data;
  try{
    let data=raw;
    if(kind==='bitmap'){
      const cv=new OffscreenCanvas(w,h),c=cv.getContext('2d',{willReadFrequently:true});
      c.drawImage(bitmap,0,0);bitmap.close();
      data=c.getImageData(0,0,w,h).data;
    }
    const readMs=performance.now()-t;
    const scale=Math.min(1,2048/Math.max(w,h)),cw=Math.round(w*scale),ch=Math.round(h*scale);
    const capped=scale===1?data:resampleLinear(data,w,h,cw,ch);
    const samples=resampleLinear(capped,cw,ch,gw,gh);
    const resampleMs=performance.now()-t-readMs;
    self.postMessage({digest:await digest(data),gridDigest:await digest(samples),readMs,resampleMs});
  }catch(err){self.postMessage({error:String(err?.message||err)})}
};
