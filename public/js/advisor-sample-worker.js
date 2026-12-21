/* Advisor-only transfer; this worker never decodes a photo or draws it. */
import {sampleAdvisorPhoto} from './advisor-sample.js';
self.onmessage=event=>{
  try{
    const {data,w,h,targets}=event.data;
    const reply=sampleAdvisorPhoto(data,w,h,targets);
    self.postMessage(reply,[reply.cap.data.buffer,...reply.grids.map(x=>x.buffer)]);
  }catch(error){self.postMessage({error:String(error?.message||error)})}
};
