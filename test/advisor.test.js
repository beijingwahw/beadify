'use strict';
const assert = require('node:assert');
// require(esm): public/js modules are real ESM (node >= 20.19)
const CM = require('../public/js/colormath.js');
const A = require('../public/js/advisor.js'); // pulls in pipeline.js itself
assert.ok(A, 'BeadAdvisor exported');

function makePal(hexes){
  // shared single-constructor context (colormath.buildPaletteCtx)
  return CM.buildPaletteCtx(hexes.map(hex=>({hex})));
}
// pure black/white palette — dithering's proving ground
const pal = makePal(['#000000','#ffffff']);

// score mapping
assert.strictEqual(A.scoreOf(1), 93);
assert.strictEqual(A.scoreOf(0), 100);
assert.strictEqual(A.scoreOf(20), 0);

// ---- fidelity: per-cell vs block-mean semantics ----
// Uniform mid-gray source, black/white palette — the cleanest demonstration:
// "nearest" paints the whole area white (right per cell, wrong in aggregate);
// a checkerboard dither sits off-nearest per cell but its 2×2 blocks average
// back to the source gray, which is what the eye integrates.
const W=8,H=8,src=new Uint8ClampedArray(W*H*4);
for(let i=0;i<W*H;i++){src[i*4]=128;src[i*4+1]=128;src[i*4+2]=128;src[i*4+3]=255}
const nearest=new Int32Array(W*H).fill(1);            // all white
const dither=new Int32Array(W*H);
for(let i=0;i<W*H;i++){const x=i%W,y=(i-x)/W;dither[i]=((x^y)&1)?1:0} // checkerboard
const fA=A.fidelity(nearest,src,pal,W,H);
const fB=A.fidelity(dither,src,pal,W,H);
// per-cell: nearest wins (dither cells deliberately sit off-nearest)
assert.ok(fA.mean < fB.mean, `per-cell nearest beats dither (${fA.mean.toFixed(2)} < ${fB.mean.toFixed(2)})`);
// block-mean (2x2): the dither's blocks average toward the source and must win
assert.ok(fB.blockMean < fA.blockMean, `block-mean dither beats nearest (${fB.blockMean.toFixed(2)} < ${fA.blockMean.toFixed(2)})`);
// physics note: a 50/50 checkerboard's LINEAR average is 50% luminance (≈sRGB 188),
// brighter than 128-gray (21.6%) — so ~18.7 residual ΔE is the CORRECT answer, not
// ~0. Real FS dithering runs in linear light (~22% white coverage) and closes
// the gap; that is validated below through the actual pipeline.
assert.ok(fB.blockMean > 15 && fB.blockMean < 22, `50/50 checkerboard blockMean ≈ gamma-shifted 18-19 (got ${fB.blockMean.toFixed(2)})`);
// basic invariants (epsilon: mean accumulates in a different order than p95)
const EPS=1e-9;
assert.ok(fA.p95>=fA.mean-EPS,'p95>=mean (A)');
assert.ok(fB.p95>=fB.mean-EPS,'p95>=mean (B)');
assert.strictEqual(fA.perCell.length,W*H,'perCell array length');

// ---- invalid indices: perCell is NaN (NOT 0) + bad>0 ----
// 0 would make the heatmap paint the INVALID cells as perfect matches; NaN
// is the skip marker the heatmap renderer filters out (!(d>0)||!isFinite).
{
  const W3=2,H3=2,src3=new Uint8ClampedArray(W3*H3*4);
  for(let i=0;i<W3*H3;i++){src3[i*4]=128;src3[i*4+1]=128;src3[i*4+2]=128;src3[i*4+3]=255}
  const res=new Int32Array([0,5,1,1]); // pal has 2 entries: 5 is out of range
  const f=A.fidelity(res,src3,pal,W3,H3);
  assert.ok(Number.isNaN(f.perCell[1]),'out-of-range cell -> NaN in perCell');
  assert.strictEqual(f.bad,1,'bad counts the invalid cell');
  assert.ok(!Number.isNaN(f.perCell[0])&&!Number.isNaN(f.perCell[2])&&!Number.isNaN(f.perCell[3]),'valid cells keep their ΔE');
}

