'use strict';
const assert = require('node:assert');
// require(esm): public/js modules are real ESM (node >= 20.19)
const CM = require('../public/js/colormath.js');
const P = require('../public/js/pipeline.js');
assert.ok(P, 'BeadPipeline exported');

function makePal(hexes){
  const RGB = hexes.map(h=>CM.hexToRgb(h));
  const LAB = RGB.map(([r,g,b])=>CM.rgbToLab(r,g,b));
  const C = LAB.map(p=>Math.sqrt(p[1]*p[1]+p[2]*p[2]));
  const LIN = RGB.map(([r,g,b])=>[CM.srgbToLinear(r),CM.srgbToLinear(g),CM.srgbToLinear(b)]);
  return {RGB,LAB,C,LIN};
}
// red / green / blue / white / black palette
const pal = makePal(['#ff0000','#00ff00','#0000ff','#ffffff','#101010']);

// 8x8 image: left half red, right half blue, bottom row transparent
const W=8,H=8,src=new Uint8ClampedArray(W*H*4);
for(let y=0;y<H;y++)for(let x=0;x<W;x++){
  const i=(y*W+x)*4;
  if(y===H-1){src[i+3]=0;continue}
  const c=x<W/2?[255,0,0]:[0,0,255];
  src[i]=c[0];src[i+1]=c[1];src[i+2]=c[2];src[i+3]=255;
}

for (const mode of ['basic','medium','perfect']) {
  const out = P.process({src,gridW:W,gridH:H,mode,maxColors:0,stock:null,pal,onProgress:null});
  assert.strictEqual(out.result.length, W*H, mode+': result length');
  for(let i=0;i<W*H;i++){
    const v=out.result[i];
    if(Math.floor(i/W)===H-1){ assert.strictEqual(v,-1,mode+': transparent row'); }
    else { assert.ok(v>=0&&v<5,mode+': valid index'); }
  }
  // left half should be red(0), right half blue(2) for the opaque rows
  for(let y=0;y<H-1;y++)for(let x=0;x<W;x++){
    const v=out.result[y*W+x];
    assert.strictEqual(v, x<W/2?0:2, `${mode}: cell (${x},${y}) -> ${v}`);
  }
  // dither 标量按档直接钉：basic/medium 不进抖动分支，strength 恒为默认 1
  //（旧断言 (0,1] 对这两档退化为 NaN 探测——任何非 NaN 的值都过）；perfect
  // 的自动强度以 0.35 为硬下限（auto-strength 契约），上界 1
  if(mode==='perfect')
    assert.ok(out.dither>=0.35&&out.dither<=1, mode+': perfect auto dither strength clamped to [0.35,1] (got '+out.dither+')');
  else
    assert.strictEqual(out.dither,1, mode+': non-dither tiers report strength 1 exactly (was NaN-tolerant range check)');
  assert.strictEqual(out.out,0,mode+': no overflow');
  assert.strictEqual(out.swaps,0,mode+': no swaps');
}

// ---- P2-G: medium-tier LUT reuse across process() calls ----
// the caller owns {key,lut}; the same (palette,metric,gamut) key must keep
// the SAME Int32Array (1MB) instead of rebuilding it per run, and a different
// key must NOT reuse it
{
  const cache = { key: null, lut: null };
  const r1 = P.process({ src, gridW: W, gridH: H, mode: 'medium', maxColors: 0, stock: null, pal, lutCache: cache, lutKey: 'palA|de2000', onProgress: null });
  assert.ok(cache.lut instanceof Int32Array, 'LUT published to the caller cache');
  assert.ok(cache.key.startsWith('palA|de2000|'), 'published key carries the caller prefix (palette+metric) plus the gamut arm: ' + cache.key);
  const lut1 = cache.lut;
  const r2 = P.process({ src, gridW: W, gridH: H, mode: 'medium', maxColors: 0, stock: null, pal, lutCache: cache, lutKey: 'palA|de2000', onProgress: null });
  assert.strictEqual(cache.lut, lut1, 'same key reuses the SAME LUT array (no rebuild)');
  assert.deepStrictEqual(Array.from(r2.result), Array.from(r1.result), 'cached-LUT run is bit-identical');
  P.process({ src, gridW: W, gridH: H, mode: 'medium', maxColors: 0, stock: null, pal, lutCache: cache, lutKey: 'palB|de2000', onProgress: null });
  assert.notStrictEqual(cache.lut, lut1, 'a different palette key rebuilds (no cross-palette poisoning)');
  // no lutCache passed -> the historical behavior (fresh lazy LUT), zero effect
  const r3 = P.process({ src, gridW: W, gridH: H, mode: 'medium', maxColors: 0, stock: null, pal, onProgress: null });
  assert.deepStrictEqual(Array.from(r3.result), Array.from(r1.result), 'no-cache run identical (cache is pure optimization)');
}

// ---- P2-L: process() never mutates the caller's options object ----
// the maxColors normalization used to write back into `o`
{
  const o = { src, gridW: W, gridH: H, mode: 'medium', maxColors: 2.5, stock: null, pal, onProgress: null };
  P.process(o);
  assert.strictEqual(o.maxColors, 2.5, 'options object untouched (normalization is local)');
}

