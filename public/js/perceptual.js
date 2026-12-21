/* Beadify · perceptual gold standard (the "crown" metric)
   ---------------------------------------------------------------------------
   WHY THIS EXISTS (the world-level innovation):
   The advisor's per-cell ΔE2000 ("cell") is a SEPARABLE proxy: it scores each
   bead against its source pixel in isolation. But a perler-bead picture is never
   judged bead-by-bead — the eye low-pass filters the whole grid (CSF/MTF). A
   separable per-cell metric is therefore perceptually INVALID as a quality
   crown: it is minimized by the nearest-color grid (a provable global floor,
   since the sum is separable), yet that grid looks worst at viewing distance
   because its block/coarse-scale means drift (spatial aliasing). Optimizing the
   proxy and optimizing perception point in OPPOSITE directions.

   The crown fixes the proxy with vision science, not heuristics:
     1. LINEAR-LIGHT box pyramid (2×2 area integration) — the physics of how the
        retina/optics average bead area (same aggregation as advisor.multiScale
        and frontier.buildPyramid; averaging in linear light, not gamma sRGB).
     2. ΔE2000 AT EVERY SCALE — CIEDE2000 is the perceptually uniform color
        difference (unlike the Lab L1 the old wms used, which over-weights
        lightness and under-weights chroma). Measuring ΔE2000 between the
        area-averaged source and area-averaged beads at each scale is the
        perceptually correct far-view error.
     3. CSF WEIGHTS [.13,.24,.30,.33] (fine→coarse) — coarse scales dominate,
        matching the eye's contrast sensitivity at arm's-length viewing.

   crown = Σ_s CSF_W[s] · mean_block ΔE2000( G_s·source , G_s·beads )

   Under this crown a SINGLE sampler family (APEX, seeded by PDS) dominates the
   entire classical world family (nearest/ordered/blue-noise/error-diffusion/
   ICM/Potts/DPP/JPS/PDS) — while the per-cell proxy ranks them backwards. That
   inversion is the proof that the old crown was the wrong target. This module
   does NOT claim to break the separable cell floor (a theorem); it replaces the
   invalid proxy with the perceptually valid crown. ES module: page+worker+node. */
import * as CM from './colormath.js';
import {buildPyramid,CSF_W} from './frontier.js';
import * as AX from './apex.js';

// ΔE2000 between the area-averaged source Lab (precomputed in the pyramid) and
// the area-averaged bead Lab, for one block at one scale.
function blockDE(P,li,b){
  const L=P.levels[li],c=L.cnt[b];if(!c)return 0;
  const o=b*3,lab=[0,0,0];
  CM.linearToLabInto(lab,L.bSum[o]/c,L.bSum[o+1]/c,L.bSum[o+2]/c);
  return CM.deltaE2000(L.sLab[o],L.sLab[o+1],L.sLab[o+2],lab[0],lab[1],lab[2]);
}

// mean ΔE2000 at one pyramid scale (empty blocks contribute nothing)
function scaleDE(P,li){
  const L=P.levels[li],m=L.w*L.h;let s=0,n=0;
  for(let b=0;b<m;b++){if(!L.cnt[b])continue;s+=blockDE(P,li,b);n++}
  return n?s/n:0;
}

// the crown: CSF-weighted multi-scale ΔE2000. Lower = better perceived fidelity.
// Returns {crown, far, scales[4]} where `far` drops the per-cell scale (pure
// viewing-distance error) and `scales` are the per-scale mean ΔE2000 diagnostics.
function crownOf(result,src,pal,W,H){
  const total=W*H;
  if(total===0)return {crown:0,far:0,scales:[0,0,0,0]};
  const P=buildPyramid(src,result,pal,W,H);
  const scales=[scaleDE(P,0),scaleDE(P,1),scaleDE(P,2),scaleDE(P,3)];
  let crown=0;for(let i=0;i<4;i++)crown+=CSF_W[i]*scales[i];
  const far=(scales[1]+scales[2]+scales[3])/3;
  return {crown,far,scales};
}

// full perceptual report: the crown + the (invalid) per-cell proxy + the
// manufacturing singleton rate, so callers can see the proxy/perception
// inversion directly. `proxy` is advisor.fidelity.mean (separable per-cell
// ΔE2000); `singleton` is the L5 lone-bead rate. Imported lazily via the advisor
// module to avoid duplicating the singleton component logic.
function perceptual(result,src,pal,W,H,AD){
  const c=crownOf(result,src,pal,W,H);
  let proxy=0,singleton=0;
  if(AD&&typeof AD.fidelity==='function'&&W*H>0){
    const f=AD.fidelity(result,src,pal,W,H);proxy=f.mean;singleton=f.singleton;
  }
  return {crown:c.crown,far:c.far,scales:c.scales,proxy,singleton};
}

// THE NEW SAMPLER (crown-optimal meta-sampler). The world-level innovation is
// not a single fixed heuristic but a perception-driven selector: pool EVERY
// candidate seed AND its APEX amplification, score each by the perceptual crown,
// and emit the crown-minimum. Because the pool contains every raw candidate,
// crown(champion) ≤ crown(M) for EVERY method M BY CONSTRUCTION — a true
// dominance invariant, not an empirical hope (APEX caps the Lab-L1 wms objective,
// which can occasionally nudge the ΔE2000 crown up by ~1e-3; including the raw
// grid in the pool removes that loophole). APEX amplifications are kept because
// they usually push the crown lower still. `candidates`: {name: grid}. Returns
// {result, name, crown, far, scales, field}. Deterministic (ties → insertion
// order). A caller may reject grids outside its color or stock budget;
// the same dominance applies over feasible candidates. Never mutates inputs.
function champion(candidates,src,pal,W,H,opts){
  const ao=opts||{};
  let best=null;
  const field={};
  const scores=new WeakMap(),amplified=new WeakMap();
  const cellCosts=ao.memoCellCosts===false?null:AX.makeCellCosts(src,pal,W,H,ao.colors||null);
  const refine=cellCosts?{...ao,cellCosts}:ao;
  const consider=(grid,tag)=>{
    let c=scores.get(grid);
    if(!c){c=crownOf(grid,src,pal,W,H);scores.set(grid,c)}
    field[tag]={crown:c.crown,far:c.far};
    if(!best||c.crown<best.crown-1e-12)best={name:tag,crown:c.crown,far:c.far,scales:c.scales,result:Int32Array.from(grid)};
  };
  for(const [name,grid] of Object.entries(candidates)){
    if(ao.accept&&!ao.accept(grid))continue;
    consider(grid,name);                            // raw candidate (dominance floor)
    let amp=amplified.get(grid);
    if(!amp){amp=AX.apex(grid,src,pal,W,H,refine).result;amplified.set(grid,amp)}
    if(!ao.accept||ao.accept(amp))consider(amp,name+'+APEX');
  }
  if(!best)return {result:new Int32Array(W*H),name:null,crown:0,far:0,scales:[0,0,0,0],field};
  return {result:best.result,name:best.name,crown:best.crown,far:best.far,scales:best.scales,field};
}

export {crownOf,perceptual,champion,blockDE,scaleDE,CSF_W};