'use strict';
/* physical.test.js — the PHYS forward model (round 28).
   Pins: exact geometry fractions, the index-aligned effective-palette
   transform (bit-exact LIN composites, byte RGB, Lab), loud validation,
   pipeline opt-in bit-identity when OFF, artwork-space behavior when ON
   (WYSIWYG fidelity gain, champion dominance carry-over under the effective
   palette, LUT cache space separation), stock/subset/edge behavior, and
   input immutability. Benchmarks (model-vs-model magnitudes) live in
   tools/bench-physical.js; assertions here stay to provable invariants. */
const assert = require('node:assert');
const CM = require('../public/js/colormath.js');
const BP = require('../public/js/pipeline.js');
const PC = require('../public/js/perceptual.js');
const PH = require('../public/js/physical.js');

const hexes=['#000000','#ffffff','#545a61','#c7cbd0','#d6322f','#8e1f28','#f0665a','#f08a2c',
             '#d9a21b','#f6d743','#3a7d44','#2f5fd6','#7a4b32','#e3b48c','#eeafa9','#5b2d8e'];
const pal=CM.buildPaletteCtx(hexes.map(hex=>({hex})));
const palN=hexes.length;

function texturedSrc(W,H){
  const src=new Uint8ClampedArray(W*H*4);let s=12345;
  const rnd=()=>{s=(s*1103515245+12345)&0x7fffffff;return s/0x7fffffff};
  const cl=v=>Math.max(0,Math.min(255,Math.round(v)));
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const i=(y*W+x)*4;
    src[i]=cl(120+90*Math.sin(x/5)*Math.cos(y/7)+(rnd()-.5)*16);
    src[i+1]=cl(90+70*Math.cos(x/8+1)+(rnd()-.5)*16);
    src[i+2]=cl(140+80*Math.sin((x+y)/6)+(rnd()-.5)*16);src[i+3]=255;
  }
  return src;
}
// saturated content exercises the desaturation compensation hardest
function saturatedSrc(W,H){
  const src=new Uint8ClampedArray(W*H*4);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const i=(y*W+x)*4;
    src[i]=Math.round(200+50*Math.sin(x/4));src[i+1]=Math.round(40+20*Math.cos(y/5));
    src[i+2]=Math.round(210+40*Math.sin((x+y)/5));src[i+3]=255;
  }
  return src;
}
const snap=o=>JSON.stringify(Array.from(o));
const snapPal=p=>snap(p.LAB)+JSON.stringify(p.RGB)+JSON.stringify(p.LIN)+snap(p.C);

// ---- 1 · params / fractions: exact geometry, loud validation ----
{
  const ironed=PH.params({});
  assert.strictEqual(ironed.preset,'ironed','default preset is ironed');
  assert.strictEqual(PH.params(true).preset,'ironed','boolean form -> default preset');
  assert.strictEqual(PH.params('board').preset,'board','string form selects a preset');
  assert.strictEqual(PH.params({preset:'board',hole:0.5}).hole,0.5,'explicit field overrides preset');
  const fr=PH.fractions(ironed);
  const fd=Math.PI/4*ironed.bead*ironed.bead,fh=Math.PI/4*ironed.hole*ironed.hole;
  assert.ok(Math.abs(fr.fDisk-fd)<1e-15,'fDisk = (π/4)·bead²');
  assert.ok(Math.abs(fr.fHole-fh)<1e-15,'fHole = (π/4)·hole²');
  assert.ok(Math.abs(fr.fPlate-(1-fd))<1e-15,'fPlate = 1 − fDisk');
  assert.ok(Math.abs(fr.kc-(fd-fh*(1-ironed.holeK)))<1e-15,'kc = fDisk − fHole·(1−holeK)');
  assert.ok(fr.kc+fr.kp<1-1e-9,'a dark hole ABSORBS light: kc+kp < 1 when holeK < 1');
  // hole=0 is the pure gap model: no absorption, kc = fDisk, kc+kp = 1
  // (a circle can never fully tile the square cell — coverage=1 is the flat
  // model's unphysical idealization, unreachable by disk geometry)
  const noHole=PH.fractions(PH.params({bead:0.9,hole:0}));
  assert.ok(Math.abs(noHole.kc-noHole.fDisk)<1e-15,'hole=0: kc = fDisk (no absorption)');
  assert.ok(Math.abs(noHole.kc+noHole.kp-1)<1e-15,'hole=0: kc+kp = 1 (no light lost)');
  // loud validation — a typo'd ratio must never silently corrupt matching
  assert.throws(()=>PH.params({preset:'bogus'}),RangeError);
  assert.throws(()=>PH.params({bead:1.5}),RangeError);
  assert.throws(()=>PH.params({bead:0.9,hole:0.95}),RangeError,'hole ratio above bead ratio');
  assert.throws(()=>PH.params({holeK:1.2}),RangeError);
  assert.throws(()=>PH.params({plate:'#zzz'}),RangeError);
  assert.throws(()=>PH.params({plate:'rgb(1,2,3)'}),RangeError,'strict hex only');
  // digest: stable, distinguishes params
  assert.strictEqual(PH.digest(ironed),PH.digest(PH.params({})),'digest deterministic');
  assert.notStrictEqual(PH.digest(ironed),PH.digest(PH.params('board')),'digest separates presets');
}