// determinism
const a=P.process({src,gridW:W,gridH:H,mode:'perfect',maxColors:0,stock:null,pal,onProgress:null});
const b=P.process({src,gridW:W,gridH:H,mode:'perfect',maxColors:0,stock:null,pal,onProgress:null});
assert.deepStrictEqual(Array.from(a.result),Array.from(b.result),'perfect mode deterministic');

// color-count limiting: at most K distinct beads
const grad=new Uint8ClampedArray(W*H*4);
for(let i=0;i<W*H;i++){const g=Math.round(255*i/(W*H-1));grad[i*4]=g;grad[i*4+1]=g;grad[i*4+2]=g;grad[i*4+3]=255}
const sub=P.process({src:grad,gridW:W,gridH:H,mode:'medium',maxColors:2,stock:null,pal,onProgress:null});
const used=new Set(Array.from(sub.result).filter(v=>v>=0));
assert.ok(used.size<=2,'maxColors=2 respected, got '+used.size);
assert.strictEqual(sub.sub,2,'subset size reported');

// stock: all-white image, only 10 white beads in stock -> 54 overflow
const white=new Uint8ClampedArray(W*H*4).fill(255); // RGBA all 255 (opaque white)
const stock=[0,0,0,10,0]; // [red,green,blue,white,black]
const st=P.process({src:white,gridW:W,gridH:H,mode:'medium',maxColors:0,stock,pal,onProgress:null});
assert.strictEqual(st.out, W*H-10, 'overflow count = pixels - stock');
assert.strictEqual(st.swaps, 0, 'no swaps when unconstrained pick is in stock');
for(let i=0;i<W*H;i++)assert.strictEqual(st.result[i],3,'white bead everywhere (overflow falls back to unconstrained)');

// stock substitution: red image but red exhausted -> swap to nearest available
const red=new Uint8ClampedArray(W*H*4);
for(let i=0;i<W*H;i++){red[i*4]=255;red[i*4+1]=0;red[i*4+2]=0;red[i*4+3]=255}
const stock2=[0,-1,-1,-1,-1]; // red out, others unlimited
const st2=P.process({src:red,gridW:W,gridH:H,mode:'medium',maxColors:0,stock:stock2,pal,onProgress:null});
assert.strictEqual(st2.out,0,'no overflow while alternatives exist');
assert.strictEqual(st2.swaps,W*H,'every pixel substituted');
assert.ok(Array.from(st2.result).every(v=>v!==0),'no red bead used');

// ---- basic tier + stock (P1-7): takeRgb / availRgb / availMemo / stockRev ----
// the UI allows 库存 and 基础档 together, yet every mode:'basic' hit in this
// suite (and everywhere else) ran stockless — the whole branch (memo keyed by
// (color, stockRev), REM--, the 1→0 exhaustion bump, the O(n) in-stock
// rescan) had zero coverage while pipeline's summary claimed "stock covered"
{
  // red / near-red / far-blue palette; a [200,40,40] source whose unconstrained
  // pick is the exact red, whose next-best is the near-red
  const palRs=makePal(['#c82828','#b83232','#3232b8']);
  const reds=new Uint8ClampedArray(W*H*4);
  for(let i=0;i<W*H;i++){reds[i*4]=200;reds[i*4+1]=40;reds[i*4+2]=40;reds[i*4+3]=255}

  // (a) single-bead exhaustion: pixel 1 consumes the only red; pixels 2..N
  // must ALL land on the near-red substitute. The stockRev bump at the 1→0
  // crossing re-keys availMemo — a missing bump would keep answering the
  // exhausted index for the SAME color (bit-stale memo, wrong bead)
  const stB=P.process({src:reds,gridW:W,gridH:H,mode:'basic',maxColors:0,stock:[1,-1,-1],pal:palRs,onProgress:null});
  const arrB=Array.from(stB.result);
  assert.strictEqual(arrB[0],0,'first pixel takes the (only) in-stock red');
  assert.ok(arrB.slice(1).every(v=>v===1),'exhaustion re-keys the memo: every later pixel substitutes to the next in-stock bead');
  assert.strictEqual(stB.out,0,'no overflow while an in-stock alternative exists');
  assert.strictEqual(stB.swaps,W*H-1,'every substituted pixel counted');

  // (b) progressive double exhaustion: red(1) then near-red(2) run dry — the
  // second stockRev bump must re-key AGAIN and the O(n) rescan falls through
  // to the far blue (three distinct beads in one flat-color image)
  const stD=P.process({src:reds,gridW:W,gridH:H,mode:'basic',maxColors:0,stock:[1,2,-1],pal:palRs,onProgress:null});
  const arrD=Array.from(stD.result);
  assert.strictEqual(arrD[0],0,'red before its exhaustion');
  assert.strictEqual(arrD[1],1,'near-red while stock remains');
  assert.strictEqual(arrD[2],1,'near-red consumes its last bead');
  assert.ok(arrD.slice(3).every(v=>v===2),'second exhaustion falls through to the far in-stock bead');
  assert.strictEqual(stD.out,0,'still no overflow (blue is unlimited)');
  assert.strictEqual(stD.swaps,W*H-1,'swap counter tracks both exhaustion waves');

  // (c) everything exhausted: takeRgb falls back to the UNCONSTRAINED pick
  // and counts OVERFLOW (the buy list depends on out>0 meaning "buy more")
  const stC=P.process({src:reds,gridW:W,gridH:H,mode:'basic',maxColors:0,stock:[0,0,0],pal:palRs,onProgress:null});
  assert.strictEqual(stC.out,W*H,'all-exhausted: every pixel overflows');
  assert.ok(Array.from(stC.result).every(v=>v===0),'overflow renders the unconstrained nearest anyway');

  // (d) process() never mutates the caller's stock array (REM is a copy)
  const stockIn=[1,-1,-1];
  P.process({src:reds,gridW:W,gridH:H,mode:'basic',maxColors:0,stock:stockIn,pal:palRs,onProgress:null});
  assert.deepStrictEqual(stockIn,[1,-1,-1],'caller stock array untouched');

  // (e) the ledger is one law across tiers: basic matches in RGB, medium in
  // Lab (different metrics, different picks) — both must cap each limited
  // bead's usage at its stock count, with the unlimited bead absorbing the
  // rest and zero overflow
  const stM=P.process({src:reds,gridW:W,gridH:H,mode:'medium',maxColors:0,stock:[1,2,-1],pal:palRs,onProgress:null});
  for(const [label,st] of [['basic',stD],['medium',stM]]){
    const cnt=[0,0,0];
    for(const v of st.result)if(v>=0)cnt[v]++;
    assert.ok(cnt[0]<=1,`${label}: red used ${cnt[0]}x vs stock 1`);
    assert.ok(cnt[1]<=2,`${label}: near-red used ${cnt[1]}x vs stock 2`);
    assert.strictEqual(st.out,0,`${label}: unlimited blue absorbs the remainder (no overflow)`);
  }
}

