/* Only large explicit local downloads send anything to this worker. */
import {buildPatternPDF} from './pdfwriter.js';

self.onmessage=async ({data})=>{
  try{
    const bytes=await buildPatternPDF(data);
    self.postMessage({type:'paper',bytes},[bytes.buffer]);
  }catch(_){
    // The incumbent writer can handle a platform-specific failure and
    // retains precise user-facing validation if the same request is invalid.
    self.postMessage({type:'unavailable'});
  }
};
