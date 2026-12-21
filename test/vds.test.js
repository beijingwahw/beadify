'use strict';
/* vds.test.js — B4 VDS, the viewing-distance solver (round 32).
   Pins: the exact O(1) swap algebra (the bookkeeping accumulator equals a
   FULL observer.visibility() recompute of the final grid to FFT precision,
   at near/mid/far/extreme geometries), strict monotonicity (hist never
   rises; final ≤ entry), determinism from the seed alone, input immutability,
   the far-field MEAN-matching theorem (a flat target under a 2-color palette
   gets its opponent means driven to one-bead granularity), the DISTANCE
   PHENOMENON (an exact-mean checkerboard is already optimal at far view —
   zero improving swaps — while near view dissolves it into the exact local
   color: same seed, same palette, the observer's optimum itself moves with
   D), empty-cell/label discipline, budget respect, and the loud-error
   contract. The complex-FFT primitives VDS is built on are pinned here too
   (roundtrip, complex Parseval, n=1 edge — observer.js owns the code, this
   suite owns the consumer's view of it). */
const assert = require('node:assert');
const CM = require('../public/js/colormath.js');
const OB = require('../public/js/observer.js');
const S = require('../public/js/solver.js');
const V = require('../public/js/vds.js');

// ---- shared fixtures --------------------------------------------------------
// 8-color palette (same set as solver.test.js) for the generic-exactness runs
const pal = CM.buildPaletteCtx(['#000000','#ffffff','#808080','#d6322f','#f08a2c','#f6d743','#3a7d44','#2f5fd6'].map(hex=>({hex})));
function gradientSrc(W, H) {
  const src = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    src[i] = Math.round(255 * x / (W - 1)); src[i + 1] = Math.round(255 * y / (H - 1)); src[i + 2] = 128; src[i + 3] = 255;
  }
  return src;
}
function nearestSeed(src, W, H, k) {
  const P = S.prepare(src, pal, W, H, k);
  const labels = new Int32Array(W * H);
  for (let i = 0; i < W * H; i++) labels[i] = P.cand[i * P.kk];
  return labels;
}
// observer-truth: Σ vrms² of a result grid, via the PUBLIC judge path
const visSum = (res, W, H, src, pitch, dist, LIN) => {
  const err = OB.errorFieldOf(res, LIN || pal.LIN, src, W, H);
  const v = OB.visibility(err, W, H, { pitch, dist });
  return v.lum.vrms * v.lum.vrms + v.rg.vrms * v.rg.vrms + v.by.vrms * v.by.vrms;
};

// ---- 0 · the complex-FFT primitives VDS stands on ---------------------------
{
  const n = 8;
  const re = new Float64Array(n * n), im = new Float64Array(n * n);
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  let eIn = 0;
  for (let i = 0; i < n * n; i++) { re[i] = rnd() - 0.5; im[i] = rnd() - 0.5; eIn += re[i] * re[i] + im[i] * im[i]; }
  const r2 = new Float64Array(re), i2 = new Float64Array(im);
  OB.fft2dC(re, im, n); OB.ifft2dC(re, im, n);
  let worst = 0;
  for (let i = 0; i < n * n; i++) worst = Math.max(worst, Math.abs(re[i] - r2[i]), Math.abs(im[i] - i2[i]));
  assert.ok(worst < 1e-12, 'fft2dC∘ifft2dC is the identity, max|diff|=' + worst);
  // complex Parseval: Σ|X|²/n² = Σ|x|²
  OB.fft2dC(re, im, n); // re/im now hold the forward spectrum of the round-trip input
  let eX = 0;
  for (let i = 0; i < n * n; i++) eX += re[i] * re[i] + im[i] * im[i];
  assert.ok(Math.abs(eX / (n * n) - eIn) < 1e-12 * eIn, 'complex Parseval holds');
  // the n=1 edge (a 1×1 grid): transforms are the identity, no throw
  const o = new Float64Array([3.25]), z = new Float64Array([0]);
  OB.fft2dC(o, z, 1); OB.ifft2dC(o, z, 1);
  assert.ok(Math.abs(o[0] - 3.25) < 1e-15 && z[0] === 0, 'n=1 is the identity');
  assert.throws(() => OB.fft2dC(new Float64Array(8), new Float64Array(8), 3), RangeError, 'non power-of-two loud');
}