// ---- 2 · effectiveCtx: index-aligned transform, exact math, immutable ----
{
  const p=PH.params({});
  const before=snapPal(pal);
  const e1=PH.effectiveCtx(pal,p),e2=PH.effectiveCtx(pal,p);
  assert.strictEqual(e1.LAB.length,pal.LAB.length,'index-aligned: same LAB length');
  assert.strictEqual(e1.RGB.length,palN&&pal.RGB.length,'index-aligned: same RGB length');
  assert.deepStrictEqual(e1,e2,'deterministic transform');
  assert.strictEqual(snapPal(pal),before,'input palette never mutated');
  // exact composite per entry: LIN bit-identical to the manual formula
  const {kc,kp}=PH.fractions(p);
  const pl=[CM.srgbToLinear(p.plateRgb[0]),CM.srgbToLinear(p.plateRgb[1]),CM.srgbToLinear(p.plateRgb[2])];
  const wi=hexes.indexOf('#ffffff'),bi=hexes.indexOf('#000000');
  assert.strictEqual(e1.LIN[wi][0],kc*1+kp*pl[0],'white LIN composite exact');
  assert.strictEqual(e1.LIN[bi][0],kc*0+kp*pl[0],'black LIN composite exact');
  // byte RGB is the quantized composite; Lab comes from the exact float
  for(const i of [wi,bi,3]){
    const [r,g,b]=e1.RGB[i];
    assert.strictEqual(r,CM.linearToSrgb255(e1.LIN[i][0]),'RGB = quantized LIN');
    assert.strictEqual(g,CM.linearToSrgb255(e1.LIN[i][1]),'RGB = quantized LIN');
    assert.strictEqual(b,CM.linearToSrgb255(e1.LIN[i][2]),'RGB = quantized LIN');
    const lab=CM.linearToLab(e1.LIN[i][0],e1.LIN[i][1],e1.LIN[i][2]);
    assert.ok(Math.abs(e1.LAB[i*3]-lab[0])<1e-12&&Math.abs(e1.LAB[i*3+1]-lab[1])<1e-12,'LAB from exact composite');
  }
  // physical direction: white darkens, black LIGHTENS (the plate shows
  // through the gaps) — the two-sided signature of the medium bias
  const wLab=CM.rgbToLab(255,255,255),bLab=CM.rgbToLab(0,0,0);
  assert.ok(e1.LAB[wi*3]<wLab[0]-1,'white bead reads darker than catalog white');
  assert.ok(e1.LAB[bi*3]>bLab[0]+1,'black bead reads lighter: gaps expose the plate');
  assert.ok(e1.RGB[wi][0]<255&&e1.RGB[wi][2]<255,'white desaturated/darkened in bytes');
  // effectiveOf agrees with effectiveCtx entry bytes
  assert.deepStrictEqual(PH.effectiveOf('#ffffff',p),e1.RGB[wi],'effectiveOf == ctx entry');
  // chroma shrinks (desaturation): |ab| plane norm lower for saturated red
  const ri=hexes.indexOf('#d6322f');
  const c0=Math.hypot(pal.LAB[ri*3+1],pal.LAB[ri*3+2]),c1=Math.hypot(e1.LAB[ri*3+1],e1.LAB[ri*3+2]);
  assert.ok(c1<c0,'saturated red loses chroma in artwork space');
  assert.throws(()=>PH.effectiveCtx({LAB:new Float64Array(0),RGB:[],LIN:[],C:new Float64Array(0)},p),RangeError,'empty palette rejected');
}

