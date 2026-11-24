/* Beadify · physical forward model (PHYS) — the bead-artwork "dot gain"
   ---------------------------------------------------------------------------
   WHY THIS EXISTS (the world-level departure):
   Every previous metric and sampler — nearest, FS, PEL/DPP/JPS, PDS, APEX,
   crown, adaptive — models a placed bead as a FLAT SQUARE of pure catalog
   color. The physical artwork is nothing of the sort:

     · a bead is a DISK: it covers (π/4)·(d/p)² ≈ 50-75% of its cell — the
       rest shows the pegboard or the fused seam;
     · a bead has a HOLE: (π/4)·(h/p)² ≈ 8-17% of the cell shows the shadowed
       bead interior, far darker than the bead surface;
     · at viewing distance the eye LINEAR-LIGHT-averages all of it.

   The far-view effective color of placing bead i is therefore systematically
   DARKER and LESS SATURATED than the catalog color — a medium bias, exactly
   the "dot gain"/"tone gain" of print science (Murray–Davies 1936; Yule–
   Nielsen 1951; hull.js already cites Yule–Nielsen for BETWEEN-bead optical
   mixing). No bead/mosaic generator or paper applies it to the bead GEOMETRY
   ITSELF: they match against catalog colors, and the finished artwork comes
   out measurably duller than the photo it was meant to reproduce.

   THE FIX — a palette transform, and everything else follows for free:
     effective(i) = kc·beadLin(i) + kp·plateLin
     kc = fDisk − fHole·(1−holeK),  kp = 1 − fDisk
   (kc + kp < 1 when holeK < 1: a dark hole absorbs light — total cell
   reflectance drops, which is exactly the darkening being compensated.)
   This is a per-entry, INDEX-ALIGNED palette map, so the ENTIRE existing
   machinery — two-stage matchers, linear-light dither, gamut envelope, all
   B/C/F/A/G-tier solvers, the crown, the champion pool, region adaptivity —
   runs unchanged in "artwork space" when fed the effective palette, while
   the emitted label grid still addresses REAL catalog beads. Every dominance
   invariant of rounds 25-27 carries over verbatim (the machinery is
   covariant under an index-aligned palette transform).

   Matching in artwork space is dot-gain PRE-COMPENSATION: beads are chosen
   so the FINISHED PIECE approximates the photo, not so the idealized flat
   grid does. The crown scored against the effective palette is the WYSIWYG
   gold standard — it judges the piece you will actually hold.

   HONEST BOUNDARIES (must travel with this feature):
   · the geometry constants are NOMINAL measurements of perler-family beads
     (5 mm pitch, ~4.6 mm Ø, ~2.2 mm hole; mini 2.6/2.4/1.2), adjustable via
     pipeline options — the DIRECTION of the correction (compensate darkening
     and desaturation) is robust to parameter variation, the exact magnitude
     is not. CALIBRATED mode (params.measured, from calibrate.js) replaces
     the nominal pair with PHOTO-MEASURED (kc, add) — the magnitude becomes
     a property of the user's own beads/finish/lighting protocol, and the
     flat-square "model" degenerates from an unreachable idealization into
     a TESTABLE hypothesis inside the fit family (kc=1, add=0). PROFILE mode
     (round 30, measured.per — a full-palette chart photo) goes further: the
     effective color of EVERY palette entry is measured directly, so no
     parametric family is left to be conditional on (the affine pair stays
     as the reported null model);
   · ironed and un-ironed artworks differ (fusion flattens beads, shrinks the
     hole, closes the gaps); presets approximate each, defaults target the
     common ironed keepsake — calibration measures whichever finish was
     actually photographed, so both remain first-class. The per-color table
     is valid only for THE chart that was photographed (same beads, same
     finish — the palette token guards the palette side);
   · no human validation study yet — the claim is conditional on the stated
     forward model, which is strictly closer to physics than "flat square of
     pure color" (that model is the coverage=1, hole=0 degenerate case); the
     calibrated variant reports its own residual (calibrate.js residDE) so
     the conditioning is QUANTIFIED, not assumed — and the profile variant
     measures the forward model at every color, per-color deviations from
     the affine null included;
   · the eye-side weights stay the documented low-frequency-dominant
     approximation (solver.js header); this module fixes the MEDIUM side.
   ES module: page + worker + node tests. Depends only on colormath. */
import * as CM from './colormath.js';

// ---- presets (ratios to the cell pitch; see header for provenance) ----
// bead: bead outer Ø / pitch · hole: hole Ø / pitch · holeK: linear-light
// factor of the hole interior vs the bead surface (shadowed same-plastic
// tunnel) · plate: exposed background (pegboard / fused seam color).
const PRESETS={
  // 熨烫成品（默认）：珠体受热融合铺满格间、孔洞缩小但仍可见
  ironed:{bead:0.98,hole:0.34,holeK:0.42,plate:'#8a8078'},
  // 未熨烫、拼板上展示：完整圆珠几何 + 拼板底色从缝隙透出
  board:{bead:0.92,hole:0.44,holeK:0.38,plate:'#a39a8f'},
  // 迷你 2.6mm：更小的孔径比（Ø1.2/2.6），缝隙占比更高
  mini:{bead:0.90,hole:0.40,holeK:0.40,plate:'#a39a8f'},
};
const DEFAULT_PRESET='ironed';