// ---- 1 · exact swap algebra: bookkeeping ≡ full recompute -------------------
{
  const W = 32, H = 24, src = gradientSrc(W, H), seed = nearestSeed(src, W, H, 8);
  for (const [pitch, dist] of [[5, 300], [5, 1000], [5, 4600], [5, 50000]]) {
    const r = V.vdsSolve(seed, src, pal, W, H, { pitch, dist, rounds: 2, track: true });
    const trueBefore = visSum(seed, W, H, src, pitch, dist);
    const trueAfter = visSum(r.result, W, H, src, pitch, dist);
    assert.ok(Math.abs(r.energy.before.total - trueBefore) <= 1e-12 * trueBefore,
      `before equals the public judge (D=${dist}): ${r.energy.before.total} vs ${trueBefore}`);
    assert.ok(Math.abs(r.energy.after.total - trueAfter) <= 1e-12 * trueAfter,
      `after equals the public judge (D=${dist}): ${r.energy.after.total} vs ${trueAfter}`);
    assert.ok(Math.abs(r.energy.book - trueAfter) <= 1e-12 * trueAfter,
      `the O(1) swap bookkeeping equals the full FFT recompute (D=${dist}): ${r.energy.book} vs ${trueAfter}`);
    assert.ok(r.energy.after.total <= r.energy.before.total + 1e-15 * r.energy.before.total,
      'the observer energy never rises (D=' + dist + ')');
    for (let i = 1; i < r.energy.hist.length; i++)
      assert.ok(r.energy.hist[i] <= r.energy.hist[i - 1] + 1e-18, 'per-round hist monotone');
    assert.ok(r.swaps > 0, 'improving swaps were found (D=' + dist + ')');
    assert.ok(r.energy.after.total < r.energy.before.total, 'energy strictly fell (D=' + dist + ')');
  }
  // per-channel before values also match the judge
  const r = V.vdsSolve(seed, src, pal, W, H, { pitch: 5, dist: 1000, rounds: 1 });
  const err = OB.errorFieldOf(seed, pal.LIN, src, W, H);
  const v = OB.visibility(err, W, H, { pitch: 5, dist: 1000 });
  for (const [name, key] of [['lum', 'lum'], ['rg', 'rg'], ['by', 'by']])
    assert.ok(Math.abs(r.energy.before.ch[name] - v[key].vrms * v[key].vrms) <= 1e-12 * v[key].vrms * v[key].vrms,
      'per-channel before matches (' + name + ')');
}

// ---- 2 · determinism + immutability -----------------------------------------
{
  const W = 24, H = 16, src = gradientSrc(W, H), seed = nearestSeed(src, W, H, 8);
  const seedCopy = Int32Array.from(seed);
  const a = V.vdsSolve(seed, src, pal, W, H, { pitch: 5, dist: 1000, rounds: 2 });
  const b = V.vdsSolve(seed, src, pal, W, H, { pitch: 5, dist: 1000, rounds: 2 });
  assert.deepStrictEqual(Array.from(a.result), Array.from(b.result), 'same seed → bit-identical grid');
  assert.strictEqual(a.swaps, b.swaps, 'same seed → same swap count');
  assert.deepStrictEqual(Array.from(seed), Array.from(seedCopy), 'input result never mutated');
  // different seed may take a different path (not pinned — determinism is per-seed)
}

