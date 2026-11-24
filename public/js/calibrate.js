/* Beadify · photometric calibration (CAL) — from NOMINAL physics to MEASURED
   ---------------------------------------------------------------------------
   WHY THIS EXISTS (the honesty boundary, broken):
   physical.js ships the artwork-space forward model with NOMINAL constants —
   perler-family disk/hole ratios read off a spec sheet. Round 28 was explicit
   about the consequence: the DIRECTION of the compensation is robust, the
   MAGNITUDE is not; ironed and un-ironed pieces differ; every artwork-space
   conclusion is conditional on that un-measured model. This module removes
   the condition the way print shops removed it a century ago: you cannot
   guess dot gain, you CALIBRATE it against the press you actually run.

   THE PROTOCOL (product flow):
   1. 生成标定图 — an (n+2)² swatch of representative palette colors with a
      one-cell BLACK border ring, laid out as a normal beadify pattern (the
      user builds it with their own beads on their own board — brand, batch,
      pegboard color and all).
   2. The user irons it (or doesn't — both are valid calibrations of their
      respective physics) and photographs it lying on plain white paper with
      a paper margin visible on all four sides, top-down, even light.
   3. 上传标定照片 — this module locates the black ring, means each inner
      cell, means the paper margin, and FITS the affine forward model.

   THE MATH (per cell i, channel c, all linear light):
     obs_c(i) = W_c · (kc · bead_c(i) + add_c) + noise
   · per-channel OLS recovers A_c = W_c·kc and B_c = W_c·add_c;
   · W_c/W_ref = A_c/A_ref — the white balance divides out of the SLOPES,
     so wb is estimated from the data itself, assumption-free;
   · the paper margin pins the one remaining unknown: with the reference's
     nominal linear reflectance refLin, E = W_ref follows, and
       kc = A_ref/E,   add_c = (B_c·A_ref/A_c)/E
   · residuals are reported BOTH ways: the fitted model's mean ΔE2000 AND
     the flat-square null model's (kc=1, add=0) — the null is INSIDE the
     fit family, so a piece whose true physics is flat calibrates TO flat
     (residDE ≈ nullDE ≈ photo noise) instead of being over-corrected.

   NON-IDENTIFIABILITY (proved, and the reason step 2 demands the paper):
   a swatch photo alone yields the 6 numbers (A_c, B_c); the physical
   unknowns are 7 (W·3, kc, add·3). For any λ>0 the scaled world
   (λW, kc, add) produces identical pixels — a 1-dim scale kernel. An
   external photometric reference (paper/card of known reflectance) is
   the minimal anchor that breaks it. fitAffine REJECTS anchor-free calls.

   PROF (round 30) — from a fitted MODEL to a measured PROFILE:
   the affine pair is still a parametric family, and three boundaries of
   round 29 lived exactly there. This round removes the parameters the
   same way print removed them after TVI curves — with a full
   characterization target (the IT8/ECI chart of photography and ICC
   profiling): every palette color gets its own patch, and the fit
   measures the forward model AT each color:
   · TONE RESPONSE γ — the round-29 math assumed the camera's encoded
     JPEG decodes back to linear light (standard sRGB round trip). Phone
     tone mapping breaks that. A single power γ in the linear domain
     COMMUTES through the whole anchor chain (exposure/WB/paper divide
     out identically), so for each candidate γ the powered observations
     feed the very same fitAffine; γ is scored in RAW decoded space and
     recovered by a deterministic 1-D search — the tone curve becomes a
     measured quantity (γ̂ printed in the UI, ≈1 = consistent with sRGB);
   · FLAT FIELD — the paper margin is a uniform-reflectance field that
     spans the frame: its pixels ARE the illumination+vignette field.
     A 4-term per-channel model (level + tilt x/y + radial) is fitted on
     bright margin pixels and divided out of the cell means — the paper
     ANCHOR becomes the fitted center level instead of a corner-dodging
     quartile heuristic. Dome flats in astronomy, strip scans on press
     scanners, same idea: measure the light, don't demand it be even;
   · PER-COLOR TABLE — with a full-palette chart the affine family is
     not just fitted, it is SUPERSEDED: each palette color's effective
     linear color ē_i is measured directly (per-color pigment shifts,
     gloss, scattering included, no family left to be conditional on).
     PROPOSITION (why the full chart is necessary, not convenient): the
     effective value at palette color i is an independent unknown of the
     medium; two worlds that differ ONLY at colors absent from the swatch
     produce identical photos, so NO estimator can measure them from it —
     dropping the model family REQUIRES a patch of every color. The
     affine fit stays as the null model: per-color deviations from it are
     reported (mean/max ΔE), so "richer physics shows up as residDE"
     becomes "richer physics is measured, per color".

   HONEST BOUNDARIES (must travel with this feature):
   · the anchor's nominal reflectance is itself an approximation (office
     paper ≈ 0.85 ± ~0.05 linear): a ±6% prior error rescales kc by the
     same ±6% — and the per-color table inherits it as a global scale —
     bounded, monotone, and ~an order below the ±20-30% brand-to-brand
     spread the calibration exists to remove;
   · the tone family is a single power law: stronger tone curves (local
     contrast, HDR blends) are only partially absorbed — residDE stays
     the sentinel;
   · the flat-field family is smooth (level+tilt+radial per channel):
     higher-spatial-frequency illumination (a nearby lamp's hot spot) is
     not modeled; the fitted field's corner swing is reported;
   · the per-color table is valid for THE chart that was photographed:
     same beads, same finish, same lighting protocol (the palette token
     guards the palette side; re-ironing/re-shooting is on the user);
   · bead-to-bead and photo noise enter every regression (n ≥ 6 cells;
     the full chart averages them over up to 24² patches);
   · quick 6×6 swatches measure the AFFINE pair only — per-color tables
     require the full chart (see the proposition above; no interpolation
     between the two modes is offered, deliberately).
   ES module: page + worker + node tests. Depends only on colormath. */
