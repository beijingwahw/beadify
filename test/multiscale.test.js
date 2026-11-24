'use strict';
/* B4 multi-scale perceptual error (MS) + composite manufacturability score.
   multiScale builds a linear-light box pyramid (per-cell + 2×/4×/8× low-pass)
   of source vs rendered beads and reports mean Lab L1 per scale. The contract:
   - additive: fidelity()'s legacy fields (mean/blockMean/p95/perCell) are
     UNCHANGED — ms/wms are new fields only.
   - the eye integrates: a checkerboard dither that loses per-cell beats a flat
     wrong color on the coarse (far-view) scales, so ms ranks dither above nearest.
   - ms = mean of the 3 low-pass scales; wms = CSF [.13/.24/.30/.33] 4-scale blend.
   - compositeScore: direction-aware min-max WITHIN a batch (lower better for
     ms/singleton/colors/bags, higher better for minUse), weights .40/.32/.12/.08/.08.
   - deterministic; empty/invalid cells contribute nothing. */
const assert = require('node:assert');
const CM = require('../public/js/colormath.js');
const A = require('../public/js/advisor.js');

const pal = CM.buildPaletteCtx([{hex:'#000000'},{hex:'#ffffff'}]);
const W=8,H=8,src=new Uint8ClampedArray(W*H*4);
for(let i=0;i<W*H;i++){src[i*4]=128;src[i*4+1]=128;src[i*4+2]=128;src[i*4+3]=255}
const nearest=new Int32Array(W*H).fill(1);            // all white (wrong far-view)
const dither=new Int32Array(W*H);
for(let i=0;i<W*H;i++){const x=i%W,y=(i-x)/W;dither[i]=((x^y)&1)?1:0} // checkerboard

// ---- CSF weights are a probability simplex (sum to 1) ----
assert.ok(Math.abs(A.CSF_W.reduce((a,b)=>a+b,0)-1)<1e-12,'CSF weights sum to 1');
assert.deepStrictEqual(Array.from(A.CSF_W),[0.13,0.24,0.30,0.33],'CSF 4-scale weights pinned');
assert.ok(Math.abs(Object.values(A.COMPOSITE_W).reduce((a,b)=>a+b,0)-1)<1e-12,'composite weights sum to 1');

// ---- a perfect flat match has zero error at every scale ----
{
  const white=new Int32Array(W*H).fill(1);
  const wsrc=new Uint8ClampedArray(W*H*4);
  for(let i=0;i<W*H;i++){wsrc[i*4]=255;wsrc[i*4+1]=255;wsrc[i*4+2]=255;wsrc[i*4+3]=255}
  const m=A.multiScale(white,wsrc,pal,W,H);
  assert.ok(m.ms<1e-9&&m.wms<1e-9,'perfect match -> ms=wms=0');
  assert.ok(m.scales.every(s=>s<1e-9),'every scale zero on a perfect match');
  assert.strictEqual(m.scales.length,4,'per-cell + 3 low-pass scales');
}

// ---- the eye integrates: dither beats flat-nearest on far-view MS ----
{
  const mN=A.multiScale(nearest,src,pal,W,H);
  const mD=A.multiScale(dither,src,pal,W,H);
  assert.ok(mD.ms<mN.ms,`dither far-view MS beats flat nearest (${mD.ms.toFixed(2)} < ${mN.ms.toFixed(2)})`);
  assert.ok(mD.wms<mN.wms,'CSF-weighted wMS also favors dither');
  // per-cell scale: both are off-nearest (checker cells are pure black/white),
  // but the COARSE scales separate them — that is the multi-scale point
  assert.ok(mD.scales[3]<mN.scales[3],'coarsest scale separates dither from flat wrong color');
  assert.ok(mD.scales[3]<mD.scales[0],'dither error shrinks as the eye low-passes (coarse < per-cell)');
}

// ---- additive: legacy fidelity fields are unchanged by the MS upgrade ----
{
  const fA=A.fidelity(nearest,src,pal,W,H);
  const fB=A.fidelity(dither,src,pal,W,H);
  assert.ok(fA.mean<fB.mean,'per-cell nearest still beats dither (legacy semantics intact)');
  assert.ok(fB.blockMean<fA.blockMean,'block-mean dither still beats nearest (legacy intact)');
  assert.ok(fB.blockMean>15&&fB.blockMean<22,'50/50 checkerboard blockMean still ≈18-19 (gamma physics)');
  assert.strictEqual(fA.perCell.length,W*H,'perCell length intact');
  assert.ok(typeof fA.ms==='number'&&typeof fA.wms==='number','ms/wms surfaced on fidelity');
  assert.ok(Math.abs(fB.ms-A.multiScale(dither,src,pal,W,H).ms)<1e-12,'fidelity.ms === multiScale.ms');
}

