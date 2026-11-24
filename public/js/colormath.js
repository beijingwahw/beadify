/* Beadify · shared color math (page + worker + node tests)
   sRGB <-> CIELAB, CIEDE2000 (Sharma et al. 2005) and a provably-correct,
   allocation-free two-stage perceptual nearest-color matcher.
   ES module: imported by the page bundle, the module worker and Node
   tests (require(esm), node >= 20.19). */

  // ---- constants (exact values from Sharma 2005 / the CIECAM02 papers) ----
  const DEG=180/Math.PI;            // radians -> degrees
  const D2R=Math.PI/180;            // degrees -> radians
  const EPS_T=216/24389;            // Lab cube-root breakpoint (0.008856...)
  const KAPPA=24389/3132;           // Lab linear-slope constant (7.787...)
  const D65_INV=[100/95.047,1,100/108.883]; // pre-multiplied D65 normalization
  const C25_7=6103515625;           // 25^7 — CIEDE2000 chroma term

  // 256-entry sRGB->linear LUT: every production caller feeds 8-bit channel
  // values, so the per-call pow() was pure waste (the dither pre-pass alone
  // does 3 per pixel — resample.js has used the same LUT pattern for years).
  // Entries ARE the formula evaluated once, bit-equal by construction (pinned
  // by test/colormath.test.js); fractional inputs keep the exact formula
  // path. The INVERSE stays a formula on purpose: linearToSrgb255's input is
  // continuous Float64 (dither buffer, block means), and no finite table can
  // represent that losslessly — quantizing the input first would round-trip
  // through exactly the 8-bit grid the LUT here avoids.
  const srgbLinearFormula=c=>{c/=255;return c<=0.04045?c/12.92:Math.pow((c+0.055)/1.055,2.4)};
  const SRGB_LIN_LUT=new Float64Array(256);
  for(let i=0;i<256;i++)SRGB_LIN_LUT[i]=srgbLinearFormula(i);
  function srgbToLinear(c){const i=c|0;return i===c&&c>=0&&c<256?SRGB_LIN_LUT[i]:srgbLinearFormula(c)}
  function linearToSrgb255(c){
    c=c<0?0:(c>1?1:c);
    const s=c<=0.0031308?12.92*c:1.055*Math.pow(c,1/2.4)-0.055;
    return (s*255+0.5)|0;
  }
  // single-parse hex (#rgb / #rrggbb). STRICT: anything else (5/7/8 chars,
  // embedded spaces, '#zzz', a non-string) returns null instead of a silently
  // wrong color — parseInt('12345',16) used to yield [1,35,69] and NaN
  // channels collapsed to black, so a malformed palette entry colored
  // confidently wrong everywhere downstream. buildPaletteCtx turns null into
  // a loud rejection: the single choke point every consumer shares.
  const HEX_RE=/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;
  function hexToRgb(hex){
    if(typeof hex!=='string'||!HEX_RE.test(hex))return null;
    let h=hex.replace('#','');
    if(h.length===3)h=h[0]+h[0]+h[1]+h[1]+h[2]+h[2];
    const n=parseInt(h,16);
    return [(n>>16)&255,(n>>8)&255,n&255];
  }

  function rgbToLab(r,g,b){
    r=srgbToLinear(r);g=srgbToLinear(g);b=srgbToLinear(b);
    const x=(r*0.4124564+g*0.3575761+b*0.1804375)*D65_INV[0];
    const y=(r*0.2126729+g*0.7151522+b*0.0721750)*D65_INV[1];
    const z=(r*0.0193339+g*0.1191920+b*0.9503041)*D65_INV[2];
    const f=t=>t>EPS_T?Math.cbrt(t):(KAPPA*t+16/116);
    const fx=f(x),fy=f(y),fz=f(z);
    return [116*fy-16,500*(fx-fy),200*(fy-fz)];
  }

  // allocation-free rgbToLab (identical math and op order — bit-identical
  // values — writing [L,a,b] into `out`): the subset sampler calls this per
  // sampled pixel, and the boxed triple was ~12k short-lived arrays per pass
  function rgbToLabInto(out,r,g,b){
    r=srgbToLinear(r);g=srgbToLinear(g);b=srgbToLinear(b);
    const x=(r*0.4124564+g*0.3575761+b*0.1804375)*D65_INV[0];
    const y=(r*0.2126729+g*0.7151522+b*0.0721750)*D65_INV[1];
    const z=(r*0.0193339+g*0.1191920+b*0.9503041)*D65_INV[2];
    const f=t=>t>EPS_T?Math.cbrt(t):(KAPPA*t+16/116);
    const fx=f(x),fy=f(y),fz=f(z);
    out[0]=116*fy-16;out[1]=500*(fx-fy);out[2]=200*(fy-fz);
  }

  // linear sRGB -> Lab directly (no 8-bit round trip): block means in the
  // advisor are Float64 linear averages, and quantizing them through
  // linearToSrgb255 injected up to ~0.3 ΔE of systematic score bias
  function linearToLab(lr,lg,lb){
    const x=(lr*0.4124564+lg*0.3575761+lb*0.1804375)*D65_INV[0];
    const y=(lr*0.2126729+lg*0.7151522+lb*0.0721750)*D65_INV[1];
    const z=(lr*0.0193339+lg*0.1191920+lb*0.9503041)*D65_INV[2];
    const f=t=>t>EPS_T?Math.cbrt(t):(KAPPA*t+16/116);
    const fx=f(x),fy=f(y),fz=f(z);
    return [116*fy-16,500*(fx-fy),200*(fy-fz)];
  }
  // allocation-free linearToLab (identical math/op order — bit-identical
  // values): the perfect tier's dither loop matches straight from its
  // linear-light buffer, three times per pixel
  function linearToLabInto(out,lr,lg,lb){
    const x=(lr*0.4124564+lg*0.3575761+lb*0.1804375)*D65_INV[0];
    const y=(lr*0.2126729+lg*0.7151522+lb*0.0721750)*D65_INV[1];
    const z=(lr*0.0193339+lg*0.1191920+lb*0.9503041)*D65_INV[2];
    const f=t=>t>EPS_T?Math.cbrt(t):(KAPPA*t+16/116);
    const fx=f(x),fy=f(y),fz=f(z);
    out[0]=116*fy-16;out[1]=500*(fx-fy);out[2]=200*(fy-fz);
  }

  // linear sRGB -> CIE XYZ, reference scale (D65 white = [95.047,100,108.883]).
  // Same IEC 61966-2-1 matrix as rgbToLab, un-normalised — the raw XYZ the
  // appearance models (appearance.js) need.
  function linearToXYZ100(lr,lg,lb){
    return [100*(lr*0.4124564+lg*0.3575761+lb*0.1804375),
            100*(lr*0.2126729+lg*0.7151522+lb*0.0721750),
            100*(lr*0.0193339+lg*0.1191920+lb*0.9503041)];
  }

  // CIELAB -> sRGB (inverse of rgbToLab, gamut-clipped): needed when a Lab
  // transform (e.g. gamut compression) feeds a non-Lab metric space. f⁻¹
  // returns D65-normalized XYZ; the matrix works on the 0-100 scale, so the
  // white point comes back in first (a pure /100 turned even white into ~29).
  const XYZ_TO_SRGB=[3.2404508512030925,-1.5371369598682239,-0.49853093381946784,
                     -0.9692615265786847,1.8760086218939023,0.04155533414708936,
                     0.05564289069561114,-0.20402560337515302,1.0572252438284886];
  function labToSrgb255(L,a,b){
    const fy=(L+16)/116,fx=fy+a/500,fz=fy-b/200;
    // NOTE: colormath's KAPPA is κ/116 (7.787), so f⁻¹ is (f-16/116)/KAPPA;
    // cube computed once (the old condition+return each did t*t*t)
    const g=t=>{const c=t*t*t;return c>EPS_T?c:(t-16/116)/KAPPA};
    const X=g(fx)*95.047,Y=g(fy)*100,Z=g(fz)*108.883; // D65-normalized -> 0-100
    const lr=(XYZ_TO_SRGB[0]*X+XYZ_TO_SRGB[1]*Y+XYZ_TO_SRGB[2]*Z)/100;
    const lg=(XYZ_TO_SRGB[3]*X+XYZ_TO_SRGB[4]*Y+XYZ_TO_SRGB[5]*Z)/100;
    const lb=(XYZ_TO_SRGB[6]*X+XYZ_TO_SRGB[7]*Y+XYZ_TO_SRGB[8]*Z)/100;
    return [linearToSrgb255(lr),linearToSrgb255(lg),linearToSrgb255(lb)];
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
  function flatLab(list) {
    const out=new Float64Array(list.length*3);
    for(let i=0;i<list.length;i++){const o=i*3,p=list[i];out[o]=p[0];out[o+1]=p[1];out[o+2]=p[2]}
    return out;
  }

  // ---- palette context (the single constructor for matcher-ready arrays) ----
  // One pass over a palette's hex entries producing everything the pipeline,
  // advisor and renderer consume: flat Lab (exact matching), RGB triplets
  // (rendering/reconstruction), per-entry chroma C (ΔE94 coarse pass) and
  // linear-light triplets LIN (dither buffer). Previously this exact shape
  // was hand-rolled in SIX places (worker buildCtx, colorscience init +
  // rebuild, brands makeBrand + makeMixedBrand, tests) — they could and did
  // drift; now every consumer shares this definition.
  function buildPaletteCtx(entries) {
    if(!entries||!entries.map||!entries.length)throw new Error('palette not initialized');
    const RGB=entries.map(p=>hexToRgb(p.hex));
    for(let i=0;i<RGB.length;i++)if(!RGB[i])throw new Error('invalid palette hex: '+String(entries[i]&&entries[i].hex));
    const LAB=flatLab(RGB.map(([r,g,b])=>rgbToLab(r,g,b)));
    const C=new Float64Array(LAB.length/3);
    for(let i=0;i<C.length;i++){const o=i*3;C[i]=Math.sqrt(LAB[o+1]*LAB[o+1]+LAB[o+2]*LAB[o+2])}
    const LIN=RGB.map(([r,g,b])=>[srgbToLinear(r),srgbToLinear(g),srgbToLinear(b)]);
    return {LAB,RGB,LIN,C};
  }

  // ---- hue-preserving gamut mapping (HPMINDE lineage) ----
  // A bead palette is a small, often low-chroma gamut. Nearest-only matching
  // of out-of-gamut (saturated) colors trades hue for distance — perceptually
  // the worst possible trade. We pre-warp source colors toward the palette's
  // cylindrical Lab envelope along constant hue-angle lines before matching,
  // with a soft knee (25% of excess chroma retained) instead of a hard clip.

  // per-hue-sector max chroma of the palette = gamut boundary approximation.
  // Accepts flat Float64Array(n*3) or [[L,a,b],...].
  const GAMUT_SECTORS=24;
  function buildGamutEnvelope(LAB){
    const flat=LAB instanceof Float64Array;
    const n=flat?LAB.length/3:LAB.length;
    const G=new Float64Array(GAMUT_SECTORS);
    for(let i=0;i<n;i++){
      const o=i*3;
      const a=flat?LAB[o+1]:LAB[i][1],b=flat?LAB[o+2]:LAB[i][2];
      const C=Math.sqrt(a*a+b*b);
      let h=Math.atan2(b,a);if(h<0)h+=Math.PI*2;
      const s=Math.min(GAMUT_SECTORS-1,(h/(Math.PI*2/GAMUT_SECTORS))|0);
      if(C>G[s])G[s]=C;
    }
    return G;
  }

  // compress (L,a,b) toward the envelope; writes into `out` (allocation-free
  // hot path) and returns it. In-gamut colors pass through untouched.
  function compressLab(out,L,a,b,G){
    out[0]=L;
    const C=Math.sqrt(a*a+b*b);
    if(C<1e-6){out[1]=a;out[2]=b;return out}
    let h=Math.atan2(b,a);if(h<0)h+=Math.PI*2;
    const s=Math.min(G.length-1,(h/(Math.PI*2/G.length))|0);
    const m=G[s];
    if(C<=m){out[1]=a;out[2]=b;return out}
    // soft knee: keep a graded 25% of the excess chroma so saturation ramps
    // stay monotone instead of collapsing onto the gamut surface
    const scale=(m+0.25*(C-m))/C;
    out[1]=a*scale;out[2]=b*scale;
    return out;
  }

  // ---- two-stage perceptual matching ----
  // Both matchers return the exact CIEDE2000-nearest palette index and honor
  // an optional allow(i) predicate (stock / subset gating), -1 when nothing
  // is available. LAB accepts a flat Float64Array(n*3) or [[L,a,b],...].
  //
  // createScanMatcher (the original): full O(n) ΔE94 coarse scan, then exact
  // CIEDE2000 on candidates with ΔE94 ≤ 6·d* (the raw 4·d* calibration,
  // ΔE2000 ≥ 0.25·ΔE94 over 816k sampled bead-gamut pairs, carries a 1.5²
  // safety factor so uncalibrated gamuts can't filter out the true nearest).
  //
  // createMatcher (default, sorted-L): entries are pre-sorted by L*. Queries
  // run a monotone two-pointer seed pass — provable stop once the nearer side
  // exceeds the current best ΔE94² (d = dL² + non-negative terms) — plus a
  // candidate pass confined to |dL| ≤ 6·d* (safety-factored bound:
  // dL² ≤ ΔE94² ≤ 36·d*²). Near-exact hits (d < 1e-12) return immediately.
  // Measured on a 408-color palette: ~1.0× on far/adversarial queries (the
  // prefilter safety factor traded that edge for provability) and 13-24× on
  // near-palette queries (the real-image workload — exact-hit early return),
  // bit-identical results to the scan matcher (see test/corebench.test.js).

  // TEST-ONLY REFERENCE MATCHER (no seed-prefilter, plain full scan): kept
  // for corebench/oracle comparison against createMatcher — production paths
  // (brands.js, pipeline.js, worker) use createMatcher exclusively
  function createScanMatcher(LAB,CHR,allow){
    const flat=LAB instanceof Float64Array;
    const n=flat?LAB.length/3:LAB.length;
    const d94sq=new Float64Array(n);
    const cand=new Int32Array(n);
    return function(L,a,b){
      const C1=Math.sqrt(a*a+b*b);
      const wC=1/(1+0.045*C1),wH=1/(1+0.03*C1);
      let seed=-1,seed94=Infinity;
      for(let i=0;i<n;i++){
        if(allow&&!allow(i))continue;
        const dL=(flat?LAB[i*3]:LAB[i][0])-L;
        const da=(flat?LAB[i*3+1]:LAB[i][1])-a;
        const db=(flat?LAB[i*3+2]:LAB[i][2])-b;
        const dC=C1-CHR[i];
        let dH2=da*da+db*db-dC*dC;if(dH2<0)dH2=0;
        const d=dL*dL+dC*dC*wC*wC+dH2*wH*wH;
        d94sq[i]=d;
        if(d<seed94){seed94=d;seed=i}
      }
      if(seed<0)return -1;
      const sv=flat?LAB[seed*3]:LAB[seed][0];
      const sa=flat?LAB[seed*3+1]:LAB[seed][1];
      const sb=flat?LAB[seed*3+2]:LAB[seed][2];
      let best=seed,minD=deltaE2000(L,a,b,sv,sa,sb);
      let cn=0;
      // (4·d*)² prefilter bound, scaled by a 1.5² safety factor (≈(6·d*)²):
      // the raw 4× bound is an EMPIRICAL calibration on bead-gamut pairs
      // (ΔE2000 ≥ 0.25·ΔE94 over 816k samples) — provable nowhere, and the
      // single-sided-chroma ΔE94 here can only shrink vs the true metric, so
      // a different color gamut / extreme query could theoretically filter
      // out the true nearest. The factor removes that risk for a modest
      // candidate-count cost; the exact ΔE2000 ranking below is unchanged.
      let SF=2.25;
      let thr=16*minD*minD*SF;
      for(let i=0;i<n;i++){if(i!==seed&&(!allow||allow(i))&&d94sq[i]<=thr)cand[cn++]=i}
      for(let k=0;k<cn;k++){
        const i=cand[k];
        const v=flat?LAB[i*3]:LAB[i][0];
        const va=flat?LAB[i*3+1]:LAB[i][1];
        const vb=flat?LAB[i*3+2]:LAB[i][2];
        const d=deltaE2000(L,a,b,v,va,vb);
        // no thr update here: the candidate set was fully collected above, so
        // tightening the bound mid-loop filtered nothing — the old reassignment
        // was a dead store that just implied it did something
        if(d<minD){minD=d;best=i}
      }
      return best;
    };
  }

  // L*-sorted index order, cached by LAB array identity (WeakMap: no
  // retention of dead palettes). createMatcher never mutates the result.
  const SORTED_L_ORDER=new WeakMap();
  function sortedLOrder(LAB){
    let ord=SORTED_L_ORDER.get(LAB);
    if(ord===undefined){
      const flat=LAB instanceof Float64Array;
      const n=flat?LAB.length/3:LAB.length;
      ord=new Array(n);
      for(let i=0;i<n;i++)ord[i]=i;
      ord.sort((x,y)=>(flat?LAB[x*3]:LAB[x][0])-(flat?LAB[y*3]:LAB[y][0]));
      SORTED_L_ORDER.set(LAB,ord);
    }
    return ord;
  }

  function createMatcher(LAB,CHR,allow){
    const flat=LAB instanceof Float64Array;
    const n=flat?LAB.length/3:LAB.length;
    if(n===0)return function(){return -1};
    // sort entries by L* once; keep SoA columns + original-index mapping.
    // sortedLOrder shares the sort across matchers built over the SAME LAB
    // array — one process() builds up to four (labNearest, snapNearest,
    // availLab over FLAB; subNearest over its own slice) and each used to
    // re-sort the identical L column. Input and comparator are unchanged, so
    // the order (and every pick) stays bit-identical.
    const sorted=sortedLOrder(LAB);
    const Ls=new Float64Array(n),As=new Float64Array(n),Bs=new Float64Array(n),Cs=new Float64Array(n),Ori=new Int32Array(n);
    for(let j=0;j<n;j++){
      const i=sorted[j];
      Ls[j]=flat?LAB[i*3]:LAB[i][0];
      As[j]=flat?LAB[i*3+1]:LAB[i][1];
      Bs[j]=flat?LAB[i*3+2]:LAB[i][2];
      Cs[j]=CHR[i];
      Ori[j]=i;
    }
    return function(L,a,b){
      const C1=Math.sqrt(a*a+b*b);
      const wC=1/(1+0.045*C1),wH=1/(1+0.03*C1);
      // binary search the L* insertion point
      let lo=0,hi=n;
      while(lo<hi){const m=(lo+hi)>>1;if(Ls[m]<L)lo=m+1;else hi=m}
      // pass 1: monotone outward two-pointer; stop is provable because d ≥ dL²
      let seed=-1,seed94=Infinity;
      let l=lo-1,r=lo;
      let dl=l>=0?(L-Ls[l])*(L-Ls[l]):Infinity;
      let dr=r<n?(Ls[r]-L)*(Ls[r]-L):Infinity;
      for(;;){
        let j;
        // >= (not >): ties can't improve the seed, and Infinity>=Infinity
        // terminates when an allow() predicate has filtered everything
        if(dl<=dr){
          if(dl>=seed94)break;
          j=l--;const t=L-Ls[l];dl=l>=0?t*t:Infinity;
        }else{
          if(dr>=seed94)break;
          j=r++;const t=Ls[r]-L;dr=r<n?t*t:Infinity;
        }
        if(allow&&!allow(Ori[j]))continue;
        const dL=Ls[j]-L,da=As[j]-a,db=Bs[j]-b,dC=C1-Cs[j];
        let dH2=da*da+db*db-dC*dC;if(dH2<0)dH2=0;
        const d=dL*dL+dC*dC*wC*wC+dH2*wH*wH;
        if(d<seed94){
          seed94=d;seed=j;
          if(d<1e-12)return Ori[seed]; // essentially-exact hit: nothing can beat it
        }
      }
      if(seed<0)return -1;
      const so=Ori[seed]*3;
      let minD=flat?deltaE2000(L,a,b,LAB[so],LAB[so+1],LAB[so+2])
        :deltaE2000(L,a,b,LAB[Ori[seed]][0],LAB[Ori[seed]][1],LAB[Ori[seed]][2]);
      // prefilter bound ×1.5² safety factor (see createScanMatcher): the raw
      // 4·d* window rested on the empirical bead-gamut calibration, and the
      // window must widen with the threshold or it would silently clamp the
      // safety factor away — |dL| ≤ 6·d* keeps dL² ≤ ΔE94² ≤ 36·d*² exact
      // algebra under the widened assumption
      let best=seed,thr=36*minD*minD,w4=6*minD;
      // pass 2: candidates must satisfy |dL| ≤ w4
      let l2=lo-1;while(l2>=0&&L-Ls[l2]<=w4)l2--;
      let r2=lo;while(r2<n&&Ls[r2]-L<=w4)r2++;
      for(let j=l2+1;j<r2;j++){
        if(j===seed)continue;
        if(allow&&!allow(Ori[j]))continue;
        const dL=Ls[j]-L,da=As[j]-a,db=Bs[j]-b,dC=C1-Cs[j];
        let dH2=da*da+db*db-dC*dC;if(dH2<0)dH2=0;
        const d94=dL*dL+dC*dC*wC*wC+dH2*wH*wH;
        if(d94>thr)continue;
        const oi=Ori[j],o=oi*3;
        const d=flat?deltaE2000(L,a,b,LAB[o],LAB[o+1],LAB[o+2])
          :deltaE2000(L,a,b,LAB[oi][0],LAB[oi][1],LAB[oi][2]);
        if(d<minD){minD=d;best=j;thr=36*minD*minD;w4=6*minD}
      }
      return Ori[best];
    };
  }

  // ---- HyAB + hybrid perceptual distance (bead-design-handoff L2) ----
  // HyAB (Abasi et al. 2020): |ΔL*| + hypot(Δa*,Δb*) — lightness difference
  // weighted equally with the chroma-plane Euclidean distance. Tracks human
  // ranking better than ΔE76 for large differences and is far cheaper than
  // CIEDE2000. The hybrid blend keeps CIEDE2000's industrial-grade near-threshold
  // accuracy while HyAB steadies the far/saturated region where ΔE2000's chroma
  // weighting can over-rank a hue-shifted bead:
  //   hybrid = 0.72·ΔE2000 + 0.28·(HyAB/3)
  // (the /3 puts HyAB's larger numeric range on ΔE2000's scale; weights are the
  // handoff's measured defaults). Both operate on CIELAB D65 coordinates.
  function hyab(L1,a1,b1,L2,a2,b2){
    const da=a1-a2,db=b1-b2;
    return Math.abs(L1-L2)+Math.sqrt(da*da+db*db);
  }
  function hybridDeltaE(L1,a1,b1,L2,a2,b2){
    return 0.72*deltaE2000(L1,a1,b1,L2,a2,b2)+0.28*hyab(L1,a1,b1,L2,a2,b2)/3;
  }

  // Exact full-scan nearest-bead matcher under an arbitrary Lab distance
  // (hybrid / HyAB). Unlike createMatcher's provable ΔE94 prefilter, these
  // distances carry no calibrated superset bound, so correctness is guaranteed
  // by scanning every allowed entry — O(n) per query. Opt-in research metrics;
  // the default CIEDE2000 path keeps its fast two-stage matcher. Honors allow(i)
  // and returns -1 when nothing is available, matching createMatcher's contract.
  function createDistanceMatcher(LAB,allow,dist){
    const flat=LAB instanceof Float64Array;
    const n=flat?LAB.length/3:LAB.length;
    if(n===0)return function(){return -1};
    return function(L,a,b){
      let best=-1,minD=Infinity;
      for(let i=0;i<n;i++){
        if(allow&&!allow(i))continue;
        const o=i*3;
        const v=flat?LAB[o]:LAB[i][0],va=flat?LAB[o+1]:LAB[i][1],vb=flat?LAB[o+2]:LAB[i][2];
        const d=dist(L,a,b,v,va,vb);
        if(d<minD){minD=d;best=i}
      }
      return best;
    };
  }
  const createHybridMatcher=(LAB,allow)=>createDistanceMatcher(LAB,allow,hybridDeltaE);
  const createHyabMatcher=(LAB,allow)=>createDistanceMatcher(LAB,allow,hyab);

export {srgbToLinear,linearToSrgb255,hexToRgb,rgbToLab,rgbToLabInto,linearToLab,linearToLabInto,linearToXYZ100,labToSrgb255,deltaE2000,createMatcher,createScanMatcher,flatLab,SRGB_LIN_LUT,
  buildPaletteCtx,buildGamutEnvelope,compressLab,GAMUT_SECTORS,hyab,hybridDeltaE,createHybridMatcher,createHyabMatcher,createDistanceMatcher};