import * as CM from './colormath.js';

// ---- deterministic percentile (ascending sort of a copy; q ∈ [0,1]) ----
function pct(sorted,q){
  const i=Math.min(sorted.length-1,Math.max(0,Math.round(q*(sorted.length-1))));
  return sorted[i];
}

// ---- representative swatch ------------------------------------------------
// Inner n×n picks spread by palette lightness (quantile indices over the
// L-sorted palette: extremes included by construction, chroma spread rides
// along). Deterministic; the caller zips inner labels row-major with photo
// cells row-major inside the ring. Ring = darkest entry (bbox anchor).
// Loud on palettes too small to condition a regression.
// size: number | {size} → quick representative picks (round 29);
//       {full:true} → the FULL-PALETTE characterization chart (round 30):
//       inner = ⌈√n⌉ so every palette color gets its own patch — the
//       quantile walk with need ≥ n never skips an index (consecutive
//       picks step by (n-1)/(need-1) < 1), which is what makes the
//       per-color table identifiable (see the header proposition).
function swatchLabels(pal,size){
  const n=pal.LAB instanceof Float64Array?pal.LAB.length/3:pal.LAB.length;
  const o=(size!=null&&typeof size==='object')?size:{size};
  const isFull=o.full===true;
  let inner;
  if(isFull){
    inner=Math.max(3,Math.ceil(Math.sqrt(n)));
    if(inner>24)
      throw new RangeError('calibrate: full chart for '+n+' colors would need a '+inner+'×'+inner+' grid (>24) — 请改用快速标定（6×6 仿射）');
  }else{
    inner=o.size==null?Math.max(3,Math.min(6,Math.floor(Math.sqrt(n)))):o.size;
    if(!Number.isInteger(inner)||inner<3||inner>12)
      throw new RangeError('calibrate: swatch size must be an int in [3,12], got '+String(size));
  }
  const need=inner*inner;
  if(n<Math.max(need,9)&&!isFull)
    throw new RangeError('calibrate: palette of '+n+' colors cannot fill a '+inner+'×'+inner+' swatch (need ≥ '+Math.max(need,9)+')');
  if(n<9)
    throw new RangeError('calibrate: palette of '+n+' colors cannot condition a regression (need ≥ 9)');
  const order=[...Array(n).keys()].sort((a,b)=>pal.LAB[a*3]-pal.LAB[b*3]||a-b);
  const labels=new Int32Array(need);
  for(let k=0;k<need;k++)
    labels[k]=order[Math.round(k*(n-1)/(need-1))]; // evenly spaced, ends pinned
  const ring=order[0]; // darkest = border ring
  const full=inner+2;
  const grid=new Int32Array(full*full).fill(ring);
  for(let r=0;r<inner;r++)for(let c=0;c<inner;c++)
    grid[(r+1)*full+(c+1)]=labels[r*inner+c];
  return {labels,size:inner,full,ring,grid};
}