// ---- scan: configs through the real pipeline ----
// 16x16 gradient; perfect (dithered) must beat basic (nearest) on block metric
const W2=16,H2=16,src2=new Uint8ClampedArray(W2*H2*4);
for(let y=0;y<H2;y++)for(let x=0;x<W2;x++){
  const g=Math.round(255*x/(W2-1)),i=(y*W2+x)*4;
  src2[i]=g;src2[i+1]=g;src2[i+2]=g;src2[i+3]=255;
}
let prog=0;
const results=A.scan(
  [{src:src2,gridW:W2,gridH:H2,mode:'basic',maxColors:0},
   {src:src2,gridW:W2,gridH:H2,mode:'perfect',maxColors:0}],
  pal,(d,t)=>{prog=d});
assert.strictEqual(prog,2,'progress reached total');
assert.strictEqual(results.length,2,'one result per job');
for(const r of results){
  assert.ok(r.score>=0&&r.score<=100,'score in 0..100');
  assert.ok(r.colors>=1&&r.colors<=2,'colors within palette');
  assert.strictEqual(r.beads,W2*H2,'beads = cells (all opaque)');
  assert.ok(r.mean>=0&&r.p95>=r.mean-EPS,'block mean/p95 sane');
}
const perfect=results.find(r=>r.mode==='perfect'),basic=results.find(r=>r.mode==='basic');
assert.ok(perfect.score>basic.score,`dithered perfect scores above basic (${perfect.score} > ${basic.score})`);
assert.ok(perfect.mean<basic.mean,`perfect block-mean below basic (${perfect.mean.toFixed(2)} < ${basic.mean.toFixed(2)})`);
// FS dithers in linear light: on a 2-color gradient it roughly halves the
// block error vs nearest-only (auto-dither strength also tames it on flat art)
assert.ok(perfect.mean<basic.mean*0.7,`linear-light FS cuts block error ≥30% (${perfect.mean.toFixed(2)} vs ${basic.mean.toFixed(2)})`);

// ---- advise: Pareto front + knee recommendation ----
const mk=(cols,mode,score,colors,beads)=>({cols,mode,score,colors,beads,mean:1,gridW:cols,gridH:cols});
const adv=A.advise([
  mk(29,'basic',40,2,900),      // cheapest on beads — always Pareto-optimal
  mk(48,'basic',55,2,2300),
  mk(64,'medium',90,2,4100),    // knee: cheap + within 3 of the best score
  mk(96,'perfect',90,2,9200),   // same score as 64-medium but more beads -> dominated by it
  mk(128,'perfect',92,2,16300), // best score, most beads
  mk(64,'basic',88,2,4100),     // strictly dominated by 64 medium
]);
assert.ok(adv,'advise returns a plan');
// strictly dominated configs must not be on the front
assert.ok(!adv.front.some(r=>r.cols===96),'96/perfect dominated by 64/medium -> off front');
assert.ok(!adv.front.some(r=>r.mode==='basic'&&r.cols===64),'64/basic dominated -> off front');
assert.ok(adv.front.some(r=>r.cols===29),'cheapest config is on the front');
assert.strictEqual(adv.finer.cols,128,'finer = best score');
assert.strictEqual(adv.leaner.cols,29,'leaner = fewest beads');
// knee: cheapest (fewest beads) front config within 3 points of the best score
assert.strictEqual(adv.best.cols,64,'knee picks the balanced config');
assert.strictEqual(A.advise([]),null,'empty input -> null');
assert.strictEqual(A.advise(null),null,'null input -> null');
console.log('   fidelity(perCell vs block) + scan(2 modes) + advise(front/knee) - dither wins where the eye wins');