// ---- 3 · pipeline: default OFF is bit-identical; ON runs in artwork space ----
const W=24,H=24;
const src=texturedSrc(W,H),ssrc=saturatedSrc(W,H);
const base={src,gridW:W,gridH:H,mode:'perfect',pal};
{
  const offA=BP.process({...base});
  const offB=BP.process({...base});
  const offC=BP.process({...base,phys:false});
  const offD=BP.process({...base,phys:null});
  assert.deepStrictEqual(Array.from(offA.result),Array.from(offB.result),'flat run deterministic');
  assert.deepStrictEqual(Array.from(offA.result),Array.from(offC.result),'phys:false bit-identical to omitted');
  assert.deepStrictEqual(Array.from(offA.result),Array.from(offD.result),'phys:null bit-identical to omitted');
  assert.strictEqual(offA.phys,null,'report null when off');
  const on=BP.process({...base,phys:true});
  assert.ok(on.phys&&on.phys.preset==='ironed'&&typeof on.phys.kc==='number','report carries preset + geometry');
  let diff=0;for(let i=0;i<W*H;i++)if(on.result[i]!==offA.result[i])diff++;
  assert.ok(diff>0,'phys changes the emitted grid (pre-compensation is real)');
  // determinism + immutability under phys
  const on2=BP.process({...base,phys:true});
  assert.deepStrictEqual(Array.from(on.result),Array.from(on2.result),'phys run deterministic');
  const srcCopy=new Uint8ClampedArray(src),palBefore=snapPal(pal);
  BP.process({...base,phys:{preset:'board'}});
  assert.deepStrictEqual(Array.from(src),Array.from(srcCopy),'source never mutated');
  assert.strictEqual(snapPal(pal),palBefore,'palette ctx never mutated');
}

// ---- 4 · the space theorem: separable argmin flips with the metric space ----
// With point sampling (perfect tier, dither:'none') the pipeline performs the
// EXACT per-pixel ΔE2000 nearest in the ACTIVE space. A separable objective
// is minimized cell-by-cell by its own argmin, so each run is the global
// optimum of its own space — and generally NOT of the other's: which space
// you match in is a real choice with real consequences, provably in BOTH
// directions. (For DITHERED sampling no space PROVABLY dominates the physical
// crown — artwork-space measured 10/10 on real palettes, tiny palettes can
// flip — which is what motivates the dual-space pool; see §5 and
// bench-physical.)
function meanCell(grid,s,pctx){
  let sum=0,n=0;
  for(let i=0;i<grid.length;i++){
    const v=grid[i];if(v<0)continue;n++;
    const lab=CM.rgbToLab(s[i*4],s[i*4+1],s[i*4+2]);
    sum+=CM.deltaE2000(lab[0],lab[1],lab[2],pctx.LAB[v*3],pctx.LAB[v*3+1],pctx.LAB[v*3+2]);
  }
  return n?sum/n:0;
}
{
  const e=PH.effectiveCtx(pal,PH.params({}));
  for(const [name,s] of [['textured',src],['saturated',ssrc]]){
    // gamutMap OFF: auto-detection builds a palette-dependent envelope that
    // pre-warps the matching target, so each space would be the argmin of a
    // DIFFERENT target. Off, both runs are exact per-pixel argmins of the
    // same source — the clean theorem.
    const b={src:s,gridW:W,gridH:H,mode:'perfect',pal,dither:'none',gamutMap:false};
    const flat=BP.process({...b}),phys=BP.process({...b,phys:true});
    const mEffFlat=meanCell(flat.result,s,e),mEffPhys=meanCell(phys.result,s,e);
    const mFlFlat=meanCell(flat.result,s,pal),mFlPhys=meanCell(phys.result,s,pal);
    assert.ok(mEffPhys<=mEffFlat+1e-12,`artwork-space cell ΔE: phys run is the argmin (${mEffPhys.toFixed(4)} <= ${mEffFlat.toFixed(4)}) on ${name}`);
    assert.ok(mFlFlat<=mFlPhys+1e-12,`flat-space cell ΔE: flat run is the argmin (${mFlFlat.toFixed(4)} <= ${mFlPhys.toFixed(4)}) on ${name}`);
    assert.ok(mEffPhys<mEffFlat-1e-6&&mFlFlat<mFlPhys-1e-6,`the spaces genuinely disagree on ${name} (both strict)`);
  }
}