// ---- flat-field (illumination) fit from the paper margin -------------------
// The paper margin is a uniform-reflectance field spanning the frame: its
// pixels ARE the per-channel illumination+vignette field composited with the
// camera response. Standard 4-term model per channel (level + tilt x/y +
// radial), shared basis across channels, solved by deterministic Gauss
// elimination on the normal equations. Returns per-channel coefficient rows
// [c0,c1,c2,c3] or null when under-conditioned.
function solve4(M){
  // Gauss-Jordan on [M | I]: the right half becomes M⁻¹ (elimination ops
  // must reach the RHS too — a plain LU without forward substitution solves
  // the wrong system). Null when (near-)singular.
  const n=4,A=[];
  for(let i=0;i<n;i++){A.push(M[i].slice());for(let j=0;j<n;j++)A[i].push(i===j?1:0);}
  for(let k=0;k<n;k++){
    let piv=k;
    for(let i=k+1;i<n;i++)if(Math.abs(A[i][k])>Math.abs(A[piv][k]))piv=i;
    if(!(Math.abs(A[piv][k])>1e-12))return null;
    if(piv!==k){const t=A[piv];A[piv]=A[k];A[k]=t;}
    const d=A[k][k];
    for(let j=k;j<n*2;j++)A[k][j]/=d;
    for(let i=0;i<n;i++){
      if(i===k)continue;
      const f=A[i][k];
      if(!f)continue;
      for(let j=k;j<n*2;j++)A[i][j]-=f*A[k][j];
    }
  }
  const inv=[];
  for(let i=0;i<n;i++)inv.push(A[i].slice(n));
  return inv;
}
function fieldFit(samples){ // samples: [{u,v,rgb:[r,g,b]}] in decoded linear
  const M=[[0,0,0,0],[0,0,0,0],[0,0,0,0],[0,0,0,0]];
  const R=[[0,0,0,0],[0,0,0,0],[0,0,0,0]];
  for(let i=0;i<samples.length;i++){
    const s=samples[i],b=[1,s.u,s.v,s.u*s.u+s.v*s.v];
    for(let k=0;k<4;k++){
      for(let j=0;j<4;j++)M[k][j]+=b[k]*b[j];
      for(let c=0;c<3;c++)R[c][k]+=b[k]*s.rgb[c];
    }
  }
  const inv=solve4(M);
  if(!inv)return null;
  const coef=[];
  for(let c=0;c<3;c++){
    const row=[0,0,0,0];
    for(let k=0;k<4;k++)for(let j=0;j<4;j++)row[k]+=inv[k][j]*R[c][j];
    coef.push(row);
  }
  return coef;
}
function fieldAt(coef,u,v,c){return coef[c][0]+coef[c][1]*u+coef[c][2]*v+coef[c][3]*(u*u+v*v);}

// ---- photo analysis ---------------------------------------------------------
// dark-threshold factor: the black ring reads ~4-6% of paper luminance, dark
// beads stay below a quarter of it; bright paper margin defines the scale
// (ratio threshold = exposure-invariant).
const RING_T=0.25;