// ---- perfect tier + stock (P2-29): takeAt's byte-ized dither-loop arm ----
// every perfect-mode hit in this suite ran stockless, so the REM arm of the
// dither loop (pipeline.js ~:786: linearToSrgb255 x3 -> takeAt — the byte
// round trip the !REM arm's matchAtLin avoids) had zero coverage. The arm is
// NOT gated by a dither setting: `strength` is auto-derived from content and
// only scales the error diffusion, so any perfect+stock run takes it — the
// flat fixture pins the zero-diffusion regime (gate 0: every cell asks the
// consolidated region mean) and the gradient pins full strength (dither===1:
// diffused error makes each takeAt query a different byte triple).
{
  const palPf=makePal(['#c82828','#b83232','#3232b8']);
  const redsP=new Uint8ClampedArray(W*H*4);
  for(let i=0;i<W*H;i++){redsP[i*4]=200;redsP[i*4+1]=40;redsP[i*4+2]=40;redsP[i*4+3]=255}

  // (a) single-bead exhaustion through the dither loop: the flat image
  // consolidates to one region (gate 0, no diffusion), so pixel 1 consumes
  // the only red and pixels 2..N must ALL land on the near-red — the same
  // law as the basic tier, but resolved by takeAt's Lab-space availLab
  // matcher instead of availRgb's RGB rescan
  const stP=P.process({src:redsP,gridW:W,gridH:H,mode:'perfect',maxColors:0,stock:[1,-1,-1],pal:palPf,onProgress:null});
  const arrP=Array.from(stP.result);
  assert.strictEqual(arrP[0],0,'first pixel takes the (only) in-stock red');
  assert.ok(arrP.slice(1).every(v=>v===1),'every later pixel substitutes to the next in-stock bead');
  assert.strictEqual(stP.out,0,'no overflow while an in-stock alternative exists');
  assert.strictEqual(stP.swaps,W*H-1,'every substituted pixel counted');
  assert.ok(stP.dither>=0.35&&stP.dither<1,'flat art pulls the auto dither strength down (got '+stP.dither+')');

  // (b) the constraint is LIVE in this tier: the stockless run takes the
  // matchAtLin arm and paints the whole flat image red — a perfect tier
  // that silently ignored stock would make these two identical
  const stPn=P.process({src:redsP,gridW:W,gridH:H,mode:'perfect',maxColors:0,stock:null,pal:palPf,onProgress:null});
  assert.ok(Array.from(stPn.result).every(v=>v===0),'stockless run is all red');
  assert.notDeepStrictEqual(arrP,Array.from(stPn.result),'stock binding changes the perfect-tier output');

  // (c) caller stock array never mutated (REM is a per-call copy)
  const stockP=[1,-1,-1];
  P.process({src:redsP,gridW:W,gridH:H,mode:'perfect',maxColors:0,stock:stockP,pal:palPf,onProgress:null});
  assert.deepStrictEqual(stockP,[1,-1,-1],'caller stock array untouched');

  // (d) all-exhausted: availLab answers -1 and takeAt falls back to the
  // unconstrained pick while counting OVERFLOW (the buy list depends on
  // out>0 meaning "buy more")
  const stPo=P.process({src:redsP,gridW:W,gridH:H,mode:'perfect',maxColors:0,stock:[0,0,0],pal:palPf,onProgress:null});
  assert.strictEqual(stPo.out,W*H,'all-exhausted: every pixel overflows');
  assert.strictEqual(stPo.swaps,0,'overflow renders the unconstrained pick (no swap)');
  assert.ok(Array.from(stPo.result).every(v=>v===0),'overflow renders the unconstrained nearest anyway');

  // (e) full-strength dither with the ledger live: the red->blue gradient
  // keeps gate 1 everywhere (auto strength lands at exactly 1), so
  // Floyd-Steinberg actually diffuses error and takeAt sees a different byte
  // triple per pixel — the ledger must still cap each limited bead at its
  // stock with the unlimited bead absorbing the rest. Substituted beads also
  // feed DIFFERENT error downstream, so this is not the flat case repeated:
  // the stockless run takes red only 2x here, the stocked run exactly caps
  // at its 3 — the two outputs genuinely diverge mid-dither
  const gradRB=new Uint8ClampedArray(W*H*4);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const t=x/(W-1),o=(y*W+x)*4;
    gradRB[o]=Math.round(200-150*t);gradRB[o+1]=Math.round(40+10*t);gradRB[o+2]=Math.round(40+160*t);gradRB[o+3]=255;
  }
  const stG=P.process({src:gradRB,gridW:W,gridH:H,mode:'perfect',maxColors:0,stock:[3,3,-1],pal:palPf,onProgress:null});
  assert.strictEqual(stG.dither,1,'gradient content keeps full dither strength');
  const cntG=[0,0,0];
  for(const v of stG.result)if(v>=0)cntG[v]++;
  assert.ok(cntG[0]<=3,`red used ${cntG[0]}x vs stock 3 under active error diffusion`);
  assert.ok(cntG[1]<=3,`near-red used ${cntG[1]}x vs stock 3 under active error diffusion`);
  assert.strictEqual(stG.out,0,'unlimited blue absorbs the remainder (no overflow)');
  assert.ok(stG.swaps>0,'exhaustion mid-gradient forces live substitutions');
  const stG2=P.process({src:gradRB,gridW:W,gridH:H,mode:'perfect',maxColors:0,stock:[3,3,-1],pal:palPf,onProgress:null});
  assert.deepStrictEqual(Array.from(stG2.result),Array.from(stG.result),'perfect+stock deterministic under diffusion');
  const stGn=P.process({src:gradRB,gridW:W,gridH:H,mode:'perfect',maxColors:0,stock:null,pal:palPf,onProgress:null});
  assert.notDeepStrictEqual(Array.from(stG.result),Array.from(stGn.result),'stock binding changes the gradient output too');
}

