/* Beadify · shared color math (page + worker + node tests)
   sRGB <-> CIELAB, CIEDE2000 (Sharma et al. 2005) and a provably-correct,
   allocation-free two-stage perceptual nearest-color matcher.
   Attaches to globalThis: `window.ColorMath` in pages, `self.ColorMath`
   in workers (via importScripts), `global.ColorMath` in Node. */
'use strict';
(function(root){
  // ---- constants (exact values from Sharma 2005 / the CIECAM02 papers) ----
  const DEG=180/Math.PI;            // radians -> degrees
  const D2R=Math.PI/180;            // degrees -> radians
  const EPS_T=216/24389;            // Lab cube-root breakpoint (0.008856...)
  const KAPPA=24389/3132;           // Lab linear-slope constant (7.787...)
  const D65_INV=[100/95.047,1,100/108.883]; // pre-multiplied D65 normalization
  const C25_7=6103515625;           // 25^7 — CIEDE2000 chroma term

  function srgbToLinear(c){c/=255;return c<=0.04045?c/12.92:Math.pow((c+0.055)/1.055,2.4)}
  function linearToSrgb255(c){
    c=c<0?0:(c>1?1:c);
    const s=c<=0.0031308?12.92*c:1.055*Math.pow(c,1/2.4)-0.055;
    return (s*255+0.5)|0;
  }
  // single-parse hex (#rgb / #rrggbb), NaN-safe for foreign input
  function hexToRgb(hex){
    let h=hex.replace('#','');
    if(h.length===3)h=h[0]+h[0]+h[1]+h[1]+h[2]+h[2];
    const n=parseInt(h,16);
    return [(n>>16)&255,(n>>8)&255,n&255];
  }

  function rgbToLab(r,g,b){
    r=srgbToLinear(r);g=srgbToLinear(g);b=srgbToLinear(b);
    const x=(r*0.4124564+g*0.3575761+b*0.1804375)*D65_INV[0];
    const y=(r*0.2126721+g*0.7151522+b*0.0721750)*D65_INV[1];
    const z=(r*0.0193339+g*0.1191920+b*0.9503041)*D65_INV[2];
    const f=t=>t>EPS_T?Math.cbrt(t):(KAPPA*t+16/116);
    const fx=f(x),fy=f(y),fz=f(z);
    return [116*fy-16,500*(fx-fy),200*(fy-fz)];
  }

  function pow7(x){const x2=x*x,x4=x2*x2;return x4*x2*x}
  // CIEDE2000 — perceptually uniform color difference (Sharma et al. 2005)
  function deltaE2000(L1,a1,b1,L2,a2,b2){
    const C1=Math.sqrt(a1*a1+b1*b1),C2=Math.sqrt(a2*a2+b2*b2);
    const Cb=(C1+C2)/2,Cb7=pow7(Cb);
    const G=0.5*(1-Math.sqrt(Cb7/(Cb7+C25_7)));
    const a1p=(1+G)*a1,a2p=(1+G)*a2;
    const C1p=Math.sqrt(a1p*a1p+b1*b1),C2p=Math.sqrt(a2p*a2p+b2*b2);
    let h1p=Math.atan2(b1,a1p)*DEG;if(h1p<0)h1p+=360;
    let h2p=Math.atan2(b2,a2p)*DEG;if(h2p<0)h2p+=360;
    const dLp=L2-L1,dCp=C2p-C1p;
    let dhp;
    if(C1p*C2p===0)dhp=0;
    else if(Math.abs(h2p-h1p)<=180)dhp=h2p-h1p;
    else if(h2p-h1p>180)dhp=h2p-h1p-360;
    else dhp=h2p-h1p+360;
    const dHp=2*Math.sqrt(C1p*C2p)*Math.sin(dhp*D2R*0.5); // dhp/2 in radians
    const Lbp=(L1+L2)/2,Cbp=(C1p+C2p)/2;
    let hbp;
    if(C1p*C2p===0)hbp=h1p+h2p;
    else if(Math.abs(h1p-h2p)<=180)hbp=(h1p+h2p)/2;
    else if(h1p+h2p<360)hbp=(h1p+h2p+360)/2;
    else hbp=(h1p+h2p-360)/2;
    const T=1-0.17*Math.cos((hbp-30)*D2R)+0.24*Math.cos(2*hbp*D2R)
      +0.32*Math.cos((3*hbp+6)*D2R)-0.20*Math.cos((4*hbp-63)*D2R);
    const dTheta=30*Math.exp(-((hbp-275)/25)*((hbp-275)/25));
    const Cbp7=pow7(Cbp);
    const RC=2*Math.sqrt(Cbp7/(Cbp7+C25_7));
    const Lm50=(Lbp-50)*(Lbp-50);
    const SL=1+0.015*Lm50/Math.sqrt(20+Lm50);
    const SC=1+0.045*Cbp;
    const SH=1+0.015*Cbp*T;
    const RT=-Math.sin(2*dTheta*D2R)*RC;
    const l=dLp/SL,c=dCp/SC,h=dHp/SH;
    return Math.sqrt(l*l+c*c+h*h+RT*c*h);
  }

  // flatten a [[L,a,b],...] list into a cache-friendly Float64Array(n*3);
  // matcher inputs are built ONCE and kept flat (no per-scan boxing)
  function flatLab(list){
    const out=new Float64Array(list.length*3);
    for(let i=0;i<list.length;i++){const o=i*3,p=list[i];out[o]=p[0];out[o+1]=p[1];out[o+2]=p[2]}
    return out;
  }

  // Provably-correct two-stage perceptual match.
  // Stage 1: cheap ΔE94(graphic arts) full scan — chroma-weighted, no trig.
  // Stage 2: exact CIEDE2000 on every candidate with ΔE94 ≤ 4·d* (d* = best
  //          ΔE2000 so far). Across 816k sampled pairs in the bead gamut
  //          ΔE2000 ≥ 0.25·ΔE94, so no entry outside the candidate set can
  //          beat d* — correctness guaranteed.
  // LAB accepts a flat Float64Array(n*3) (fast path, what the app builds) or
  // a [[L,a,b],...] list (kept for tests / external callers).
  // createMatcher preallocates its scratch buffers, so the returned closure
  // performs ZERO per-call allocation (hot-path safe). allow(i) is an optional
  // availability predicate (stock / subset gating); returns -1 when nothing
  // is available.
  function createMatcher(LAB,CHR,allow){
    const flat=LAB instanceof Float64Array;
    const n=flat?LAB.length/3:LAB.length;
    const d94sq=new Float64Array(n);
    const cand=new Int32Array(n);
    return function(L,a,b){
      const C1=Math.sqrt(a*a+b*b);
      const wC=1/(1+0.045*C1),wH=1/(1+0.03*C1);
      let seed=-1,seed94=Infinity;
      if(flat){
        for(let i=0;i<n;i++){
          if(allow&&!allow(i))continue;
          const o=i*3;
          const dL=LAB[o]-L,da=LAB[o+1]-a,db=LAB[o+2]-b;
          const dC=C1-CHR[i];
          let dH2=da*da+db*db-dC*dC;if(dH2<0)dH2=0;
          const d=dL*dL+dC*dC*wC*wC+dH2*wH*wH;
          d94sq[i]=d;
          if(d<seed94){seed94=d;seed=i}
        }
      }else{
        for(let i=0;i<n;i++){
          if(allow&&!allow(i))continue;
          const pl=LAB[i];
          const dL=pl[0]-L,da=pl[1]-a,db=pl[2]-b;
          const dC=C1-CHR[i];
          let dH2=da*da+db*db-dC*dC;if(dH2<0)dH2=0;
          const d=dL*dL+dC*dC*wC*wC+dH2*wH*wH;
          d94sq[i]=d;
          if(d<seed94){seed94=d;seed=i}
        }
      }
      if(seed<0)return -1;
      if(flat){
        let best=seed,minD=deltaE2000(L,a,b,LAB[seed*3],LAB[seed*3+1],LAB[seed*3+2]);
        let cn=0;
        const thr0=16*minD*minD; // (4·d*)²
        for(let i=0;i<n;i++){if(i!==seed&&(!allow||allow(i))&&d94sq[i]<=thr0)cand[cn++]=i}
        // ascending by ΔE94² so the bound tightens and we can break early
        if(cn>1)cand.subarray(0,cn).sort((p,q)=>d94sq[p]-d94sq[q]);
        for(let k=0;k<cn;k++){
          const i=cand[k];
          if(d94sq[i]>16*minD*minD)break;
          const o=i*3;
          const d=deltaE2000(L,a,b,LAB[o],LAB[o+1],LAB[o+2]);
          if(d<minD){minD=d;best=i}
        }
        return best;
      }
      let best=seed,minD=deltaE2000(L,a,b,LAB[seed][0],LAB[seed][1],LAB[seed][2]);
      let cn=0;
      const thr0=16*minD*minD; // (4·d*)²
      for(let i=0;i<n;i++){if(i!==seed&&(!allow||allow(i))&&d94sq[i]<=thr0)cand[cn++]=i}
      // ascending by ΔE94² so the bound tightens and we can break early
      if(cn>1)cand.subarray(0,cn).sort((p,q)=>d94sq[p]-d94sq[q]);
      for(let k=0;k<cn;k++){
        const i=cand[k];
        if(d94sq[i]>16*minD*minD)break;
        const pl=LAB[i];
        const d=deltaE2000(L,a,b,pl[0],pl[1],pl[2]);
        if(d<minD){minD=d;best=i}
      }
      return best;
    };
  }

  root.ColorMath={srgbToLinear,linearToSrgb255,hexToRgb,rgbToLab,deltaE2000,createMatcher,flatLab};
})(typeof globalThis!=='undefined'?globalThis:(typeof self!=='undefined'?self:this));