// ---- 3 · far-field mean matching (the D→∞ theorem in reachable form) -------
// flat gray target, palette {black, white}, all-black seed: at extreme
// distance the CSF is DC-only, so the observer optimum IS the mean — VDS must
// drive the opponent means to one-bead granularity (each flip moves a mean by
// |δ|/WH; greedy coordinate descent cannot beat that quantum).
{
  const W = 20, H = 10;
  const src = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) { src[i * 4] = 77; src[i * 4 + 1] = 77; src[i * 4 + 2] = 77; src[i * 4 + 3] = 255; }
  const t = CM.SRGB_LIN_LUT[77];
  const LIN = [[0, 0, 0], [1, 1, 1]];
  const lab = [0, 0, 0];
  const LAB = new Float64Array(6), RGB = [[0, 0, 0], [255, 255, 255]];
  for (let c = 0; c < 2; c++) { CM.linearToLabInto(lab, LIN[c][0], LIN[c][1], LIN[c][2]); LAB[c * 3] = lab[0]; LAB[c * 3 + 1] = lab[1]; LAB[c * 3 + 2] = lab[2]; }
  const palBW = { LAB, RGB, LIN, C: [0, 0] };
  const labels = new Int32Array(W * H); // all black
  const r = V.vdsSolve(labels, src, palBW, W, H, { pitch: 5, dist: 50000, rounds: 2 });
  let white = 0;
  for (let i = 0; i < W * H; i++) if (r.result[i] === 1) white++;
  const meanAfter = (white - t * W * H) / (W * H); // mean(y err) in linear units
  assert.ok(Math.abs(meanAfter) <= 1.5 / (W * H), 'far field drives the mean to one-bead granularity: |Δmean|=' + Math.abs(meanAfter).toExponential(2));
  assert.ok(white > 0, 'some cells flipped toward the mean (' + white + '/' + W * H + ')');
  assert.ok(r.energy.after.total < r.energy.before.total, 'energy fell');
  // and the bookkeeping still equals the judge here
  const truth = visSum(r.result, W, H, src, 5, 50000, LIN);
  assert.ok(Math.abs(r.energy.after.total - truth) <= 1e-12 * truth, 'far-field bookkeeping ≡ judge');
}

// ---- 4 · the distance phenomenon: the OPTIMUM itself moves with D ----------
// hand-built 3-color palette in EXACT linear arithmetic: A = t−.05, B = t+.05,
// M = t (t = the target's decoded linear value), so the A/B checkerboard has
// EXACTLY zero opponent mean error. Far view: that mean is everything → the
// checkerboard already sits at the observer's floor → no improving swap.
// Near view: the alternation is (partly) visible → VDS dissolves most of it
// into M — the SAME seed/palette, two distances, two different optima.
{
  const W = 24, H = 16;
  const src = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) { src[i * 4] = 127; src[i * 4 + 1] = 127; src[i * 4 + 2] = 127; src[i * 4 + 3] = 255; }
  const t = CM.SRGB_LIN_LUT[127];
  const LIN = [[t - 0.05, t - 0.05, t - 0.05], [t + 0.05, t + 0.05, t + 0.05], [t, t, t]];
  const lab = [0, 0, 0];
  const LAB = new Float64Array(9), RGB = new Array(3), C = new Float64Array(3);
  for (let c = 0; c < 3; c++) {
    CM.linearToLabInto(lab, LIN[c][0], LIN[c][1], LIN[c][2]);
    LAB[c * 3] = lab[0]; LAB[c * 3 + 1] = lab[1]; LAB[c * 3 + 2] = lab[2];
    RGB[c] = [CM.linearToSrgb255(LIN[c][0]), CM.linearToSrgb255(LIN[c][1]), CM.linearToSrgb255(LIN[c][2])];
    C[c] = 0;
  }
  const palABM = { LAB, RGB, LIN, C };
  const checker = new Int32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) checker[y * W + x] = (x + y) & 1; // A/B alternation
  // FAR: mean-exact → the floor is reached; strictly no swap improves (any
  // single flip breaks the mean). Ties aside, VDS must accept nothing.
  const far = V.vdsSolve(checker, src, palABM, W, H, { pitch: 5, dist: 50000, rounds: 2 });
  assert.strictEqual(far.swaps, 0, 'far view: the mean-exact checkerboard is already optimal — 0 swaps');
  assert.ok(far.energy.after.total <= far.energy.before.total + 1e-18, 'far view energy held at its floor');
  // NEAR: the alternation is inside the passbands → VDS dissolves MOST of the
  // checkerboard into M (strictly falling energy, ≥90% observer-energy cut)
  // — but NOT all of it: adjacent ±error pairs are a true single-swap local
  // minimum (flipping one of two neighbours pushes error into the CSF's
  // sensitive mid band; the kernel's unit-lag value h(1)>k0/2 freezes the
  // pair). This is exactly why DBS-classic adds PAIR moves; VDS documents the
  // boundary instead of hiding it. Chroma stays identically 0 (all-gray
  // palette): luminance is never bought with invented chroma error.
  const near = V.vdsSolve(checker, src, palABM, W, H, { pitch: 5, dist: 300, rounds: 2 });
  let m = 0;
  for (let i = 0; i < W * H; i++) if (near.result[i] === 2) m++;
  assert.ok(m > W * H * 0.5, 'near view dissolves most of the checkerboard (' + m + '/' + W * H + ' → M)');
  assert.ok(m < W * H, '…but not all: the single-swap local minimum is real (' + (W * H - m) + ' grain cells survive)');
  assert.ok(near.energy.after.total < near.energy.before.total * 0.1, 'near view cuts the observer energy ≥90% (got ' +
    (100 * (1 - near.energy.after.total / near.energy.before.total)).toFixed(1) + '%)');
  const errB = OB.errorFieldOf(checker, LIN, src, W, H), errA = OB.errorFieldOf(near.result, LIN, src, W, H);
  const vB = OB.visibility(errB, W, H, { pitch: 5, dist: 300 }), vA = OB.visibility(errA, W, H, { pitch: 5, dist: 300 });
  assert.strictEqual(vB.rg.vrms, 0, 'chroma error starts at exactly 0 (all-gray arithmetic)');
  assert.strictEqual(vA.rg.vrms, 0, 'chroma stays exactly 0 — luminance never bought with chroma');
  assert.strictEqual(vA.by.vrms, 0, 'B–Y stays exactly 0');
}