// pickSubset shape
const idxs=P.pickSubset(grad,W,H,3,pal.LAB,CM.createMatcher(pal.LAB,pal.C));
assert.ok(Array.isArray(idxs)&&idxs.length<=3,'pickSubset <=K');
assert.strictEqual(new Set(idxs).size,idxs.length,'pickSubset unique');
for(let i=1;i<idxs.length;i++)assert.ok(idxs[i-1]<idxs[i],'pickSubset sorted');

// progress callback reaches 1
let last=-1;
P.process({src,gridW:W,gridH:H,mode:'perfect',maxColors:0,stock:null,pal,onProgress:p=>{last=p}});
assert.strictEqual(last,1,'progress ends at 1');

// ---- metric option: research-space matching (appearance.js) ----
// basic red/blue fixture must behave identically under every metric (exact
// palette colors are exact in every space); the gradient fixture must stay
// deterministic, respect maxColors, and produce valid indices
const AP = require('../public/js/appearance.js');
const METRICS = ['de2000','oklab','itp','hellwig'];
for (const metric of METRICS) {
  const out = P.process({src,gridW:W,gridH:H,mode:'medium',maxColors:0,stock:null,pal,metric,onProgress:null});
  for(let y=0;y<H-1;y++)for(let x=0;x<W;x++){
    const v=out.result[y*W+x];
    assert.strictEqual(v, x<W/2?0:2, `${metric}: exact palette color maps exactly`);
  }
  assert.strictEqual(out.result[(H-1)*W],-1,metric+': transparency preserved');
  const g1=P.process({src:grad,gridW:W,gridH:H,mode:'perfect',maxColors:2,stock:null,pal,metric,onProgress:null});
  const g2=P.process({src:grad,gridW:W,gridH:H,mode:'perfect',maxColors:2,stock:null,pal,metric,onProgress:null});
  assert.deepStrictEqual(Array.from(g1.result),Array.from(g2.result),metric+': deterministic');
  const gUsed=new Set(Array.from(g1.result).filter(v=>v>=0));
  assert.ok(gUsed.size<=2,metric+': maxColors respected under research metric');
  assert.ok(Array.from(g1.result).every(v=>v===-1||(v>=0&&v<5)),metric+': valid indices');
  // stock substitution works in metric space: red exhausted -> nearest in-stock
  const s2=P.process({src:red,gridW:W,gridH:H,mode:'medium',maxColors:0,stock:stock2,pal,metric,onProgress:null});
  assert.strictEqual(s2.swaps,W*H,metric+': substitution path metric-aware');
  assert.ok(Array.from(s2.result).every(v=>v!==0),metric+': no red bead used');
}
// unknown metric strings fall back to de2000 (no throw, same output)
const unknown=P.process({src,gridW:W,gridH:H,mode:'medium',maxColors:0,stock:null,pal,metric:'zzz',onProgress:null});
const def=P.process({src,gridW:W,gridH:H,mode:'medium',maxColors:0,stock:null,pal,onProgress:null});
assert.deepStrictEqual(Array.from(unknown.result),Array.from(def.result),'unknown metric -> de2000');
// on a dense palette the metrics genuinely disagree somewhere (not all-identical)
{
  const B=require('../public/js/brands.js');
  const dense=CM.buildPaletteCtx(B.byId('mard').buildPalette(96,true).map(e=>({hex:e.hex})));
  const W2=24,H2=24,art=new Uint8ClampedArray(W2*H2*4);
  for(let i=0;i<W2*H2;i++){art[i*4]=30+(i*13)%200;art[i*4+1]=90+(i*29)%160;art[i*4+2]=(i*53)%256;art[i*4+3]=255}
  const outs=METRICS.map(m=>Array.from(P.process({src:art,gridW:W2,gridH:H2,mode:'medium',maxColors:0,stock:null,pal:dense,metric:m,onProgress:null}).result));
  assert.ok(new Set(outs.map(o=>o.join(','))).size>1,'metrics disagree on off-palette content');
  // and the cross-metric contract: each metric is best under its own yardstick
  // and costs at most ~20% measured in CIEDE2000 terms (measured: OKLab +15%,
  // ITP +11%, Hellwig +11% on this fixture; and OKLab-matching beats
  // CIEDE2000-matching when scored in OKLab — 0.054 vs 0.062)
  const dist={
    de2000:(i,v)=>{const l=CM.rgbToLab(art[i*4],art[i*4+1],art[i*4+2]);const o=v*3;
      return CM.deltaE2000(l[0],l[1],l[2],dense.LAB[o],dense.LAB[o+1],dense.LAB[o+2])},
    oklab:(i,v)=>{const a=AP.rgbToOklab(art[i*4],art[i*4+1],art[i*4+2]);const p=dense.RGB[v];const b=AP.rgbToOklab(p[0],p[1],p[2]);
      return AP.deltaEOK(a,b)}
  };
  const meanOf=(res,fn)=>{let s=0,n=0;for(let i=0;i<W2*H2;i++){const v=res[i];if(v<0)continue;s+=fn(i,v);n++}return s/n};
  const d2=meanOf(outs[0],dist.de2000);
  for(let k=1;k<METRICS.length;k++)
    assert.ok(meanOf(outs[k],dist.de2000)<=d2*1.2,`${METRICS[k]}: ≤20% CIEDE2000-cost vs native matching`);
  assert.ok(meanOf(outs[1],dist.oklab)<=meanOf(outs[0],dist.oklab),
    'OKLab-matching beats CIEDE2000-matching when scored in OKLab');
}
// regression: a muted gradient over a palette with weak chroma sectors makes
// the auto gamut-map engage; the metric path then routes compressed Lab back
// through colormath.labToSrgb255 before converting. A broken inverse once
// collapsed EVERY metric run to a single bead — diversity must hold here.
{
  const W2=48,H2=32,muted=new Uint8ClampedArray(W2*H2*4);
  for(let y=0;y<H2;y++)for(let x=0;x<W2;x++){
    const t=(x+y)/(W2+H2-2),o=(y*W2+x)*4;
    muted[o]=Math.round(225-184*t);muted[o+1]=Math.round(78+55*(1-Math.abs(t-0.5)*2));muted[o+2]=Math.round(61+122*t);muted[o+3]=255;
  }
  const B=require('../public/js/brands.js');
  const pal=CM.buildPaletteCtx(B.byId('mard').buildPalette(96,true).map(e=>({hex:e.hex})));
  for(const metric of METRICS)for(const mode of ['medium','perfect']){
    const out=P.process({src:muted,gridW:W2,gridH:H2,mode,maxColors:0,stock:null,pal,metric,onProgress:null});
    const used=new Set(Array.from(out.result).filter(v=>v>=0));
    assert.ok(used.size>=5,`${metric}/${mode}: muted gradient uses ${used.size} distinct beads (>=5; single-bead collapse regression)`);
  }
}
// ---- input validation (P2-8): bad buffers/dims fail loudly ----
assert.throws(() => P.process({ src: new Uint8ClampedArray(31), gridW: W, gridH: H, mode: 'medium', maxColors: 0, stock: null, pal }),
  err => err instanceof RangeError && /needs >= \d+ bytes/.test(err.message), 'short src rejected');