// ---- reference-scale scoring: cross-config ranking must see resolution loss ----
// Own-scale blockMean compares each config against its OWN downsampled source,
// so a 16-col grid scored even with 64 cols (detail destroyed before the
// measurement) and the knee recommendation landed on blurry configs. With the
// reference-scale fix every config is rendered up to the finest grid's
// resolution and scored there — the fine grid must now clearly win on a
// detail-rich image.
{
  const RS = require('../public/js/resample.js');
  const BR = require('../public/js/brands.js');
  const DETPAL = CM.buildPaletteCtx(BR.BYID.mard.buildPalette(96)); // 真实密度色板：量化误差不淹没分辨率差异
  const S = 64; // source 64×64: gradient + 1px dark diagonal lines (detail-rich)
  const src = new Uint8ClampedArray(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = (y * S + x) * 4;
    let r = 200 - y * 2, g = 140 + x * 1.5, b = 90;
    if (((x + y) % 7) < 1) { r = 25; g = 25; b = 35; }        // ~1px 细线
    src[i] = r; src[i + 1] = g; src[i + 2] = b; src[i + 3] = 255;
  }
  const jobs = [];
  for (const cols of [16, 64]) {
    const gsrc = RS.resampleLinear(src, S, S, cols, cols);    // app._gridPixels 同款语义
    for (const mode of ['basic', 'perfect'])
      jobs.push({ src: gsrc, gridW: cols, gridH: cols, mode, maxColors: 0, metric: null });
  }
  const rows = A.scan(jobs, DETPAL);
  const byKey = Object.fromEntries(rows.map(r => [r.cols + ':' + r.mode, r]));
  const fine = byKey['64:perfect'], coarse = byKey['16:perfect'];
  // sanity（原 |Δ|≤12 || fine>coarse 析取式近恒真——fine 大幅胜出的情形永远
  // 通过，起不到防退化作用）收紧为两条直接断言：
  // 1) 盲区在场：own-scale 上粗网格的 blockMean 不输细网格——正是 ref-scale
  //    要修的现象；若哪天 own-scale 也分得开，下面 refMean 的分离断言就 vacuous
  assert.ok(fine.mean >= coarse.mean - EPS,
    `sanity: own-scale is blind (coarse own-mean ${coarse.mean.toFixed(2)} not worse than fine ${fine.mean.toFixed(2)})`);
  // 2) 计分口径：混合网格批次里 score 必须派生自 refMean 而非自身 mean（细
  //    网格 ref==own 区分不出，钉在粗网格上才非空）
  assert.strictEqual(coarse.score, A.scoreOf(coarse.refMean),
    'sanity: mixed-grid batch scores on the reference scale');
  assert.notStrictEqual(coarse.score, A.scoreOf(coarse.mean),
    'sanity: coarse score is NOT its own-scale value (that was the blindness)');
  // …while reference-scale scoring separates them decisively
  assert.ok(fine.refMean != null && coarse.refMean != null, 'refMean present for multi-grid scans');
  assert.ok(coarse.refMean - fine.refMean >= 1.5,
    `reference scale sees the detail loss (coarse ${coarse.refMean.toFixed(2)} vs fine ${fine.refMean.toFixed(2)})`);
  assert.ok(fine.score > coarse.score + 3,
    `score separation on the reference scale (fine ${fine.score} vs coarse ${coarse.score})`);
  // the knee must no longer recommend the coarse grid on a detail-rich image
  const adv = A.advise(rows);
  assert.ok(adv.best.cols === 64, `knee picks the fine grid on detail-rich input (got ${adv.best.cols})`);
  // single-grid scan: reference degenerates to that grid — scores identical to old semantics
  const single = A.scan(jobs.slice(2), DETPAL);               // 64-col jobs only
  assert.strictEqual(single[0].refMean, undefined, 'single-grid batch keeps legacy fields');
  assert.strictEqual(single[0].score, byKey['64:perfect'].score === undefined ? -1 : Math.max(0, Math.min(100, Math.round(100 - single[0].mean * 7))),
    'single-grid score == own-scale scoreOf (bit-identical legacy semantics)');
}

// ---- knee = diminishing-returns elbow, not "within -3 of best" ----
// Reference-scale scoring opens large gaps for detail-rich images (finest
// config far above the rest); the old margin rule then degenerated to "pick
// the best scorer" = max size = max cost. The elbow over the per-column best
// chain must land where extra beads stop buying proportional score (96 here:
// real-world shape measured on a detail-rich image (reference-scale scores):
// medium-dither configs hold 44/47/53 up to 64 cols, 96-perfect ties 64-medium
// at 2.2× beads (dominated off the front), and only 128 pays the detail off
// (flat-then-jump). The curvature knee lands at 64: +300% beads to 128 buys
// +28 points — poor value; 841→4096 beads bought 44→53 with the best slope.
{
  const mk=(cols,mode,score,colors,beads)=>({cols,mode,score,colors,beads,mean:1,gridW:cols,gridH:cols});
  const adv=A.advise([
    mk(29,'medium',44,60,841),
    mk(48,'medium',47,66,2304),
    mk(64,'medium',53,70,4096),    // ← curvature knee: marginal score/bead peaks then falls
    mk(96,'perfect',53,78,9216),   // same score as 64-medium at 2.2× beads -> dominated off front
    mk(128,'perfect',81,84,16384), // flat-then-jump: detail payoff only at the finest size
  ]);
  assert.strictEqual(adv.best.cols,64,`curvature knee picks the balanced size (got ${adv.best.cols})`);
  assert.strictEqual(adv.finer.cols,128,'finer still reports the best scorer');
  assert.strictEqual(adv.leaner.cols,29,'leaner still reports the cheapest');
  // mode upgrade at the knee size: same columns, higher score wins (modes
  // trade compute, not beads)
  const adv2=A.advise([
    mk(64,'basic',44,60,4096),mk(64,'medium',48,66,4096),mk(64,'perfect',53,78,4096),
    mk(29,'basic',40,50,841),mk(128,'perfect',81,84,16384),
  ]);
  assert.strictEqual(adv2.best.mode,'perfect','at the knee size the best mode wins');
  // near-collinear front (smooth image: scores almost flat across sizes) ->
  // elbow disqualified (maxD < 0.03) -> margin fallback picks within-3 cheapest
  const adv3=A.advise([
    mk(29,'perfect',80,60,841),mk(48,'perfect',81,66,2304),
    mk(64,'perfect',81,70,4096),mk(96,'perfect',82,78,9216),mk(128,'perfect',82,84,16384),
  ]);
  assert.strictEqual(adv3.best.cols,29,'flat front: margin fallback keeps the cheap pick');
}