// ---- 5 · empty-cell / negative-label discipline ------------------------------
{
  const W = 16, H = 12, src = gradientSrc(W, H);
  // punch alpha holes + set their labels to −1 (and one valid-cell −1)
  for (let i = 0; i < W * H; i += 7) src[i * 4 + 3] = 0;
  const seed = nearestSeed(gradientSrc(W, H), W, H, 8); // built pre-punch, still index-valid
  for (let i = 0; i < W * H; i++) if (src[i * 4 + 3] < 128) seed[i] = -1;
  seed[3] = -1; // a valid cell with no bead stays empty too
  const r = V.vdsSolve(seed, src, pal, W, H, { pitch: 5, dist: 1000, rounds: 1 });
  for (let i = 0; i < W * H; i++)
    if (seed[i] === -1) assert.strictEqual(r.result[i], -1, 'empty cells are never filled (' + i + ')');
  // zero-error discipline: empty cells contribute nothing (observer contract)
  const truth = visSum(r.result, W, H, src, 5, 1000);
  assert.ok(Math.abs(r.energy.after.total - truth) <= 1e-12 * truth, 'empty-cell bookkeeping ≡ judge');
}

// ---- 6 · budget + loud errors ------------------------------------------------
{
  const W = 24, H = 16, src = gradientSrc(W, H), seed = nearestSeed(src, W, H, 8);
  const r = V.vdsSolve(seed, src, pal, W, H, { pitch: 5, dist: 1000, rounds: 3, budget: 5 });
  assert.strictEqual(r.swaps, 5, 'budget caps accepted swaps exactly');
  assert.ok(r.energy.after.total < r.energy.before.total, 'budgeted run still descends');
  assert.throws(() => V.vdsSolve(seed, src, pal, W, H, { pitch: 0, dist: 1000 }), RangeError, 'pitch 0 loud');
  assert.throws(() => V.vdsSolve(seed, src, pal, W, H, { pitch: 5, dist: -1 }), RangeError, 'negative distance loud');
  assert.throws(() => V.vdsSolve(new Int32Array(5), src, pal, W, H, { pitch: 5, dist: 1000 }), RangeError, 'result W×H mismatch loud');
  assert.throws(() => V.vdsSolve(seed, new Uint8ClampedArray(3), pal, W, H, { pitch: 5, dist: 1000 }), RangeError, 'short src loud');
  assert.throws(() => V.vdsSolve(seed, src, { LAB: pal.LAB, RGB: pal.RGB }, W, H, { pitch: 5, dist: 1000 }), RangeError, 'palette without .LIN loud');
  assert.throws(() => V.vdsSolve(new Int32Array(W * H), src, pal, 2048, 1, { pitch: 5, dist: 1000 }), RangeError, 'grid beyond the solver FFT cap loud');
  const noPal = { LAB: pal.LAB, RGB: pal.RGB, LIN: [[0, 0], [1, 1, 1]] };
  assert.throws(() => V.vdsSolve(seed, src, noPal, W, H, { pitch: 5, dist: 1000 }), RangeError, 'malformed LIN triple loud');
}

console.log('vds: O(1) 换珠代数≡全量重算（1e-12）/单调/确定性/远场均值定理/距离现象（同一种子远场0换珠近场溶解）/空格纪律/预算与响亮报错');