assert.throws(() => P.process({ src: new Uint8ClampedArray(W * H * 4), gridW: 8.5, gridH: H, mode: 'medium', maxColors: 0, stock: null, pal }),
  err => err instanceof RangeError && /non-negative integers/.test(err.message), 'fractional gridW rejected');
assert.throws(() => P.process({ src: null, gridW: W, gridH: H, mode: 'basic', maxColors: 0, stock: null, pal }),
  err => err instanceof RangeError && /needs/.test(err.message), 'null src rejected');

// ---- empty grid (P2-6): no 0/0=NaN leaking into dither ----
{
  const empty = P.process({ src: new Uint8ClampedArray(0), gridW: 0, gridH: 0, mode: 'perfect', maxColors: 0, stock: null, pal });
  assert.strictEqual(empty.result.length, 0, 'empty grid -> empty result');
  assert.ok(Number.isFinite(empty.dither) && empty.dither === 1, 'empty grid dither is a finite 1 (was NaN via 0/0 richness)');
  assert.strictEqual(empty.sub, 0, 'empty grid sub');
  const empty2 = P.process({ src: new Uint8ClampedArray(0), gridW: 4, gridH: 0, mode: 'perfect', maxColors: 0, stock: null, pal });
  assert.ok(Number.isFinite(empty2.dither), 'zero-height grid dither finite');
}