// ---- 5 · dual-space champion pool: WYSIWYG dominance across BOTH spaces ----
// phys+crown pools the four dither families in BOTH spaces and emits the
// physical-crown minimum (with APEX amplification) → the emitted grid's
// physical crown is ≤ every family's in EITHER space by construction.
{
  const b={src:ssrc,gridW:W,gridH:H,mode:'perfect',pal};
  const on=BP.process({...b,phys:true,crown:true});
  const e=PH.effectiveCtx(pal,PH.params({}));
  const champ=PC.crownOf(on.result,ssrc,e,W,H).crown;
  assert.ok(on.crown&&on.crown.crown!==undefined,'crown report present under phys');
  for(const [space,pctx] of [['artwork',e],['flat',pal]]){
    for(const d of ['none','bayer','blue','fs']){
      const fam=BP.process({src:ssrc,gridW:W,gridH:H,mode:'perfect',pal:pctx,dither:d}).result;
      const fc=PC.crownOf(fam,ssrc,e,W,H).crown;
      assert.ok(champ<=fc+1e-9,`dual-space champion ≤ ${space}:${d} under physical crown (${champ.toFixed(4)} <= ${fc.toFixed(4)})`);
    }
  }
  // determinism of the dual-space path
  const on2=BP.process({...b,phys:true,crown:true});
  assert.deepStrictEqual(Array.from(on.result),Array.from(on2.result),'dual-space champion deterministic');
}

// ---- 6 · LUT cache space separation (medium tier) ----
// the same cache object shared across a flat and a phys run must key them
// apart — an artwork-space LUT answering a flat query would silently
// mis-match every pixel
{
  const b={src,gridW:W,gridH:H,mode:'medium',pal,lutKey:'tok|de2000'};
  const cache={key:null,lut:null};
  const flat1=BP.process({...b,lutCache:cache});
  const phys1=BP.process({...b,lutCache:cache,phys:true});
  const flat2=BP.process({...b,lutCache:cache});
  const phys2=BP.process({...b,lutCache:cache,phys:true});
  assert.deepStrictEqual(Array.from(flat1.result),Array.from(flat2.result),'flat result stable across interleaved phys runs');
  assert.deepStrictEqual(Array.from(phys1.result),Array.from(phys2.result),'phys result stable (own cache key)');
  let diff=0;for(let i=0;i<W*H;i++)if(flat1.result[i]!==phys1.result[i])diff++;
  assert.ok(diff>0,'the two spaces genuinely match differently');
}