// Locate the ring's bounding box, mean each inner cell (central inset —
// cell boundaries at the fused seam), mean the paper margin, and (round 30,
// opts.field !== false) fit + divide out the illumination field measured on
// the paper itself — the paper ANCHOR becomes the fitted center level. The
// pre-field top-quartile anchor remains the fallback for degenerate margins.
// Throws loudly with user-actionable guidance on every failure mode.
function analyzePhoto(rgba,w,h,rows,cols,opts){
  if(!(rgba&&rgba.length>=w*h*4))throw new RangeError('calibrate: rgba needs >= '+w*h*4+' bytes for '+w+'×'+h);
  if(!Number.isInteger(rows)||!Number.isInteger(cols)||rows<3||cols<3)
    throw new RangeError('calibrate: inner grid must be ≥3×3, got '+cols+'×'+rows);
  const o=opts||{};
  const N=w*h,Y=new Float64Array(N);
  for(let i=0;i<N;i++){
    const r=CM.srgbToLinear(rgba[i*4]),g=CM.srgbToLinear(rgba[i*4+1]),b=CM.srgbToLinear(rgba[i*4+2]);
    Y[i]=0.2126*r+0.7152*g+0.0722*b;
  }
  const sY=Float64Array.from(Y).sort();
  const paperP90=pct(sY,0.9);
  if(!(paperP90>1e-4))throw new RangeError('calibrate: photo too dark to analyze (p90 luminance '+paperP90.toExponential(2)+') — 请在均匀明亮光线下重拍');
  const t=RING_T*paperP90;
  let x0=w,x1=-1,y0=h,y1=-1;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)
    if(Y[y*w+x]<t){if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;}
  if(x1<0)throw new RangeError('calibrate: black border ring not found — 请确保标定图外圈为最深色豆、照片中完整可见');
  const bw=x1-x0+1,bh=y1-y0+1;
  if(bw<8*cols||bh<8*rows)throw new RangeError('calibrate: swatch too small in photo ('+bw+'×'+bh+' px) — 请靠近拍摄使标定图占画面 1/3 以上');
  const aspect=bw/bh,exp=(cols+2)/(rows+2);
  if(Math.abs(aspect-exp)/exp>0.3)
    throw new RangeError('calibrate: grid aspect '+aspect.toFixed(2)+' ≠ expected '+exp.toFixed(2)+' — 请正对俯拍，避免倾斜/裁切');
  const frac=(bw*bh)/(w*h);
  if(frac>0.985)throw new RangeError('calibrate: no paper margin visible — 请把标定图放在白纸中央，四边各留出纸边');
  if(frac<0.1)throw new RangeError('calibrate: swatch occupies only '+(100*frac).toFixed(0)+'% of the photo — 请靠近拍摄');
  // inner cell means (inset dodges seam/JPEG ringing at cell boundaries)
  const cw=bw/(cols+2),ch=bh/(rows+2),INSET=0.18;
  const cells=[];
  for(let r=1;r<=rows;r++)for(let c=1;c<=cols;c++){
    const sx0=Math.round(x0+c*cw+INSET*cw),sx1=Math.round(x0+(c+1)*cw-INSET*cw);
    const sy0=Math.round(y0+r*ch+INSET*ch),sy1=Math.round(y0+(r+1)*ch-INSET*ch);
    let R=0,G=0,B=0,m=0;
    for(let y=sy0;y<sy1;y++)for(let x=sx0;x<sx1;x++){
      const p=(y*w+x)*4;
      R+=CM.srgbToLinear(rgba[p]);G+=CM.srgbToLinear(rgba[p+1]);B+=CM.srgbToLinear(rgba[p+2]);m++;
    }
    if(!m)throw new RangeError('calibrate: degenerate cell geometry at ('+r+','+c+') — photo resolution too low');
    cells.push([R/m,G/m,B/m]);
  }
  // paper reference (fallback anchor): brightest quartile of the margin
  const margin=[];
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)
    if(x<x0||x>x1||y<y0||y>y1)margin.push(Y[y*w+x]);
  if(margin.length<w)throw new RangeError('calibrate: paper margin under '+w+' px — 请四边多留纸边');
  const sm=Float64Array.from(margin).sort();
  const mt=pct(sm,0.75);
  let pR=0,pG=0,pB=0,pm=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    if(x>=x0&&x<=x1&&y>=y0&&y<=y1)continue;
    if(Y[y*w+x]<mt)continue;
    const p=(y*w+x)*4;
    pR+=CM.srgbToLinear(rgba[p]);pG+=CM.srgbToLinear(rgba[p+1]);pB+=CM.srgbToLinear(rgba[p+2]);pm++;
  }
  if(pm<8)throw new RangeError('calibrate: not enough well-lit paper pixels ('+pm+') — 请在明亮均匀光线下拍摄');
  let paper=[pR/pm,pG/pm,pB/pm],field={ok:false,range:0};
  if(o.field!==false){
    // bright-masked stride samples of the margin (shadows/hands dodged) →
    // per-channel field; normalized F = field/c0 so F(swatch center)=1
    const cx=(x0+x1)/2,cy=(y0+y1)/2,rx=Math.max(1,(x1-x0)/2),ry=Math.max(1,(y1-y0)/2);
    const stride=Math.max(1,Math.floor(Math.sqrt((w*h)/40000)));
    const samples=[];
    for(let y=0;y<h;y+=stride)for(let x=0;x<w;x+=stride){
      if(x>=x0&&x<=x1&&y>=y0&&y<=y1)continue;
      if(Y[y*w+x]<0.5*paperP90)continue;
      const p=(y*w+x)*4;
      samples.push({u:(x-cx)/rx,v:(y-cy)/ry,
        rgb:[CM.srgbToLinear(rgba[p]),CM.srgbToLinear(rgba[p+1]),CM.srgbToLinear(rgba[p+2])]});
    }
    const coef=samples.length>=400?fieldFit(samples):null;
    if(coef&&coef.every(c=>c[0]>1e-4)){
      const F=(u,v,c)=>fieldAt(coef,u,v,c)/coef[c][0];
      // sanity: the normalized field must stay physical across the swatch —
      // a wild extrapolation (misphoto, strong shade gradient) falls back
      let ok=true,range=0;
      for(const cu of [[-1,-1],[1,-1],[-1,1],[1,1],[0,0]])
        for(let c=0;c<3;c++){
          const f=F(cu[0],cu[1],c);
          if(!(f>0.3&&f<3))ok=false;
          range=Math.max(range,Math.abs(f-1));
        }
      if(ok){
        for(let r=0;r<rows;r++)for(let c2=0;c2<cols;c2++){
          const cell=cells[r*cols+c2];
          const u=((x0+(c2+1.5)*cw)-cx)/rx,v=((y0+(r+1.5)*ch)-cy)/ry;
          for(let c=0;c<3;c++)cell[c]/=F(u,v,c);
        }
        paper=[coef[0][0],coef[1][0],coef[2][0]]; // anchor = center level
        field={ok:true,range};
      }
    }
  }
  return {cells,paper,bbox:{x0,y0,w:bw,h:bh},cellW:cw,cellH:ch,field};
}

