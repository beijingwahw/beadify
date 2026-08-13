/* Beadify · Web Worker: message bridge around the shared pipeline
   All color math / conversion logic lives in colormath.js + pipeline.js
   (single source of truth, also used by the main-thread sync fallback). */
'use strict';
importScripts('colormath.js','pipeline.js');
const CM=self.ColorMath;

let PAL_CTX=null; // {LAB,RGB,LIN,C} arrays for the active palette (LAB is flat)
function buildCtx(palette){
  if(!palette||!palette.map)throw new Error('palette not initialized');
  const RGB=palette.map(p=>CM.hexToRgb(p.hex));
  const LAB=CM.flatLab(RGB.map(([r,g,b])=>CM.rgbToLab(r,g,b)));
  const C=new Float64Array(LAB.length/3);
  for(let i=0;i<C.length;i++){const o=i*3;C[i]=Math.sqrt(LAB[o+1]*LAB[o+1]+LAB[o+2]*LAB[o+2])} // chromas (ΔE94 coarse pass)
  const LIN=RGB.map(([r,g,b])=>[CM.srgbToLinear(r),CM.srgbToLinear(g),CM.srgbToLinear(b)]); // linear-light (dither buffer)
  return {LAB,RGB,LIN,C};
}

self.onmessage=function(e){
  const msg=e.data;
  if(msg.type==='init'){
    try{
      PAL_CTX=buildCtx(msg.palette);
      self.postMessage({type:'ready'});
    }catch(err){
      self.postMessage({type:'error',message:String(err),jobId:msg.jobId});
    }
    return;
  }
  if(msg.type==='process'){
    try{
      const t0=performance.now();
      const out=self.BeadPipeline.process({
        src:msg.imgData.data,gridW:msg.gridW,gridH:msg.gridH,mode:msg.mode,
        maxColors:msg.maxColors|0,stock:msg.stock||null,pal:PAL_CTX,
        onProgress:p=>self.postMessage({type:'progress',p,jobId:msg.jobId})
      });
      const dt=(performance.now()-t0).toFixed(0);
      self.postMessage({type:'done',result:out.result,gridW:msg.gridW,gridH:msg.gridH,mode:msg.mode,dt,jobId:msg.jobId,dither:out.dither,sub:out.sub,out:out.out,swaps:out.swaps},[out.result.buffer]);
    }catch(err){
      self.postMessage({type:'error',message:String(err),jobId:msg.jobId});
    }
  }
};
