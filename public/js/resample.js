/* Beadify · linear-light area resampler (page + node tests)
   Browser canvas drawImage resamples in GAMMA-ENCODED sRGB space: averaging
   encoded values systematically darkens high-contrast content when
   downsampling (a 50/50 black/white checkerboard averages to 128 instead of
   the perceptually correct 188 — ΔE 18.8). Beads are viewed at arm's length,
   so the source pixels feeding the matcher should be the physically correct
   area average in LINEAR light, with alpha premultiplied so transparent
   edges never darken their neighbors (naive averaging pulls a 50%-covered
   white cell down to 127.5; premultiplied keeps it white at alpha 128).
   ES module (page + node tests). Depends on colormath.js. */
import * as CM from './colormath.js';
  // the SAME 256-entry sRGB -> linear LUT colormath already builds (its own
  // comment even says so) — a second copy here was 2KB of duplicated table
  const LIN=CM.SRGB_LIN_LUT;

  // Exact box (area) resample of src (RGBA Uint8ClampedArray, srcW×srcH) to
  // dstW×dstH. Each destination cell integrates its source rectangle with
  // fractional edge weights, in linear light, color weighted by alpha
  // (premultiplied accumulation, un-premultiplied on output). Fully
  // transparent cells come out (0,0,0,0). Bit-exact when dimensions match.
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

  // Dominant-color resample (bead-design-handoff L1, edge-preserving default).
  // Area averaging dilutes a dark edge into its bright surroundings (the mean
  // of a 1px black line on white is mostly white -> the line vanishes). Instead:
  //   1. luminance-saliency-weighted mean of the cell's visible pixels,
  //   2. keep the 65% of pixels closest to that mean in Lab (drops the outlier
  //      background that drags the average),
  //   3. average the kept pixels in LINEAR light.
  // The retained cluster hugs the perceptually dominant color, so thin dark
  // lines / hard edges survive downsampling. Alpha is the cell's mean coverage;
  // a cell with no visible pixel comes out (0,0,0,0). Same loud validation as
  // resampleLinear. Deterministic (no RNG).
  function resampleDominant(src,srcW,srcH,dstW,dstH){
    if(!Number.isInteger(srcW)||!Number.isInteger(srcH)||!Number.isInteger(dstW)||!Number.isInteger(dstH)
      ||srcW<0||srcH<0||dstW<0||dstH<0)
      throw new RangeError('resampleDominant: dimensions must be non-negative integers, got '
        +srcW+'x'+srcH+' -> '+dstW+'x'+dstH);
    if(!src||src.length<srcW*srcH*4)
      throw new RangeError('resampleDominant: src needs >= '+(srcW*srcH*4)+' bytes for '
        +srcW+'x'+srcH+' pixels, got '+(src?src.length:String(src)));
    const out=new Uint8ClampedArray(dstW*dstH*4);
    if(!srcW||!srcH||!dstW||!dstH)return out;
    const sx=srcW/dstW,sy=srcH/dstH;
    const lab=[0,0,0];
    for(let dy=0;dy<dstH;dy++){
      const y0=Math.floor(dy*sy),y1=Math.min(srcH,Math.max(Math.floor((dy+1)*sy),y0+1));
      for(let dx=0;dx<dstW;dx++){
        const x0=Math.floor(dx*sx),x1=Math.min(srcW,Math.max(Math.floor((dx+1)*sx),x0+1));
        const di=(dy*dstW+dx)*4;
        // gather visible pixels (linear color + luminance saliency) and coverage
        const rs=[],gs=[],bs=[],lums=[];let aSum=0,nBin=0;
        for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
          const o=(y*srcW+x)*4,a=src[o+3]/255;nBin++;aSum+=a;
          if(a<0.35)continue;
          rs.push(LIN[src[o]]);gs.push(LIN[src[o+1]]);bs.push(LIN[src[o+2]]);
          lums.push(0.2126*src[o]+0.7152*src[o+1]+0.0722*src[o+2]);
        }
        const n=rs.length;
        if(!n){out[di+3]=0;continue}
        out[di+3]=Math.round(255*aSum/Math.max(1,nBin));
        // saliency-weighted mean (pixels far from mean luminance weigh more)
        let mL=0;for(let i=0;i<n;i++)mL+=lums[i];mL/=n;
        let wr=0,wg=0,wb=0,ws=0;
        for(let i=0;i<n;i++){const s=1+1.5*Math.abs(lums[i]-mL)/64;wr+=rs[i]*s;wg+=gs[i]*s;wb+=bs[i]*s;ws+=s}
        CM.linearToLabInto(lab,wr/ws,wg/ws,wb/ws);
        const ml=lab[0],ma=lab[1],mb=lab[2];
        // distance of each pixel to the weighted mean, in Lab
        const order=new Array(n);
        for(let i=0;i<n;i++){
          CM.linearToLabInto(lab,rs[i],gs[i],bs[i]);
          const dL=lab[0]-ml,da=lab[1]-ma,db=lab[2]-mb;
          order[i]=[dL*dL+da*da+db*db,i];
        }
        order.sort((p,q)=>p[0]-q[0]);
        const nk=Math.max(1,Math.floor(n*0.65));
        let r=0,g=0,b=0;for(let k=0;k<nk;k++){const i=order[k][1];r+=rs[i];g+=gs[i];b+=bs[i]}
        out[di]=CM.linearToSrgb255(r/nk);out[di+1]=CM.linearToSrgb255(g/nk);out[di+2]=CM.linearToSrgb255(b/nk);
      }
    }
    return out;
  }

  // Nearest-neighbor resample: each destination cell takes the source pixel at
  // its center. Crisp (no blending) — useful for pixel-art sources where area
  // averaging would invent intermediate colors. Same validation contract.
  function resampleNearest(src,srcW,srcH,dstW,dstH){
    if(!Number.isInteger(srcW)||!Number.isInteger(srcH)||!Number.isInteger(dstW)||!Number.isInteger(dstH)
      ||srcW<0||srcH<0||dstW<0||dstH<0)
      throw new RangeError('resampleNearest: dimensions must be non-negative integers, got '
        +srcW+'x'+srcH+' -> '+dstW+'x'+dstH);
    if(!src||src.length<srcW*srcH*4)
      throw new RangeError('resampleNearest: src needs >= '+(srcW*srcH*4)+' bytes for '
        +srcW+'x'+srcH+' pixels, got '+(src?src.length:String(src)));
    const out=new Uint8ClampedArray(dstW*dstH*4);
    if(!srcW||!srcH||!dstW||!dstH)return out;
    for(let dy=0;dy<dstH;dy++){
      const sy=Math.min(srcH-1,Math.floor((dy+0.5)*srcH/dstH));
      for(let dx=0;dx<dstW;dx++){
        const sx=Math.min(srcW-1,Math.floor((dx+0.5)*srcW/dstW));
        const si=(sy*srcW+sx)*4,di=(dy*dstW+dx)*4;
        out[di]=src[si];out[di+1]=src[si+1];out[di+2]=src[si+2];out[di+3]=src[si+3];
      }
    }
    return out;
  }

  // Dispatcher: 'area' (default, linear-light box) | 'dominant' (edge-preserving)
  // | 'nearest'. Unknown modes fall back to area rather than throwing — the
  // calling UI only sends whitelisted modes; this guards typos/future senders.
  function resample(src,srcW,srcH,dstW,dstH,mode){
    if(mode==='dominant')return resampleDominant(src,srcW,srcH,dstW,dstH);
    if(mode==='nearest')return resampleNearest(src,srcW,srcH,dstW,dstH);
    return resampleLinear(src,srcW,srcH,dstW,dstH);
  }

export {resampleLinear,resampleDominant,resampleNearest,resample};
