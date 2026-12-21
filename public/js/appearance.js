/* Beadify · research-grade colour appearance & difference metrics
   Three modern perceptual spaces beyond CIELAB+CIEDE2000:
   - OKLab (Ottosson 2020) — closed-form, hue-linear; near-CIEDE2000
     accuracy at Euclidean cost. https://bottosson.github.io/posts/oklab/
   - ICtCp + ΔE_ITP (Dolby / ITU-R BT.2100-2 PQ encoding, ΔE per BT.2124)
     — the HDR-standard visibility metric: ITP halves only T (BT.2124 step 4),
     ΔE_ITP = 720·√(ΔI²+ΔT²+ΔP²), 1 unit ≈ 1 JND.
   - Hellwig & Fairchild (2022) colour appearance model — the CAM16 lineage
     successor (Hellwig & Fairchild, Color Res. Appl., doi:10.1002/col.22792;
     HK-effect extension doi:10.1002/col.22793). Formulation follows
     colour-science's implementation (colour.appearance.XYZ_to_Hellwig2022).
     No official UCS exists; ΔE is Euclidean on (J, M·cos h, M·sin h) —
     the colourfulness plane CAM16-UCS-style metrics normalise.
   Reference values for tests are generated from colour-science by
   tools/oracle/gen_reference.py (tools/oracle/appearance_reference.json).
   ES module: page + worker + node tests. Depends on colormath.js only. */
