'use strict';
/* Pre-optimization Beadify area oracle. Isolated from the served tree
   to pin byte-for-byte correctness, including alpha and fractional bounds. */
const CM=require('../../public/js/colormath.js'),LIN=CM.SRGB_LIN_LUT;
  function resampleLinear(src,srcW,srcH,dstW,dstH){
    // loud input validation (same philosophy as colormath's strict hex
    // parsing): a src shorter than srcW*srcH*4 reads undefined past its end,
    // LIN[undefined] NaNs and linearToSrgb255(NaN)|0 silently paints black —
    // a wrong-but-confident output instead of a failure at the actual bug
    if(!Number.isInteger(srcW)||!Number.isInteger(srcH)||!Number.isInteger(dstW)||!Number.isInteger(dstH)
      ||srcW<0||srcH<0||dstW<0||dstH<0)
      throw new RangeError('resampleLinear: dimensions must be non-negative integers, got '
        +srcW+'x'+srcH+' -> '+dstW+'x'+dstH);
    if(!src||src.length<srcW*srcH*4)
      throw new RangeError('resampleLinear: src needs >= '+(srcW*srcH*4)+' bytes for '
        +srcW+'x'+srcH+' pixels, got '+(src?src.length:String(src)));
    const out=new Uint8ClampedArray(dstW*dstH*4);
    if(!srcW||!srcH||!dstW||!dstH)return out;
    const sx=srcW/dstW,sy=srcH/dstH;
    const exact=sx===1&&sy===1&&srcW===dstW&&srcH===dstH;
    for(let dy=0;dy<dstH;dy++){
      const fy0=dy*sy,fy1=(dy+1)*sy;
      const iy0=Math.floor(fy0),iy1=Math.min(srcH,Math.ceil(fy1));
      for(let dx=0;dx<dstW;dx++){
        const fx0=dx*sx,fx1=(dx+1)*sx;
        const ix0=Math.floor(fx0),ix1=Math.min(srcW,Math.ceil(fx1));
        // fast path: 1:1 mapping copies raw bytes (bit-exact identity)
        if(exact){const si=((iy0*srcW)+ix0)*4,di=(dy*dstW+dx)*4;
          out[di]=src[si];out[di+1]=src[si+1];out[di+2]=src[si+2];out[di+3]=src[si+3];continue}
        let wsum=0,rL=0,gL=0,bL=0,aL=0;
        for(let iy=iy0;iy<iy1;iy++){
          const wy=Math.min(fy1,iy+1)-Math.max(fy0,iy);
          if(wy<=0)continue;
          const row=iy*srcW;
          for(let ix=ix0;ix<ix1;ix++){
            const wx=Math.min(fx1,ix+1)-Math.max(fx0,ix);
            if(wx<=0)continue;
            const w=wx*wy,o=(row+ix)*4,a=src[o+3]/255;
            wsum+=w;
            if(a===0)continue;
            rL+=LIN[src[o]]*a*w;gL+=LIN[src[o+1]]*a*w;bL+=LIN[src[o+2]]*a*w;aL+=a*w;
          }
        }
        const o=(dy*dstW+dx)*4;
        if(aL<=0){out[o+3]=0;continue} // nothing visible: fully transparent
        // un-premultiply: mean color over VISIBLE content only; alpha = area mean
        out[o]=CM.linearToSrgb255(rL/aL);
        out[o+1]=CM.linearToSrgb255(gL/aL);
        out[o+2]=CM.linearToSrgb255(bL/aL);
        out[o+3]=Math.round(255*aL/wsum);
      }
    }
    return out;
  }

module.exports=resampleLinear;