// ---- 7 · edges: empty / transparent / 1×1 / stock / subset ----
{
  assert.strictEqual(BP.process({src:new Uint8ClampedArray(0),gridW:0,gridH:0,mode:'perfect',pal,phys:true}).result.length,0,'empty grid ok');
  const t=new Uint8ClampedArray(16*4); // all alpha=0
  const tr=BP.process({src:t,gridW:4,gridH:4,mode:'perfect',pal,phys:true}).result;
  assert.ok(Array.from(tr).every(v=>v===-1),'transparent cells stay -1 under phys');
  const one=BP.process({src:saturatedSrc(1,1),gridW:1,gridH:1,mode:'perfect',pal,phys:true});
  assert.strictEqual(one.result.length,1,'1×1 grid ok');
  assert.ok(one.result[0]>=0&&one.result[0]<palN,'1×1 picks a real catalog bead');
  // stock: one color only -> every cell that color (artwork space honors gating)
  const stock=new Float64Array(palN).fill(0);stock[3]=-1; // only index 3 unlimited
  const st=BP.process({src:ssrc,gridW:W,gridH:H,mode:'perfect',pal,phys:true,stock});
  assert.ok(Array.from(st.result).every(v=>v===3),'stock gating survives the space swap');
  // subset: maxColors respected in artwork space
  const sub=BP.process({src:ssrc,gridW:W,gridH:H,mode:'perfect',pal,phys:true,maxColors:6});
  assert.ok(new Set(Array.from(sub.result)).size<=6,'maxColors subset holds under phys');
}

// ---- 8 · biasOf: palette-level medium bias (the report panel's number) ----
// mean ΔE2000(catalog, effective) + SIGNED mean ΔL/ΔC — the quantified
// dot-gain of one palette under one preset. Must equal a manual loop over
// effectiveCtx exactly (the UI memoizes it; the bench prints it — one truth).
{
  const p=PH.params({});
  const b1=PH.biasOf(pal,p),b2=PH.biasOf(pal,p);
  assert.deepStrictEqual(b1,b2,'biasOf deterministic');
  assert.strictEqual(b1.n,palN,'n echoes the palette size');
  const e=PH.effectiveCtx(pal,p);
  let sum=0,dl=0,dc=0;
  for(let i=0;i<palN;i++){
    sum+=CM.deltaE2000(pal.LAB[i*3],pal.LAB[i*3+1],pal.LAB[i*3+2],e.LAB[i*3],e.LAB[i*3+1],e.LAB[i*3+2]);
    dl+=e.LAB[i*3]-pal.LAB[i*3];
    dc+=Math.hypot(e.LAB[i*3+1],e.LAB[i*3+2])-Math.hypot(pal.LAB[i*3+1],pal.LAB[i*3+2]);
  }
  assert.strictEqual(b1.de,sum/palN,'de = manual mean ΔE2000(catalog, effective)');
  assert.strictEqual(b1.dl,dl/palN,'dl = manual signed mean ΔL');
  assert.strictEqual(b1.dc,dc/palN,'dc = manual signed mean ΔC');
  // physical direction — the honest two-sided story: the signed mean ΔL
  // depends on palette composition (light entries darken toward the plate,
  // dark entries LIGHTEN as the gaps expose it), while ΔC desaturation is
  // the dominant systematic effect on every palette (chroma dilutes toward
  // the gray plate + dark hole). On THIS mixed fixture the mean ΔL even
  // lands slightly positive (+0.2: dark-heavy); real catalog palettes
  // measure −3.07 (bench-physical) — the panel must not hard-code a sign.
  assert.ok(b1.de>2,'mean ΔE is a real, visible bias on this fixture');
  assert.ok(b1.dc<0,'mean ΔC negative (medium desaturates — the dominant effect)');
  const lightPal=CM.buildPaletteCtx(['#ffffff','#f0e9e0','#e8ded2','#d6cfc6'].map(hex=>({hex})));
  const darkPal=CM.buildPaletteCtx(['#000000','#140f0d','#241a16','#3a2a22'].map(hex=>({hex})));
  assert.ok(PH.biasOf(lightPal,p).dl<-1,'light-skewed palette: mean ΔL clearly negative');
  assert.ok(PH.biasOf(darkPal,p).dl>1,'dark-skewed palette: mean ΔL clearly positive (gaps expose the plate)');
  // presets separate (digest already pinned) and the empty palette is loud
  const bb=PH.biasOf(pal,PH.params('board'));
  assert.notStrictEqual(bb.de,b1.de,'board preset biases differently than ironed');
  assert.throws(()=>PH.biasOf({LAB:new Float64Array(0),RGB:[],LIN:[],C:new Float64Array(0)},p),RangeError,'empty palette rejected');
}

console.log('physical.test.js: all assertions passed');