// validate + normalize physical params. Accepts true/'ironed'/{preset,...}
// (explicit fields override preset values). `measured:{kc, add, per?}` switches
// to CALIBRATED mode (calibrate.js): the affine forward model with MEASURED
// coefficients — effective = kc·beadLin + addLin, kp≡1 and plate≡add (the
// additive term expressed as a color); with `per` (PROFILE mode, round 30)
// the per-color table replaces the affine transform outright. The geometry
// fields stay nominal in the params for provenance but the transform ignores
// them. Loud on anything nonsensical — a typo'd ratio would silently corrupt
// every match downstream.
function params(o){
  const q=typeof o==='string'?{preset:o}:(o||{});
  const name=q.preset==null?DEFAULT_PRESET:String(q.preset);
  const base=PRESETS[name];
  if(!base)throw new RangeError('physical: unknown preset '+name+' (have: '+Object.keys(PRESETS).join(', ')+')');
  const num=(v,d)=>v==null?d:+v;
  const p={
    preset:name,
    bead:num(q.bead,base.bead),
    hole:num(q.hole,base.hole),
    holeK:num(q.holeK,base.holeK),
    plate:q.plate==null?base.plate:String(q.plate),
  };
  if(!(p.bead>0&&p.bead<=1.05))throw new RangeError('physical: bead ratio must be in (0,1.05], got '+p.bead);
  if(!(p.hole>=0&&p.hole<=p.bead))throw new RangeError('physical: hole ratio must be in [0,bead], got '+p.hole+' (bead '+p.bead+')');
  if(!(p.holeK>=0&&p.holeK<=1))throw new RangeError('physical: holeK must be in [0,1], got '+p.holeK);
  if(q.measured!=null){
    const m=q.measured;
    if(typeof m!=='object')throw new RangeError('physical: measured must be {kc, add, per?}, got '+String(m));
    const kc=+m.kc;
    if(!(kc>0&&kc<=1.05))throw new RangeError('physical: measured kc must be in (0,1.05], got '+String(m.kc));
    const add=m.add==null?null:String(m.add);
    const addRgb=add&&CM.hexToRgb(add);
    if(!addRgb)throw new RangeError('physical: measured add must be a strict #rgb/#rrggbb hex, got '+String(m.add));
    p.measured={kc,add};
    // PROFILE mode (round 30): a per-color measured table (flat [r,g,b]×n,
    // linear light, quantized 1e-4 at fit time) SUPERSEDES the affine pair —
    // effective(i) = per[i] verbatim, kc/add stay as the reported null model.
    // The affine pair remains REQUIRED (digest null, diagnostics, fallback).
    if(m.per!=null){
      if(!Array.isArray(m.per)||m.per.length<9||m.per.length%3!==0||
         !m.per.every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=2))
        throw new RangeError('physical: measured per must be a flat [r,g,b]×n linear array (finite, 0≤v≤2, n≥3), got '+String(m.per));
      p.measured.per=m.per.slice();
    }
    p.plate=add;      // the additive term IS the plate slot in measured mode
    p.plateRgb=addRgb;
  }
  const plate=CM.hexToRgb(p.plate);
  if(!plate)throw new RangeError('physical: plate must be a strict #rgb/#rrggbb hex, got '+p.plate);
  p.plateRgb=plate;
  return p;
}

// area fractions of one cell (all validated inputs, so plain math). In
// measured mode the affine coefficients replace the geometry outright —
// fractions are not meaningful (null) and kp≡1 so effectiveCtx computes
// kc·beadLin + addLin verbatim.
function fractions(p){
  if(p.measured)return {fDisk:null,fHole:null,fPlate:null,kc:p.measured.kc,kp:1};
  const fDisk=Math.PI/4*p.bead*p.bead;      // bead disk coverage of the cell
  const fHole=Math.PI/4*p.hole*p.hole;      // hole aperture (inside the disk)
  const fPlate=1-fDisk;                     // exposed background
  const kc=fDisk-fHole*(1-p.holeK);         // lit bead-surface coefficient
  return {fDisk,fHole,fPlate,kc,kp:fPlate};
}

// stable param digest (cache keys / LUT keys / reports). Measured mode digests
// ONLY the transform-relevant data — two calibrations that differ solely in
// nominal geometry fields MUST share cache entries (the transform is the
// same); in PROFILE mode the per table IS the transform, so the affine null
// pair is deliberately excluded (equal tables share caches even when their
// reported null pairs differ).
function digest(p){
  if(p.measured){
    if(p.measured.per)return 'measured-per:'+p.measured.per.join(',');
    return 'measured:'+p.measured.kc+','+p.measured.add;
  }
  return p.preset+':'+p.bead+','+p.hole+','+p.holeK+','+p.plate;
}