// ---- the fit -----------------------------------------------------------------
// cells: observed linear means; beadsLin: matching catalog linear colors;
// opts.refLin: nominal LINEAR reflectance of the photographed reference
// (paper ≈ [0.85,0.85,0.85]; an 18% gray card ≈ [0.18,0.18,0.18]).
// Returns the measured affine forward model + honesty diagnostics. Pure.
function fitAffine(cells,beadsLin,opts){
  const n=cells.length;
  if(!Number.isInteger(n)||n<6)throw new RangeError('calibrate: need ≥6 cells for the regression, got '+n);
  if(beadsLin.length!==n)throw new RangeError('calibrate: '+n+' cells vs '+beadsLin.length+' swatch colors — 照片与标定图不匹配（色板可能已更换，请重新生成标定图）');
  const o=opts||{};
  // input validation FIRST: an Int32Array-of-arrays (a classic .map trap) or
  // any non-finite entry would otherwise surface as a NaN slope three
  // computations later, far from the actual bug
  for(let i=0;i<n;i++)
    if(!Array.isArray(cells[i])||cells[i].length!==3||!cells[i].every(v=>Number.isFinite(v))||
       !Array.isArray(beadsLin[i])||beadsLin[i].length!==3||!beadsLin[i].every(v=>Number.isFinite(v)))
      throw new RangeError('calibrate: cell '+i+' (or its catalog color) is not a finite [r,g,b] linear triple — got '+JSON.stringify(cells[i]));
  const refLin=o.refLin;
  if(!(Array.isArray(refLin)&&refLin.length===3&&refLin.every(v=>v>0&&v<=1)))
    throw new RangeError('calibrate: absolute anchor required — refLin must be the reference\'s linear reflectance ([r,g,b], 0<v≤1). A swatch photo alone cannot identify exposure: (λ·W, kc, add) yields identical pixels for any λ>0 (1-dim scale kernel); the reference breaks it.');
  // per-channel OLS (centered): obs_c = A_c·bead_c + B_c
  const A=[0,0,0],B=[0,0,0];
  for(let c=0;c<3;c++){
    let mx=0,my=0;
    for(let i=0;i<n;i++){mx+=beadsLin[i][c];my+=cells[i][c];}
    mx/=n;my/=n;
    let sxx=0,sxy=0;
    for(let i=0;i<n;i++){const dx=beadsLin[i][c]-mx,dy=cells[i][c]-my;sxx+=dx*dx;sxy+=dx*dy;}
    if(!(sxx>1e-9))
      throw new RangeError('calibrate: swatch colors have (near-)zero spread in channel '+['R','G','B'][c]+' — 标定图颜色太单一，无法回归');
    A[c]=sxy/sxx;B[c]=my-A[c]*mx;
    if(!(A[c]>0))
      throw new RangeError('calibrate: non-physical slope '+A[c].toFixed(3)+' in channel '+['R','G','B'][c]+' — 照片与标定图不对应或光照异常');
  }
  // white balance from the slopes (kc cancels): wb_c = W_c/W_ref
  let ref=0;for(let c=1;c<3;c++)if(A[c]>A[ref])ref=c;
  const wb=A.map(a=>a/A[ref]);
  // anchor: E = W_ref from the WB-neutralized paper vs its nominal reflectance
  // (paper is measured in RAW photo space; dividing by wb removes W_c and
  //  what remains is (A_ref/kc)·refLin — so E ≡ A_ref/kc follows)
  const paperLin=o.paperLin;
  let E=0;
  for(let c=0;c<3;c++)E+=paperLin[c]/wb[c]/refLin[c];
  E/=3;
  if(!(E>0))throw new RangeError('calibrate: non-physical exposure anchor '+E);
  const kc=A[ref]/E;
  const add=[0,1,2].map(c=>B[c]/A[c]*A[ref]/E);
  // honesty diagnostics: residuals in REFLECTANCE space (obs/wb/E vs model),
  // against both the fitted affine model and the flat-square null (kc=1,add=0)
  const lab1=[0,0,0],lab2=[0,0,0];
  let resid=0,nullR=0,ssres=0,sstot=0;
  for(let i=0;i<n;i++){
    const o3=[0,1,2].map(c=>cells[i][c]/wb[c]/E);
    for(let c=0;c<3;c++){
      const d=o3[c]-(kc*beadsLin[i][c]+add[c]);
      ssres+=d*d;
      const dn=o3[c]-beadsLin[i][c];
      sstot+=dn*dn;
    }
    CM.linearToLabInto(lab1,o3[0],o3[1],o3[2]);
    CM.linearToLabInto(lab2,kc*beadsLin[i][0]+add[0],kc*beadsLin[i][1]+add[1],kc*beadsLin[i][2]+add[2]);
    resid+=CM.deltaE2000(lab1[0],lab1[1],lab1[2],lab2[0],lab2[1],lab2[2]);
    CM.linearToLabInto(lab2,beadsLin[i][0],beadsLin[i][1],beadsLin[i][2]);
    nullR+=CM.deltaE2000(lab1[0],lab1[1],lab1[2],lab2[0],lab2[1],lab2[2]);
  }
  // physical sanity: garbage photos must fail LOUDLY, not silently mis-compensate.
  // The additive bound tolerates estimator noise at the boundary −0.01: a
  // FLAT-truth piece (true add = 0) legitimately fits to ±quantization noise
  // around zero, and −4e-4 is that, not a garbage photo (the γ search of
  // fitProfile probes exactly this boundary with powered cells).
  if(!(kc>0.2&&kc<=1.05))throw new RangeError('calibrate: fitted kc '+kc.toFixed(3)+' outside physical (0.2,1.05] — 请检查：白纸反光率设置是否正确、是否俯拍整图、光照是否均匀');
  for(let c=0;c<3;c++)
    if(!(add[c]>=-0.01&&add[c]<=0.75))
      throw new RangeError('calibrate: fitted additive '+['R','G','B'][c]+' '+add[c].toFixed(3)+' outside physical [-0.01,0.75] — 请检查白纸边与拍摄条件');
  const addHex='#'+add.map(v=>Math.round(CM.linearToSrgb255(v)).toString(16).padStart(2,'0')).join('');
  return {kc,add,addHex,wb,E,n,
          residDE:resid/n,nullDE:nullR/n,
          r2:sstot>0?Math.max(0,1-ssres/sstot):0};
}