// ---- unknown mode falls back to medium (P2-9: was silent perfect) ----
{
  const typo = P.process({ src: grad, gridW: W, gridH: H, mode: 'prefect', maxColors: 0, stock: null, pal });
  const med = P.process({ src: grad, gridW: W, gridH: H, mode: 'medium', maxColors: 0, stock: null, pal });
  assert.deepStrictEqual(Array.from(typo.result), Array.from(med.result), "mode typo 'prefect' -> medium output");
}

// ---- fractional maxColors normalizes (P2-7: 2.5 used to truncate a ----
// Float64Array(7.5) mid-construction and NaN the last k-means center)
{
  const subF = P.process({ src: grad, gridW: W, gridH: H, mode: 'medium', maxColors: 2.5, stock: null, pal });
  assert.strictEqual(subF.sub, 2, 'maxColors=2.5 floors to 2');
  const usedF = new Set(Array.from(subF.result).filter(v => v >= 0));
  assert.ok(usedF.size <= 2, 'floored maxColors respected');
}

// ---- perfect tier matches the EXACT color (P2-1): no LUT cell quantization ----
// A flat off-palette image consolidates to its region mean, so every cell asks
// for the same color; the perfect tier must return the brute-force CIEDE2000
// nearest of that color. medium keeps the LUT (its speed contract) and
// demonstrably differs on some fixtures — that gap is exactly what "best"
// must not pay. Colors are dense-palette beads offset across 4-bit LUT cell
// boundaries; the flood mean is replicated exactly (64 identical adds).
{
  const B = require('../public/js/brands.js');
  const dense = CM.buildPaletteCtx(B.byId('mard').buildPalette(96, true).map(e => ({ hex: e.hex })));
  const brute = (r, g, b) => {
    const l = CM.rgbToLab(r, g, b); let best = -1, minD = Infinity;
    for (let i = 0; i < dense.RGB.length; i++) {
      const d = CM.deltaE2000(l[0], l[1], l[2], dense.LAB[i * 3], dense.LAB[i * 3 + 1], dense.LAB[i * 3 + 2]);
      if (d < minD) { minD = d; best = i }
    }
    return best;
  };
  const flatMean = (r, g, b) => { // the pipeline's 64-cell linear-light region mean, replicated
    let sr = 0, sg = 0, sb = 0;
    for (let k = 0; k < 64; k++) { sr += CM.srgbToLinear(r); sg += CM.srgbToLinear(g); sb += CM.srgbToLinear(b) }
    return [CM.linearToSrgb255(sr / 64), CM.linearToSrgb255(sg / 64), CM.linearToSrgb255(sb / 64)];
  };
  const img = (r, g, b) => {
    const a = new Uint8ClampedArray(8 * 8 * 4);
    for (let i = 0; i < 64; i++) { a[i * 4] = r; a[i * 4 + 1] = g; a[i * 4 + 2] = b; a[i * 4 + 3] = 255 }
    return a;
  };
  const run = (mode, r, g, b) => P.process({ src: img(r, g, b), gridW: 8, gridH: 8, mode, maxColors: 0, stock: null, pal: dense }).result;
  let lutGaps = 0, checked = 0;
  for (const [r, g, b] of dense.RGB.slice(0, 30)) {
    for (const [dr, dg, db] of [[2, 1, 2], [1, 2, 1], [3, 0, 3], [-2, -1, -2]]) {
      const R = Math.max(0, Math.min(255, r + dr)), G = Math.max(0, Math.min(255, g + dg)), Bc = Math.max(0, Math.min(255, b + db));
      const [mr, mg, mb] = flatMean(R, G, Bc);
      const want = brute(mr, mg, mb);
      const perf = run('perfect', R, G, Bc), med = run('medium', R, G, Bc);
      checked++;
      for (let i = 0; i < 64; i++) assert.strictEqual(perf[i], want,
        `perfect (${R},${G},${Bc}) cell ${i}: exact CIEDE2000 nearest (brute ${want}, got ${perf[i]})`);
      if (med[0] !== want) lutGaps++;
    }
  }
  assert.ok(lutGaps > 0, `fixture exercises the LUT quantization gap (${lutGaps}/${checked} mediums differ from exact — perfect must not)`);
}

