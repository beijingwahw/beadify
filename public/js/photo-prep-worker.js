/* One cancellable source job. Transfer RGBA instead of decoding a new image
   so color management and alpha follow the input canvas on every browser. */
import {capPhotoPixels} from './photo-prep.js';
import {applyCutoutAlpha} from './cutout.js';
self.onmessage=e=>{
  try{
    const {data,w,h,cutout}=e.data;
    const capped=capPhotoPixels(data,w,h);
    if(cutout)applyCutoutAlpha(capped.data,capped.w,capped.h,cutout);
    self.postMessage(capped,[capped.data.buffer]);
  }catch(err){self.postMessage({error:String(err?.message||err)})}
};