// rotate a row-major rows×cols cell array by 90°·k (clockwise)
function rotateCells(cells,rows,cols,k){
  if(!k)return cells;
  let cur=cells;
  for(let t=0;t<k;t++){
    const next=new Array(cur.length);
    for(let r=0;r<rows;r++)for(let c=0;c<cols;c++)
      next[c*rows+(rows-1-r)]=cur[r*cols+c];
    cur=next;
  }
  return cur;
}

// ---- the measured profile (round 30): tone γ + affine + per-color table ------
// A single power γ in the linear domain COMMUTES through the whole round-29
// anchor chain: for candidate γ the powered cells/paper feed the very same
// fitAffine, and candidates are scored in RAW decoded space (predictions
// re-powered forward through W=E·wb), which is comparable across γ. γ=1 is
// evaluated FIRST so the loud round-29 errors (identifiability theorem, count
// mismatch, input garbage) surface verbatim instead of drowning as rejected
// candidates. Deterministic two-level grid search (0.70–1.40 step 0.05, then
// ±0.06 step 0.005). With opts.labels (patch→palette index) and opts.pal (the
// palette LIN), a per-color table is measured when EVERY palette color has a
// patch (header proposition) — duplicates averaged, values quantized to 1e-4
// (the stored table IS the transform, so downstream digests are stable).
function fitProfile(cells,beadsLin,opts){
  const o=opts||{};
  const n=cells.length;
  const pow=(arr,e)=>arr.map(t=>[Math.pow(t[0],e),Math.pow(t[1],e),Math.pow(t[2],e)]);
  const lab1=[0,0,0],lab2=[0,0,0];
  let err0=null;
  const evalGamma=(g)=>{
    try{
      const f=fitAffine(pow(cells,1/g),beadsLin,{refLin:o.refLin,paperLin:pow([o.paperLin],1/g)[0]});
      const W=[f.E*f.wb[0],f.E*f.wb[1],f.E*f.wb[2]];
      let s=0;
      for(let i=0;i<n;i++){
        CM.linearToLabInto(lab1,cells[i][0],cells[i][1],cells[i][2]);
        CM.linearToLabInto(lab2,
          Math.pow(Math.max(0,W[0]*(f.kc*beadsLin[i][0]+f.add[0])),g),
          Math.pow(Math.max(0,W[1]*(f.kc*beadsLin[i][1]+f.add[1])),g),
          Math.pow(Math.max(0,W[2]*(f.kc*beadsLin[i][2]+f.add[2])),g));
        s+=CM.deltaE2000(lab1[0],lab1[1],lab1[2],lab2[0],lab2[1],lab2[2]);
      }
      return {g,f,score:s/n};
    }catch(e){if(g===1&&err0===null)err0=e;return null;}
  };
  const one=evalGamma(1);
  if(err0)throw err0;
  if(!one)throw new RangeError('calibrate: γ=1 fit rejected — photo unusable');
  let best=one;
  for(let k=14;k<=28;k++){const c=evalGamma(k/20);if(c&&c.score<best.score-1e-15)best=c;}
  const g0=best.g;
  for(let k=-12;k<=12;k++){
    const g=Math.round((g0+k*0.005)*1000)/1000;
    if(g<0.68||g>1.45)continue;
    const c=evalGamma(g);if(c&&c.score<best.score-1e-15)best=c;
  }
  const f=best.f,g=best.g;
  let per=null,perN=0,perMeanDE=0,perMaxDE=0;
  const labels=o.labels,pal=o.pal;
  if(pal&&labels&&labels.length===n){
    const palN=pal.length;
    const seen=new Uint8Array(palN);let cnt=0;
    for(let i=0;i<n;i++){const l=labels[i];if(l>=0&&l<palN&&!seen[l]){seen[l]=1;cnt++;}}
    if(cnt>=palN){ // every palette color has a patch → the table is identifiable
      // the table anchors its white balance on the PAPER, not on the fit's
      // slopes: per-pigment deviations correlate with the per-channel slopes
      // and would leak a channel-wise bias into ē (the affine NULL keeps the
      // slope-ratio WB — it is the model being tested, bias included)
      const Wp=[0,1,2].map(c=>Math.pow(o.paperLin[c],1/g)/o.refLin[c]);
      const acc=new Float64Array(palN*4); // r,g,b,count per palette color
      const ys=pow(cells,1/g);
      for(let i=0;i<n;i++){
        const l=labels[i];
        acc[l*4]+=ys[i][0]/Wp[0];acc[l*4+1]+=ys[i][1]/Wp[1];acc[l*4+2]+=ys[i][2]/Wp[2];acc[l*4+3]++;
      }
      per=new Array(palN*3);
      let s=0,mx=0;
      for(let j=0;j<palN;j++){
        for(let c=0;c<3;c++)
          per[j*3+c]=Math.round(Math.min(2,Math.max(0,acc[j*4+c]/acc[j*4+3]))*1e4)/1e4;
        // per-color deviation from the affine null: pigment physics the
        // family cannot express, now MEASURED per color instead of residDE
        CM.linearToLabInto(lab1,per[j*3],per[j*3+1],per[j*3+2]);
        CM.linearToLabInto(lab2,f.kc*pal[j][0]+f.add[0],f.kc*pal[j][1]+f.add[1],f.kc*pal[j][2]+f.add[2]);
        const d=CM.deltaE2000(lab1[0],lab1[1],lab1[2],lab2[0],lab2[1],lab2[2]);
        s+=d;if(d>mx)mx=d;
      }
      perN=palN;perMeanDE=s/palN;perMaxDE=mx;
    }
  }
  return {...f,gamma:g,per,perN,perMeanDE,perMaxDE,rawDE:best.score};
}