// ---- auto-dither strength floor pinned (P3): a large FLAT single-color art ----
// image is the strength formula's worst case — flatFrac=1, rich→0 — so the
// reported dither must sit ON the 0.35 floor (0.35104 at 64x64), not just
// anywhere in (0,1]. This is the direct pin the old range check never made.
{
  const palFlat=makePal(['#c82828','#b83232','#3232b8']);
  const F=64,flat=new Uint8ClampedArray(F*F*4);
  for(let i=0;i<F*F;i++){flat[i*4]=200;flat[i*4+1]=40;flat[i*4+2]=40;flat[i*4+3]=255}
  const st=P.process({src:flat,gridW:F,gridH:F,mode:'perfect',maxColors:0,stock:null,pal:palFlat,onProgress:null});
  assert.ok(st.dither>=0.35,`flat art never drops below the 0.35 floor (got ${st.dither})`);
  assert.ok(st.dither<=0.352,`64x64 single-color art sits ON the floor (got ${st.dither}; formula 1-0.65*(1-1/(4096*0.15))=0.35104)`);
}

// ---- rich denominator shares the opacity口径 (P3 行为修正) ----
// 同一幅「大部分透明 + 不透明部分色彩丰富」的图：rich 的分母改为不透明格
// 数后，强度必须与纯不透明版本一致（旧分母把透明格计进去，rich 被稀释、
// strength 被多压）。夹具用两大块纯色（8x4 + 8x4，>>4 色码各一）：
// flatFrac=0.875 把 flatPull 饱和到 1，strength 退化为 0.35+0.65·rich，
// rich 成为唯一敏感项——渐变夹具的 flatPull=0 会让 strength 恒为 1、
// 对分母回归不敏感（变异验证发现并替换）。
{
  const palG=makePal(['#c82828','#b83232','#3232b8']);
  const GW2=16,GH2=8;
  // 上半：两块纯色（colSet=2，nOpaque=64）；下半：全透明
  const art=new Uint8ClampedArray(GW2*GH2*4);
  for(let y=0;y<GH2/2;y++)for(let x=0;x<GW2;x++){
    const o=(y*GW2+x)*4,lhs=x<GW2/2;
    art[o]=lhs?176:32;art[o+1]=lhs?32:176;art[o+2]=lhs?32:176;art[o+3]=255;
  }
  const half=P.process({src:art,gridW:GW2,gridH:GH2,mode:'perfect',maxColors:0,stock:null,pal:palG,onProgress:null});
  const full=P.process({src:art.slice(0,GW2*(GH2/2)*4),gridW:GW2,gridH:GH2/2,mode:'perfect',maxColors:0,stock:null,pal:palG,onProgress:null});
  assert.ok(Number.isFinite(half.dither)&&half.dither>0,'half-transparent grid: finite dither strength');
  assert.ok(Number.isFinite(full.dither)&&full.dither>0,'opaque-only grid: finite dither strength');
  // 旧口径下 half 的 rich 分母比 full 大一倍（colSet 相同、total 翻倍），
  // half 的强度被压得更低；新口径下两者 colSet/分母同源，强度一致
  assert.ok(Math.abs(half.dither-full.dither)<1e-12,
    `transparent padding no longer dilutes rich: half=${half.dither} === full=${full.dither} (old口径下 half 更低)`);
  // 直接钉公式：flatPull=1，colSet=2，nOpaque=64 → rich=2/(64·0.15)
  const eRich=2/(64*0.15),eStrength=0.35+0.65*eRich;
  assert.ok(Math.abs(full.dither-eStrength)<1e-9,
    `strength = 0.35+0.65·rich with rich = colSet/nOpaque (got ${full.dither}, expect ${eStrength})`);
  // 全透明：dither 为有限值 1（flatPull=0 兜底 + rich=0 守卫，无 0/0）
  const trAll=new Uint8ClampedArray(GW2*GH2*4);
  const trOut=P.process({src:trAll,gridW:GW2,gridH:GH2,mode:'perfect',maxColors:0,stock:null,pal:palG,onProgress:null});
  assert.ok(Number.isFinite(trOut.dither)&&trOut.dither===1,'all-transparent perfect: dither finite 1');
}