// effective (artwork-space) sRGB bytes of one catalog color — the analytic
// far-field forward model evaluated per entry. Exposed for tests/UI. In
// PROFILE mode the transform is a per-palette-INDEX table, so a single hex
// has no effective color: loud, not approximated (use effectiveCtx).
function effectiveOf(hex,p){
  const rgb=CM.hexToRgb(hex);
  if(!rgb)throw new RangeError('physical: invalid hex '+String(hex));
  if(p.measured&&p.measured.per)
    throw new RangeError('physical: per-color measured mode is index-aligned — use effectiveCtx (a bare hex carries no palette index)');
  const {kc,kp}=fractions(p);
  const pl=[CM.srgbToLinear(p.plateRgb[0]),CM.srgbToLinear(p.plateRgb[1]),CM.srgbToLinear(p.plateRgb[2])];
  return [CM.linearToSrgb255(kc*CM.srgbToLinear(rgb[0])+kp*pl[0]),
          CM.linearToSrgb255(kc*CM.srgbToLinear(rgb[1])+kp*pl[1]),
          CM.linearToSrgb255(kc*CM.srgbToLinear(rgb[2])+kp*pl[2])];
}

// THE palette transform: index-aligned artwork-space palette ctx. LIN keeps
// the EXACT Float64 composite (the pyramid/dither fast paths read LIN, so no
// byte quantization enters any metric); LAB is Lab of the exact composite
// (linearToLabInto, the advisor's own route); RGB is the byte form for the
// basic tier's RGB-distance contract. Input palette is never mutated. In
// PROFILE mode LIN[i] is the measured per triple VERBATIM — no model touches
// it, which is the entire point of round 30.
function effectiveCtx(pal,p){
  const n=pal.LAB instanceof Float64Array?pal.LAB.length/3:pal.LAB.length;
  if(!n)throw new RangeError('physical: empty palette');
  const per=p.measured&&p.measured.per;
  if(per&&per.length!==n*3)
    throw new RangeError('physical: measured per table has '+(per.length/3)+' colors, palette has '+n+' — 标定与当前色板不匹配（可能已换色板/档位），请重新标定');
  const {kc,kp}=fractions(p);
  const pl=[CM.srgbToLinear(p.plateRgb[0]),CM.srgbToLinear(p.plateRgb[1]),CM.srgbToLinear(p.plateRgb[2])];
  const LAB=new Float64Array(n*3),RGB=new Array(n),LIN=new Array(n),C=new Float64Array(n);
  const lab=[0,0,0];
  for(let i=0;i<n;i++){
    const src=pal.RGB[i];
    let lr,lg,lb;
    if(per){lr=per[i*3];lg=per[i*3+1];lb=per[i*3+2];}
    else{
      lr=kc*CM.srgbToLinear(src[0])+kp*pl[0];
      lg=kc*CM.srgbToLinear(src[1])+kp*pl[1];
      lb=kc*CM.srgbToLinear(src[2])+kp*pl[2];
    }
    LIN[i]=[lr,lg,lb];
    CM.linearToLabInto(lab,lr,lg,lb);
    LAB[i*3]=lab[0];LAB[i*3+1]=lab[1];LAB[i*3+2]=lab[2];
    C[i]=Math.sqrt(lab[1]*lab[1]+lab[2]*lab[2]);
    RGB[i]=[CM.linearToSrgb255(lr),CM.linearToSrgb255(lg),CM.linearToSrgb255(lb)];
  }
  return {LAB,RGB,LIN,C};
}

// palette-level MEDIUM BIAS: how far the artwork-space palette sits from the
// catalog colors the finished piece will actually show — mean ΔE2000 over
// (catalog entry, its effective color) plus the SIGNED mean ΔL/ΔC (negative
// ΔL = the systematic darkening, negative ΔC = the desaturation). This is
// the quantified dot-gain of one palette under one preset: the number every
// flat-square tool silently pretends is zero. Pure function of (pal, p) —
// callers memoize by palette token + digest. Empty palette rejects loudly
// (same contract as effectiveCtx).
function biasOf(pal,p){
  const n=pal.LAB instanceof Float64Array?pal.LAB.length/3:pal.LAB.length;
  if(!n)throw new RangeError('physical: empty palette');
  const e=effectiveCtx(pal,p);
  let sum=0,dl=0,dc=0;
  for(let i=0;i<n;i++){
    sum+=CM.deltaE2000(pal.LAB[i*3],pal.LAB[i*3+1],pal.LAB[i*3+2],e.LAB[i*3],e.LAB[i*3+1],e.LAB[i*3+2]);
    dl+=e.LAB[i*3]-pal.LAB[i*3];
    dc+=Math.sqrt(e.LAB[i*3+1]*e.LAB[i*3+1]+e.LAB[i*3+2]*e.LAB[i*3+2])
       -Math.sqrt(pal.LAB[i*3+1]*pal.LAB[i*3+1]+pal.LAB[i*3+2]*pal.LAB[i*3+2]);
  }
  return {n,de:sum/n,dl:dl/n,dc:dc/n};
}

export {PRESETS,params,fractions,digest,effectiveOf,effectiveCtx,biasOf,DEFAULT_PRESET};