// ---- 拐点否决（knee veto）：曲率峰低于最优分 60% 时不采纳，回落 margin 规则 ----
// 曲率拐点只看「斜率在哪最弯」，不看绝对水平——一条「早段大涨后长尾再冲高」
// 的链上最弯的点可能只有最优分的 6 成，采纳它等于推荐明显劣质的档位
{
  const mk=(cols,mode,score,colors,beads)=>({cols,mode,score,colors,beads,mean:1,gridW:cols,gridH:cols});
  // 链：29(20) → 48(59) → 64(62) → 128(100)。曲率峰在 48（斜率骤降），但
  // 59 < 0.6×100 -> 否决；margin 规则取 score>=97 的最省者 = 128
  const adv=A.advise([
    mk(29,'medium',20,2,841),
    mk(48,'medium',59,2,2304),
    mk(64,'medium',62,2,4096),
    mk(128,'perfect',100,2,16384),
  ]);
  assert.strictEqual(adv.best.cols,128,'curvature knee below 60% of best is vetoed -> margin fallback');
  assert.strictEqual(adv.finer.cols,128,'finer still reports the best scorer');
  // 链上少于 3 个点：拐点无从谈起，同样回落 margin 规则
  const adv2=A.advise([
    mk(29,'medium',40,2,841),
    mk(128,'perfect',100,2,16384),
  ]);
  assert.strictEqual(adv2.best.cols,128,'chain shorter than 3 points: margin fallback (no elbow)');
}

// ---- 全无效配置（beads=0：全透明结果/越界索引）不得横扫 Pareto 前沿 ----
// 无效单元全部剔除后 mean 是「零单元上的空真值」，score 虚高 100——旧行为把
// 这种配置当成零豆最省点满前沿推荐。修复口径：beads==0 的配置整行丢弃，
// 全部无效时 advise 返回 null（空结果）；部分无效时无效行不得出现在 front
{
  const mk0=(cols,mode,score)=>({cols,mode,score,colors:2,beads:0,mean:0,gridW:cols,gridH:cols,bad:cols*cols});
  const mk=(cols,mode,score,colors,beads)=>({cols,mode,score,colors,beads,mean:1,gridW:cols,gridH:cols});
  assert.strictEqual(A.advise([mk0(29,'basic',100),mk0(48,'perfect',100)]),null,
    'all-invalid configs -> null (a vacuous 100 must not become the recommendation)');
  const adv=A.advise([mk(29,'basic',40,2,900),mk0(48,'perfect',100)]);
  assert.ok(adv,'partially-valid scan still advises');
  assert.ok(!adv.front.some(r=>r.beads===0),'an all-invalid config never reaches the front');
  assert.strictEqual(adv.best.cols,29,'the only measurable config is the recommendation');
  // 走真实管线的下界确认：全透明源 -> scanRow 的 beads==0（联防口径一致）
  const srcT=new Uint8ClampedArray(4*4*4); // 全 0：RGB 0,0,0 但 alpha=0（透明）
  const rT=A.scan([{src:srcT,gridW:4,gridH:4,mode:'basic',maxColors:0}],pal)[0];
  assert.strictEqual(rT.beads,0,'fully transparent source scans to beads=0');
  assert.strictEqual(A.advise([rT]),null,'its advise() answer is null');
}