// ---- all-transparent + maxColors (P3 零覆盖) ----
// 采样器对全透明图返回 null（零不透明样本）：限色选择必须静默跳过而不是
// NaN/崩溃，结果全 -1，sub=0，三档同律
{
  const tr=new Uint8ClampedArray(W*H*4); // alpha 全 0
  for(const mode of ['basic','medium','perfect']){
    const out=P.process({src:tr,gridW:W,gridH:H,mode,maxColors:3,stock:null,pal,onProgress:null});
    assert.ok(Array.from(out.result).every(v=>v===-1),mode+': all-transparent stays -1 with maxColors set');
    assert.strictEqual(out.sub,0,mode+': no subset selected from an empty sample');
    assert.strictEqual(out.out,0,mode+': no overflow on an empty pattern');
  }
}

// ---- stock length mismatch (P3 零覆盖) ----
// stock 数组长度≠色板色数：warn 一次并按「无库存」处理（REM=null），输出
// 与 stock:null 完全一致——静默截断/越界才是错误行为
{
  const warns=[];
  const prevWarn=console.warn;
  console.warn=m=>warns.push(String(m));
  let stMis;
  try{
    stMis=P.process({src:red,gridW:W,gridH:H,mode:'basic',maxColors:0,stock:[1,2],pal,onProgress:null});
  }finally{console.warn=prevWarn}
  assert.ok(warns.some(m=>/stock length mismatch: 2 entries vs palette 5 colors/.test(m)),
    'length mismatch warns with both lengths: '+warns.join(' | '));
  const noStock=P.process({src:red,gridW:W,gridH:H,mode:'basic',maxColors:0,stock:null,pal,onProgress:null});
  assert.deepStrictEqual(Array.from(stMis.result),Array.from(noStock.result),'mismatched stock === stockless output (REM null)');
  assert.strictEqual(stMis.out,0,'no phantom overflow from a mismatched stock array');
}

// ---- availMemo 键无碰撞：色板>4096 的跨代复用 (P3 回归) ----
// 旧键 = 24bit颜色*4096+stockRev：stockRev 跨过 4096 后 (V,rev0) 与
// (V-1,rev4096) 撞在同一键上，availRgb 返回陈旧珠。构造：4096 个 expendable
// 色（库存 3、各喂 3 个同色像素）+ 1 个零库存诱饵 E + 1 个无限兜底 S1——
// 首像素 V 在 rev0 缓存答案，4096 次耗尽后末像素 V-1 查询：真值只剩 S1
// 在库，旧键命中陈旧 expendable（已耗尽），新 epoch 失效给出 S1。
{
  const EXP=4096,IDX_E=EXP,IDX_S1=EXP+1,N=EXP+2;
  const RGB=[];
  for(let j=0;j<EXP;j++){RGB.push([j>>4,(j&15)*17,200])} // 互异：r=0..255 × g∈17 级 × b=200
  RGB.push([200,0,0]);   // E：最近于 V 但零库存（逼出 availRgb）
  RGB.push([0,255,0]);   // S1：无限库存的远色兜底
  const LAB=RGB.map(([r,g,b])=>CM.rgbToLab(r,g,b));
  const C=LAB.map(p=>Math.sqrt(p[1]*p[1]+p[2]*p[2]));
  const LINarr=RGB.map(([r,g,b])=>[CM.srgbToLinear(r),CM.srgbToLinear(g),CM.srgbToLinear(b)]);
  const palBig={RGB,LAB,C,LIN:LINarr};
  const stock=new Array(N).fill(3);stock[IDX_E]=0;stock[IDX_S1]=-1;
  // 像素序列：P1(V) → 每个 expendable×3 → P2(V-1) → 透明补齐
  const V=[200,2,0],Vm1=[200,1,255];
  const pix=[V];
  for(let j=0;j<EXP;j++)for(let k=0;k<3;k++)pix.push(RGB[j]);
  pix.push(Vm1);
  const GW3=2,GH3=Math.ceil(pix.length/GW3);
  const srcB=new Uint8ClampedArray(GW3*GH3*4);
  pix.forEach((c,i)=>{const o=i*4;srcB[o]=c[0];srcB[o+1]=c[1];srcB[o+2]=c[2];srcB[o+3]=255});
  const stB=P.process({src:srcB,gridW:GW3,gridH:GH3,mode:'basic',maxColors:0,stock,pal:palBig,onProgress:null});
  const arrB=Array.from(stB.result);
  const iX=pix.length-1; // P2 是最后一个不透明像素
  assert.strictEqual(arrB[0],RGB.indexOf(RGB.find(c=>c[0]===200&&c[1]===0&&c[2]===200)),
    'P1 takes its nearest in-stock expendable at rev 0 (memo seeded)');
  assert.strictEqual(arrB[iX],IDX_S1,
    'post-4096-rev query answers the true last-in-stock bead S1 (old *4096 key would return the stale exhausted entry)');
  assert.ok(arrB.slice(0,iX).every(v=>v>=0&&v<N),'intermediate pixels all resolve to real beads');
  assert.strictEqual(stB.out,0,'unlimited S1 absorbs everything (no overflow)');
}

console.log('   3 modes x correctness + determinism + maxColors + stock(overflow/swap; basic/perfect tiers) + pickSubset + 4 metrics + validation/exact-perfect + strength floor/rich口径/transparent+maxColors/stock-mismatch/availMemo>4096');