import {srgbToLinear,linearToSrgb255,linearToXYZ100} from './colormath.js';

  // ---------- OKLab (Ottosson 2020) ----------
  // linear sRGB -> LMS -> (cbrt) -> LMS' -> OKLab. Published matrices carry
  // 10 decimals; the inverse pair is the author's own, not a numerical solve.
  const OK_M1=[0.4122214708,0.5363325363,0.0514459929,
               0.2119034982,0.6806995451,0.1073969566,
               0.0883024619,0.2817188376,0.6299787005];
  const OK_M1I=[4.0767416613,-3.3077115904,0.2309699287,
                -1.2684380041,2.6097574007,-0.3413193963,
                -0.0041960865,-0.7034186145,1.7076147009];
  const OK_M2=[0.2104542553,0.7936177850,-0.0040720468,
               1.9779984951,-2.4285922050,0.4505937099,
               0.0259040371,0.7827717662,-0.8086757660];
  // numeric inverses of OK_M1/OK_M2 (10 dp; agree with the author's published
  // inverse rows — note his M2⁻¹ third row carries a NEGATIVE -1.2914855480)
  const OK_M2I=[0.9999999985,0.3963377922,0.2158037581,
                1.0000000089,-0.1055613423,-0.0638541748,
                1.0000000547,-0.0894841821,-1.2914855379];

  function rgbToOklab(r,g,b){
    const lr=srgbToLinear(r),lg=srgbToLinear(g),lb=srgbToLinear(b);
    const l=Math.cbrt(OK_M1[0]*lr+OK_M1[1]*lg+OK_M1[2]*lb);
    const m=Math.cbrt(OK_M1[3]*lr+OK_M1[4]*lg+OK_M1[5]*lb);
    const s=Math.cbrt(OK_M1[6]*lr+OK_M1[7]*lg+OK_M1[8]*lb);
    return [OK_M2[0]*l+OK_M2[1]*m+OK_M2[2]*s,
            OK_M2[3]*l+OK_M2[4]*m+OK_M2[5]*s,
            OK_M2[6]*l+OK_M2[7]*m+OK_M2[8]*s];
  }

  // allocation-free rgbToOklab (identical math/op order, writes into `out`)
  // — hot-path twin for the subset sampler's per-pixel clustering pass
  function rgbToOklabInto(out,r,g,b){
    const lr=srgbToLinear(r),lg=srgbToLinear(g),lb=srgbToLinear(b);
    const l=Math.cbrt(OK_M1[0]*lr+OK_M1[1]*lg+OK_M1[2]*lb);
    const m=Math.cbrt(OK_M1[3]*lr+OK_M1[4]*lg+OK_M1[5]*lb);
    const s=Math.cbrt(OK_M1[6]*lr+OK_M1[7]*lg+OK_M1[8]*lb);
    out[0]=OK_M2[0]*l+OK_M2[1]*m+OK_M2[2]*s;
    out[1]=OK_M2[3]*l+OK_M2[4]*m+OK_M2[5]*s;
    out[2]=OK_M2[6]*l+OK_M2[7]*m+OK_M2[8]*s;
  }

  function oklabToSrgb255(L,a,b){
    const l=OK_M2I[0]*L+OK_M2I[1]*a+OK_M2I[2]*b;
    const m=OK_M2I[3]*L+OK_M2I[4]*a+OK_M2I[5]*b;
    const s=OK_M2I[6]*L+OK_M2I[7]*a+OK_M2I[8]*b;
    const lr=OK_M1I[0]*l*l*l+OK_M1I[1]*m*m*m+OK_M1I[2]*s*s*s;
    const lg=OK_M1I[3]*l*l*l+OK_M1I[4]*m*m*m+OK_M1I[5]*s*s*s;
    const lb=OK_M1I[6]*l*l*l+OK_M1I[7]*m*m*m+OK_M1I[8]*s*s*s;
    return [linearToSrgb255(lr),linearToSrgb255(lg),linearToSrgb255(lb)];
  }

  // Euclidean ΔE in OKLab (rule of thumb: ~0.02 ≈ just noticeable)
  function deltaEOK(ok1,ok2){
    const d0=ok1[0]-ok2[0],d1=ok1[1]-ok2[1],d2=ok1[2]-ok2[2];
    return Math.sqrt(d0*d0+d1*d1+d2*d2);
  }

  // ---------- ICtCp + ΔE_ITP (BT.2100-2 PQ / BT.2124) ----------
  // linear sRGB -> BT.2020 (product matrix derived offline from the IEC
  // 61966-2-1 and BT.2020 primaries at D65 — see tools/oracle) -> LMS ->
  // PQ self-inverse (ST 2084, 1.0 = 10000 nits) -> ICtCp (Dolby 2016 form).
  const BT2020_FROM_SRGB=[0.627503958204531,0.32927545955223225,0.04330269391936194,
                          0.0691070990004992,0.9195192066915596,0.011359589258349586,
                          0.016394083494234633,0.08801124848947786,0.8953803814987739];
  const LMS_FROM_2020=[1688/4096,2146/4096,262/4096,
                       683/4096,2951/4096,462/4096,
                       99/4096,309/4096,3688/4096];
  const ICTCP_FROM_LMSP=[2048/4096,2048/4096,0,
                         6610/4096,-13613/4096,7003/4096,
                         17933/4096,-17390/4096,-543/4096];
  const PQ_M1=0.1593017578125,PQ_M2=78.84375,PQ_C1=0.8359375,PQ_C2=18.8515625,PQ_C3=18.6875;
  const PQ_PEAK=10000; // nits at signal 1.0 (reference display, ST 2084)

  // ST 2084 inverse EOTF: signal in [0,1] from luminance ratio Y/PEAK
  function pq(y){
    const p=Math.pow(y/PQ_PEAK,PQ_M1);
    return Math.pow((PQ_C1+PQ_C2*p)/(1+PQ_C3*p),PQ_M2);
  }

  function rgbToIctcp(r,g,b){
    const lr=srgbToLinear(r),lg=srgbToLinear(g),lb=srgbToLinear(b);
    const r2=BT2020_FROM_SRGB[0]*lr+BT2020_FROM_SRGB[1]*lg+BT2020_FROM_SRGB[2]*lb;
    const g2=BT2020_FROM_SRGB[3]*lr+BT2020_FROM_SRGB[4]*lg+BT2020_FROM_SRGB[5]*lb;
    const b2=BT2020_FROM_SRGB[6]*lr+BT2020_FROM_SRGB[7]*lg+BT2020_FROM_SRGB[8]*lb;
    const l=pq(LMS_FROM_2020[0]*r2+LMS_FROM_2020[1]*g2+LMS_FROM_2020[2]*b2);
    const m=pq(LMS_FROM_2020[3]*r2+LMS_FROM_2020[4]*g2+LMS_FROM_2020[5]*b2);
    const s=pq(LMS_FROM_2020[6]*r2+LMS_FROM_2020[7]*g2+LMS_FROM_2020[8]*b2);
    return [ICTCP_FROM_LMSP[0]*l+ICTCP_FROM_LMSP[1]*m+ICTCP_FROM_LMSP[2]*s,
            ICTCP_FROM_LMSP[3]*l+ICTCP_FROM_LMSP[4]*m+ICTCP_FROM_LMSP[5]*s,
            ICTCP_FROM_LMSP[6]*l+ICTCP_FROM_LMSP[7]*m+ICTCP_FROM_LMSP[8]*s];
  }
  // allocation-free rgbToIctcp (identical math/op order — bit-identical
  // values): the pipeline's research-metric path calls it per pixel
  function rgbToIctcpInto(out,r,g,b){
    const lr=srgbToLinear(r),lg=srgbToLinear(g),lb=srgbToLinear(b);
    const r2=BT2020_FROM_SRGB[0]*lr+BT2020_FROM_SRGB[1]*lg+BT2020_FROM_SRGB[2]*lb;
    const g2=BT2020_FROM_SRGB[3]*lr+BT2020_FROM_SRGB[4]*lg+BT2020_FROM_SRGB[5]*lb;
    const b2=BT2020_FROM_SRGB[6]*lr+BT2020_FROM_SRGB[7]*lg+BT2020_FROM_SRGB[8]*lb;
    const l=pq(LMS_FROM_2020[0]*r2+LMS_FROM_2020[1]*g2+LMS_FROM_2020[2]*b2);
    const m=pq(LMS_FROM_2020[3]*r2+LMS_FROM_2020[4]*g2+LMS_FROM_2020[5]*b2);
    const s=pq(LMS_FROM_2020[6]*r2+LMS_FROM_2020[7]*g2+LMS_FROM_2020[8]*b2);
    out[0]=ICTCP_FROM_LMSP[0]*l+ICTCP_FROM_LMSP[1]*m+ICTCP_FROM_LMSP[2]*s;
    out[1]=ICTCP_FROM_LMSP[3]*l+ICTCP_FROM_LMSP[4]*m+ICTCP_FROM_LMSP[5]*s;
    out[2]=ICTCP_FROM_LMSP[6]*l+ICTCP_FROM_LMSP[7]*m+ICTCP_FROM_LMSP[8]*s;
  }

  // BT.2124 Step 4 scales ONLY the T channel: T = 0.5·CT, P = CP;
  // ΔE_ITP = 720·√(ΔI²+ΔT²+ΔP²) on the scaled triple (1 unit ≈ 1 JND).
  // Inputs are two 0-255 RGB triples.
  function deltaEITP(rgb1,rgb2){
    const a=rgbToIctcp(rgb1[0],rgb1[1],rgb1[2]),b=rgbToIctcp(rgb2[0],rgb2[1],rgb2[2]);
    const dI=a[0]-b[0],dT=0.5*(a[1]-b[1]),dP=a[2]-b[2];
    return 720*Math.sqrt(dI*dI+dT*dT+dP*dP);
  }

  // ---------- Hellwig & Fairchild (2022) ----------
  // CAM16 adaptation matrix M16, D65 reference white (colormath convention)
  const M16=[0.401288,0.650173,-0.051461,
             -0.250268,1.204414,0.045854,
             -0.002079,0.048952,0.953127];
  const D65=[95.047,100,108.883];
  const SURROUND={average:{F:1.0,c:0.69,Nc:1.0},dim:{F:0.9,c:0.59,Nc:0.9},dark:{F:0.8,c:0.525,Nc:0.8}};
  const DEG=180/Math.PI;

  // post-adaptation non-linear response compression (CIECAM02/Hunt form):
  // x=(|F_L·RGB|/100)^0.42; 400·sign·x/(27.13+x)+0.1
  function hwCompress(v,FL){
    const x=Math.pow(Math.abs(FL*v/100),0.42);
    return 400*(v<0?-1:v>0?1:0)*x/(27.13+x)+0.1;
  }

  // viewing-condition constants computed ONCE per condition (the per-color
  // forward transform then reuses them: one matmul + three pows + trig)
  function buildHellwigCond(LA,Yb,surround){
    const S=surround?SURROUND[surround]:SURROUND.average;
    const rw=M16[0]*D65[0]+M16[1]*D65[1]+M16[2]*D65[2];
    const gw=M16[3]*D65[0]+M16[4]*D65[1]+M16[5]*D65[2];
    const bw=M16[6]*D65[0]+M16[7]*D65[1]+M16[8]*D65[2];
    let D=S.F*(1-(1/3.6)*Math.exp(-(LA+42)/92));
    if(D<0)D=0;else if(D>1)D=1;
    const k=1/(5*LA+1),k4=k*k*k*k,f5=5*LA;
    const FL=0.2*k4*f5+0.1*(1-k4)*(1-k4)*Math.cbrt(f5);
    const z=1.48+Math.sqrt(Yb/D65[1]);
    const DR=D*D65[1]/rw+1-D,DG=D*D65[1]/gw+1-D,DB=D*D65[1]/bw+1-D;
    const aw=2*hwCompress(DR*rw,FL)+hwCompress(DG*gw,FL)+0.05*hwCompress(DB*bw,FL)-0.305;
    return {FL,cz:S.c*z,Nc:S.Nc,c:S.c,DR,DG,DB,aw};
  }
  // screen-viewing default: ~320 nit display, L_A ≈ 20% of white, sRGB-ish
  // background (Y_b = 20 ≈ L* 50), average surround
  const HELLWIG_DEFAULT=buildHellwigCond(64,20,'average');

  // eccentricity factor e_t — Hellwig's Fourier-series replacement for
  // CIECAM02's et = cos(...)+3.6 (h in radians)
  function hwEcc(hr){
    return 1-0.0582*Math.cos(hr)-0.0258*Math.cos(2*hr)-0.1347*Math.cos(3*hr)
      +0.0289*Math.cos(4*hr)-0.1475*Math.sin(hr)-0.0308*Math.sin(2*hr)
      +0.0385*Math.sin(3*hr)+0.0096*Math.sin(4*hr);
  }
  // Helmholtz-Kohlrausch hue dependency (h in radians)
  function hwHK(hr){
    return -0.160*Math.cos(hr)+0.132*Math.cos(2*hr)-0.405*Math.sin(hr)+0.080*Math.sin(2*hr)+0.792;
  }

  // shared pre-correlate stage of the two Hellwig exports: linear sRGB ->
  // XYZ100 -> M16 chromatic adaptation -> non-linear compression -> opponent
  // axes + Achromatic signal. rgbToHellwig (full correlates, UI-facing) and
  // rgbToHellwigJab (matcher coords) used to carry two near-copies of this —
  // a formula edit in one silently diverged J from Jab. Identical math/op
  // order to the historical inline code (bit-for-bit outputs).
  // NOTE: the −0.305 offset of A follows colour-science's Hellwig2022 (it
  // cancels only the three per-channel +0.1 of hwCompress, NOT CAM16's
  // original −2.05 — "correcting" it skews J by 21–26%).
  function hellwigPre(r,g,b,cond){
    const K=cond||HELLWIG_DEFAULT;
    const lin=linearToXYZ100(srgbToLinear(r),srgbToLinear(g),srgbToLinear(b));
    const R0=M16[0]*lin[0]+M16[1]*lin[1]+M16[2]*lin[2];
    const R1=M16[3]*lin[0]+M16[4]*lin[1]+M16[5]*lin[2];
    const R2=M16[6]*lin[0]+M16[7]*lin[1]+M16[8]*lin[2];
    const a0=hwCompress(K.DR*R0,K.FL),a1=hwCompress(K.DG*R1,K.FL),a2=hwCompress(K.DB*R2,K.FL);
    const pa=a0-12*a1/11+a2/11,pb=(a0+a1-2*a2)/9;
    let A=2*a0+a1+0.05*a2-0.305;
    if(A<0)A=0; // float noise guard near black (exact A(black)=0)
    return {pa,pb,A};
  }

  // full correlates from 0-255 RGB; cond from buildHellwigCond()
  function rgbToHellwig(r,g,b,cond){
    const K=cond||HELLWIG_DEFAULT;
    const {pa,pb,A}=hellwigPre(r,g,b,K);
    const J=100*Math.pow(A/K.aw,K.cz);
    const M=43*K.Nc*hwEcc(Math.atan2(pb,pa))*Math.sqrt(pa*pa+pb*pb);
    let h=Math.atan2(pb,pa)*DEG;if(h<0)h+=360;
    const Q=(2/K.c)*(J/100)*K.aw;
    const C=35*M/K.aw;
    // Q→0 at/below exact black (J=0): 100·M/Q is Inf near-black and 0/0=NaN
    // at black — the physical limit is s=0 (no chroma ⇒ no saturation), the
    // same philosophy as the A<0 float-noise guard above
    const s=Q>1e-9?100*M/Q:0;
    const JHK=J+hwHK(Math.atan2(pb,pa))*Math.pow(C,0.587);
    return {J,C,h,Q,M,s,JHK,QHK:(2/K.c)*(JHK/100)*K.aw};
  }

  // matcher-ready coords: (J, M·cos h, M·sin h) — Euclidean there is the
  // ΔE used for palette matching (no official Hellwig UCS exists)
  function rgbToHellwigJab(r,g,b,cond){
    const K=cond||HELLWIG_DEFAULT;
    const {pa,pb,A}=hellwigPre(r,g,b,K);
    // M·cos h = 43·Nc·e_t·√(a²+b²)·(a/√) = 43·Nc·e_t·a — no polar detour
    const e=43*K.Nc*hwEcc(Math.atan2(pb,pa));
    return [100*Math.pow(A/K.aw,K.cz),e*pa,e*pb];
  }
  // allocation-free rgbToHellwigJab, math/op order identical (linearToXYZ100
  // and hellwigPre's {pa,pb,A} inlined as scalars — bit-identical outputs):
  // the pipeline's research-metric path calls it per pixel, where the boxed
  // form cost two short-lived allocations each
  function rgbToHellwigJabInto(out,r,g,b,cond){
    const K=cond||HELLWIG_DEFAULT;
    const lr=srgbToLinear(r),lg=srgbToLinear(g),lb=srgbToLinear(b);
    const x=100*(lr*0.4124564+lg*0.3575761+lb*0.1804375);
    const y=100*(lr*0.2126729+lg*0.7151522+lb*0.0721750);
    const z=100*(lr*0.0193339+lg*0.1191920+lb*0.9503041);
    const R0=M16[0]*x+M16[1]*y+M16[2]*z;
    const R1=M16[3]*x+M16[4]*y+M16[5]*z;
    const R2=M16[6]*x+M16[7]*y+M16[8]*z;
    const a0=hwCompress(K.DR*R0,K.FL),a1=hwCompress(K.DG*R1,K.FL),a2=hwCompress(K.DB*R2,K.FL);
    const pa=a0-12*a1/11+a2/11,pb=(a0+a1-2*a2)/9;
    let A=2*a0+a1+0.05*a2-0.305;
    if(A<0)A=0; // float noise guard near black (exact A(black)=0)
    const e=43*K.Nc*hwEcc(Math.atan2(pb,pa));
    out[0]=100*Math.pow(A/K.aw,K.cz);out[1]=e*pa;out[2]=e*pb;
  }

  function deltaEHellwig(rgb1,rgb2,cond){
    const a=rgbToHellwigJab(rgb1[0],rgb1[1],rgb1[2],cond);
    const b=rgbToHellwigJab(rgb2[0],rgb2[1],rgb2[2],cond);
    const d0=a[0]-b[0],d1=a[1]-b[1],d2=a[2]-b[2];
    return Math.sqrt(d0*d0+d1*d1+d2*d2);
  }

  // ---------- Euclidean nearest matcher ----------
  // for any perceptually-uniform 3-space (OKLab / ICtCp / Hellwig J'a'b'):
  // FLAT is Float64Array(n*3) or [[x,y,z],...]; honors allow(i), -1 if none
  function createEuclidMatcher(FLAT,allow){
    const flat=FLAT instanceof Float64Array;
    const n=flat?FLAT.length/3:FLAT.length;
    return function(x,y,z){
      let best=-1,minD=Infinity;
      for(let i=0;i<n;i++){
        if(allow&&!allow(i))continue;
        const d0=(flat?FLAT[i*3]:FLAT[i][0])-x;
        const d1=(flat?FLAT[i*3+1]:FLAT[i][1])-y;
        const d2=(flat?FLAT[i*3+2]:FLAT[i][2])-z;
        const d=d0*d0+d1*d1+d2*d2;
        if(d<minD){minD=d;best=i}
      }
      return best;
    };
  }

export {rgbToOklab,rgbToOklabInto,oklabToSrgb255,deltaEOK,rgbToIctcp,rgbToIctcpInto,deltaEITP,
  buildHellwigCond,rgbToHellwig,rgbToHellwigJab,rgbToHellwigJabInto,deltaEHellwig,HELLWIG_DEFAULT,
  createEuclidMatcher};