// ---- one-shot: photo → fitted physical params --------------------------------
// swatch: the {labels,size} from swatchLabels AS GENERATED (persisted by the
// caller between 生成 and 上传 — palette switches invalidate it loudly);
// palLIN: the palette's LIN array (labels index into it). Tries all four
// photo orientations, keeps the best profile (deterministic tie-break:
// lowest rotation). A full-coverage swatch additionally yields the per-color
// table (fitProfile). opts.field===false disables the flat-field correction.
function calibratePhoto(rgba,w,h,swatch,palLIN,opts){
  if(!swatch||!Number.isInteger(swatch.size)||!(swatch.labels instanceof Int32Array))
    throw new RangeError('calibrate: swatch descriptor missing — 请先重新生成标定图');
  if(swatch.size<3||swatch.size>24)
    throw new RangeError('calibrate: swatch size '+swatch.size+' outside [3,24]');
  const o=opts||{};
  const a=analyzePhoto(rgba,w,h,swatch.size,swatch.size,{field:o.field!==false});
  const beadsLin=[...swatch.labels].map(i=>palLIN[i]);
  let best=null,err=null;
  for(let rot=0;rot<4;rot++){
    try{
      const cells=rotateCells(a.cells,swatch.size,swatch.size,rot);
      const f=fitProfile(cells,beadsLin,{refLin:o.refLin,paperLin:a.paper,labels:swatch.labels,pal:palLIN});
      if(!best||f.rawDE<best.rawDE-1e-12)best={...f,rot};
    }catch(e){if(!err)err=e;}
  }
  if(!best)throw err||new RangeError('calibrate: all orientations failed');
  return {...best,paper:a.paper,bbox:a.bbox,field:a.field};
}

export {swatchLabels,analyzePhoto,fitAffine,fitProfile,calibratePhoto,rotateCells};