// ---- determinism ----
{
  const a=A.multiScale(dither,src,pal,W,H),b=A.multiScale(dither,src,pal,W,H);
  assert.deepStrictEqual(Array.from(a.scales),Array.from(b.scales),'multiScale deterministic');
}

// ---- empty / invalid cells contribute nothing ----
{
  const empty=new Int32Array(W*H).fill(-1);
  const m=A.multiScale(empty,src,pal,W,H);
  assert.strictEqual(m.ms,0,'no valid beads -> ms 0 (no NaN)');
  const tsrc=new Uint8ClampedArray(W*H*4); // alpha 0 everywhere
  const m2=A.multiScale(nearest,tsrc,pal,W,H);
  assert.ok(Number.isFinite(m2.ms),'transparent source stays finite');
}

// ---- small grid: scales pad to 4, wMS stays well-defined ----
{
  const s2=new Uint8ClampedArray(4);s2[0]=128;s2[1]=128;s2[2]=128;s2[3]=255;
  const m=A.multiScale(new Int32Array([1]),s2,pal,1,1);
  assert.strictEqual(m.scales.length,4,'1×1 grid pads to 4 scales');
  assert.ok(Number.isFinite(m.wms),'1×1 wMS finite');
}

// ---- compositeParts: minUse / colors / singleton semantics ----
{
  // 2×2: three white + one black -> colors=2, minUse=1 (the lone black), beads=4
  const r=new Int32Array([1,1,1,0]);
  const s=new Uint8ClampedArray(2*2*4);
  for(let i=0;i<4;i++){s[i*4]=200;s[i*4+1]=200;s[i*4+2]=200;s[i*4+3]=255}
  const p=A.compositeParts(r,pal,2,2,s);
  assert.strictEqual(p.colors,2,'two unique colors');
  assert.strictEqual(p.minUse,1,'smallest per-color usage = 1 (the lone black)');
  assert.ok(p.singleton>0,'a lone black bead is a singleton');
  assert.strictEqual(p.bags,2,'bags defaults to colors when absent');
  const p2=A.compositeParts(r,pal,2,2,s,7);
  assert.strictEqual(p2.bags,7,'explicit bags honored');
}

// ---- compositeScore: direction-aware min-max within a batch ----
{
  const parts=[
    {ms:10,singleton:0.10,minUse:1,colors:8,bags:8},  // worst on every lower-better axis
    {ms:2, singleton:0.00,minUse:9,colors:4,bags:4},  // best on every axis
    {ms:6, singleton:0.05,minUse:5,colors:6,bags:6},  // middle
  ];
  const sc=A.compositeScore(parts);
  assert.strictEqual(sc.length,3,'one score per row');
  assert.ok(sc[1]>sc[2]&&sc[2]>sc[0],`best>middle>worst (${sc.map(x=>x.toFixed(3))})`);
  assert.ok(Math.abs(sc[1]-1)<1e-9,'best on every axis -> 1');
  assert.ok(Math.abs(sc[0]-0)<1e-9,'worst on every axis -> 0');
  assert.ok(sc.every(x=>x>=0&&x<=1),'scores in [0,1]');
  // single-row batch: no spread -> vacuous 0.5 per part -> weighted 0.5
  const one=A.compositeScore([parts[0]]);
  assert.ok(Math.abs(one[0]-0.5)<1e-9,'single-row composite is the vacuous 0.5');
  assert.deepStrictEqual(A.compositeScore([]),[],'empty batch -> empty');
  // minUse is HIGHER-better: raising only minUse must raise the score
  const a={ms:5,singleton:0.05,minUse:2,colors:5,bags:5};
  const b={ms:5,singleton:0.05,minUse:8,colors:5,bags:5};
  const s=A.compositeScore([a,b]);
  assert.ok(s[1]>s[0],'higher minUse scores higher (direction-aware)');
}

console.log('   multiscale: MS pyramid (dither wins far-view) + additive fidelity + CSF wMS + composite (direction-aware min-max) + determinism');