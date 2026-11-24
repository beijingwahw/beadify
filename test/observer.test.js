'use strict';
/* observer.test.js — the CSF observer model (round 31, VIS).
   Pins: the CSF gain shapes (luminance band-pass peaking ≈8 cyc/deg with
   Weber-visible DC; chromatic low-passes strictly decreasing, R–G beyond
   B–Y), the pitch→cyc/deg mapping and the critical-distance round-trip
   (gain(beadFreq(D_crit)) ≈ eps, for the FAR crossing — the luminance CSF
   rises to its peak first), the FFT (Parseval-exact on a power-of-two pad,
   impulse → flat spectrum, single-bin cosine), the visibility limits (a DC
   error survives every channel; adjacent-bead chromatic alternation dies
   with distance exactly at the critical band; image-scale errors stay
   visible at every distance — the observer hides GRAIN, not MISTAKES), and
   the pipeline error-field builder (effective-palette per-mode aware,
   sRGB-byte targets decoded to linear, empty cells zero). */
const assert = require('node:assert');
const OB = require('../public/js/observer.js');
const CM = require('../public/js/colormath.js');
const PH = require('../public/js/physical.js');
const B = require('../public/js/brands.js');

// ---- 1 · CSF gain shapes ----
{
  assert.strictEqual(OB.gainLum(0), 1, 'luminance DC pinned to 1 (Weber)');
  // argmax near 8 cyc/deg (the Mannos–Sakrison peak)
  let bf = 0, bg = 0;
  for (let f = 0.05; f <= 20; f += 0.05) { const g = OB.gainLum(f); if (g > bg) { bg = g; bf = f; } }
  assert.ok(Math.abs(bf - 8) < 0.5, 'luminance gain peaks near 8 cyc/deg, got ' + bf.toFixed(2));
  assert.ok(bg <= 1 + 1e-12, 'gains peak-normalized (≤1)');
  // band-pass: gain falls on BOTH sides of the peak
  assert.ok(OB.gainLum(30) < 0.25 && OB.gainLum(2) < 1, 'luminance band-pass shape');
  assert.ok(OB.gainLum(50) < 0.05, 'luminance near cutoff at 50 cyc/deg');
  for (const [name, g] of [['rg', OB.gainRG], ['by', OB.gainBY]]) {
    assert.strictEqual(g(0), 1, name + ' DC gain 1');
    let prev = 1;
    for (let f = 0.25; f <= 12; f += 0.25) {
      assert.ok(g(f) < prev, name + ' strictly decreasing');
      prev = g(f);
    }
  }
  assert.ok(OB.gainRG(8) < 0.11 && OB.gainRG(8) > 0.09, 'R–G gain ≈ 0.10 at 8 cyc/deg (the empirical cutoff)');
  assert.ok(OB.gainBY(8) < 0.05, 'B–Y gain below 0.05 at 8 cyc/deg (falls off earlier)');
  assert.ok(OB.gainRG(8) > OB.gainBY(8), 'R–G outlives B–Y');
  assert.throws(() => OB.beadFreqDeg(0, 100), RangeError, 'pitch must be > 0');
}

// ---- 2 · geometry: pitch/distance → cyc/deg; critical-distance round-trip ----
{
  // a 5 mm pitch at 300 mm subtends 5/300 rad per bead → (π/180)·60 cyc/deg
  assert.ok(Math.abs(OB.beadFreqDeg(5, 300) - (Math.PI / 180) * 60) < 1e-12, 'bead frequency exact');
  assert.ok(Math.abs(OB.beadFreqDeg(2.6, 300) - (Math.PI / 180) * 300 / 2.6) < 1e-12, 'mini pitch exact');
  for (const ch of ['rg', 'by', 'lum']) {
    for (const eps of [0.5, 0.1]) {
      const D = OB.criticalDistance(5, ch, eps, 0.5); // alternation fundamental
      const g = { rg: OB.gainRG, by: OB.gainBY, lum: OB.gainLum }[ch];
      const got = g(OB.beadFreqDeg(5, D) * 0.5);
      assert.ok(Math.abs(got - eps) < 1e-6, ch + ' critical round-trip at ε=' + eps + ': gain ' + got.toFixed(6));
    }
  }
  // the FAR crossing for luminance: near distances sit BELOW the peak where
  // gain dips — the first crossing would misreport; the returned distance
  // must be the large one (beyond the 8 cyc/deg peak)
  assert.ok(OB.criticalDistance(5, 'lum', 0.1, 0.5) > 5 * 1000, 'luminance critical distance is the far crossing (metres)');
  // smaller beads blend sooner: critical distance scales with pitch
  assert.ok(OB.criticalDistance(2.6, 'rg', 0.1, 0.5) < OB.criticalDistance(5, 'rg', 0.1, 0.5),
    'mini beads cross earlier');
  assert.throws(() => OB.criticalDistance(5, 'x', 0.1), RangeError, 'unknown channel loud');
  assert.throws(() => OB.criticalDistance(5, 'rg', 1.5), RangeError, 'eps out of (0,1) loud');
  assert.throws(() => OB.criticalDistance(5, 'rg', 0.1, 2), RangeError, 'cyclesPerCell > Nyquist loud');
}

// ---- 3 · FFT: Parseval, impulse, single-bin cosine ----
{
  const W = 8, H = 8, n = 8;
  // impulse of 0.1 (opponent Y = 0.1 this time — feed the raw field path)
  const imp = new Float64Array(W * H); imp[3 * W + 3] = 0.1;
  const s = OB.fft2d(imp, W, H);
  assert.strictEqual(s.n, n, 'power-of-two grid (already 8)');
  let se = 0, mn = Infinity, mx = -Infinity;
  for (let i = 0; i < n * n; i++) {
    const p = s.re[i] * s.re[i] + s.im[i] * s.im[i];
    se += p; mn = Math.min(mn, p); mx = Math.max(mx, p);
  }
  assert.ok(Math.abs(se / (n * n) - 0.01) < 1e-12, 'Parseval: Σ|X|²/n² = Σ|x|²');
  assert.ok(Math.abs(mx - mn) < 1e-9, 'impulse → FLAT spectrum');
  // single-bin cosine: integer periods on the NATURAL grid (no pad → no
  // leakage by construction; padding a non-periodic signal WOULD leak, which
  // is correct DFT behavior, not a bug)
  const W2 = 16, H2 = 16;
  const sin = new Float64Array(W2 * H2);
  for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) sin[y * W2 + x] = Math.cos(2 * Math.PI * 4 * x / W2);
  const s2 = OB.fft2d(sin, W2, H2);
  assert.strictEqual(s2.n, 16, '16×16 is its own power-of-two grid');
  let bins = 0, peak = 0;
  for (let i = 0; i < 256; i++) {
    const p = s2.re[i] * s2.re[i] + s2.im[i] * s2.im[i];
    peak = Math.max(peak, p);
  }
  for (let i = 0; i < 256; i++) {
    const p = s2.re[i] * s2.re[i] + s2.im[i] * s2.im[i];
    if (p > peak * 1e-12) bins++;
  }
  assert.ok(bins <= 32, 'cos(kx=4) energy confined to the ±kx bins across rows (got ' + bins + ')');
  // padding path: 12×4 pads to 16 (Parseval still exact on the padded grid)
  const pad = new Float64Array(12 * 4); pad[0] = 0.5;
  const s3 = OB.fft2d(pad, 12, 4);
  assert.strictEqual(s3.n, 16, '12×4 pads to 16×16');
  let se3 = 0;
  for (let i = 0; i < 256; i++) se3 += s3.re[i] * s3.re[i] + s3.im[i] * s3.im[i];
  assert.ok(Math.abs(se3 / 256 - 0.25) < 1e-12, 'Parseval exact under padding');
  assert.throws(() => OB.fft2d(new Float64Array(10), 5, 3), RangeError, 'W×H mismatch loud');
}

// ---- 4 · visibility limits: the observer hides GRAIN, not MISTAKES ----
{
  const W = 16, H = 16;
  const fill = fn => { const a = new Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) a[y * W + x] = fn(x, y); return a; };
  // (a) a uniform DC error is a Weber-visible color shift: survives everything
  const dc = fill(() => [0.05, -0.02, 0.01]);
  const vdc = OB.visibility(dc, W, H, { pitch: 5, dist: 3000 });
  assert.ok(vdc.lum.ratio > 0.99 && vdc.rg.ratio > 0.99 && vdc.by.ratio > 0.99, 'DC error fully visible in all channels');
  // (b) adjacent-column chromatic alternation: dies with distance, exactly at
  // the critical band
  const alt = fill(x => x % 2 ? [0.06, -0.06, 0] : [-0.06, 0.06, 0]);
  const near = OB.visibility(alt, W, H, { pitch: 5, dist: 300 });
  const far = OB.visibility(alt, W, H, { pitch: 5, dist: 4600 });
  assert.ok(near.rg.ratio > 0.7, 'chromatic alternation largely visible at 0.3 m (' + near.rg.ratio.toFixed(2) + ')');
  assert.ok(far.rg.ratio < 0.15, 'chromatic alternation mostly gone at 4.6 m (' + far.rg.ratio.toFixed(2) + ')');
  const Dcrit = OB.criticalDistance(5, 'rg', 0.1, 0.5);
  const atCrit = OB.visibility(alt, W, H, { pitch: 5, dist: Dcrit });
  assert.ok(Math.abs(atCrit.rg.ratio - 0.1) < 0.06,
    'at D_crit the alternation ratio lands on the ε band (' + atCrit.rg.ratio.toFixed(3) + ' vs 0.1)');
  // (c) luminance grain does NOT die at room distance — and is MOST visible
  // at intermediate distance (the band-pass CSF moving toward its peak)
  const lalt = fill(x => x % 2 ? [0.06, 0.06, 0.06] : [-0.06, -0.06, -0.06]);
  const l3 = OB.visibility(lalt, W, H, { pitch: 5, dist: 300 }).lum.ratio;
  const l23 = OB.visibility(lalt, W, H, { pitch: 5, dist: 2300 }).lum.ratio;
  assert.ok(l23 > l3, 'luminance grain MORE visible at 2.3 m than 0.3 m (approaching the CSF peak)');
  assert.ok(l23 > 0.7, 'luminance grain largely visible at room distance');
  // (d) image-scale error (one cycle ACROSS the pattern) stays visible at
  // every distance — the model must not excuse real mistakes
  const wide = fill(x => [0.05 * Math.sin(2 * Math.PI * x / W), -0.05 * Math.sin(2 * Math.PI * x / W), 0]);
  for (const D of [300, 1000, 3000, 6000]) {
    const v = OB.visibility(wide, W, H, { pitch: 5, dist: D });
    assert.ok(v.rg.ratio > 0.6, 'image-scale chromatic error stays visible at D=' + D + ' (' + v.rg.ratio.toFixed(2) + ')');
  }
  // validation + Nyquist diagnostic
  assert.throws(() => OB.visibility(fill(() => [0.1, 0, 0]), W, H, {}), RangeError, 'pitch/dist required');
  const any = OB.visibility(fill(() => [0, 0, 0]), W, H, { pitch: 5, dist: 300 });
  assert.ok(any.freqNyquistDeg > 0 && Number.isFinite(any.freqNyquistDeg), 'Nyquist diagnostic present');
  assert.ok(OB.visibility(fill(() => [[0.1]] && [0, 0, 0]), W, H, { pitch: 5, dist: 300 }).rg.rms === 0, 'zero field → zero rms');
  assert.throws(() => OB.visibility(fill(() => [NaN, 0, 0]), W, H, { pitch: 5, dist: 300 }), RangeError, 'non-finite cell loud');
  // determinism
  const a1 = OB.visibility(alt, W, H, { pitch: 5, dist: 1234 });
  const a2 = OB.visibility(alt, W, H, { pitch: 5, dist: 1234 });
  assert.deepStrictEqual(a1, a2, 'visibility deterministic');
}

// ---- 5 · errorFieldOf: pipeline integration (per-mode effective palettes) ----
{
  const mard = B.byId('mard');
  const pal = CM.buildPaletteCtx(mard.FULL.slice(0, 96).map(e => ({ hex: e.hex })));
  const eff = PH.effectiveCtx(pal, PH.params({}));
  const W = 6, H = 4;
  const result = new Int32Array(W * H);
  const src = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    result[i] = i % 96;
    src[i * 4] = 200; src[i * 4 + 1] = 128; src[i * 4 + 2] = 64; src[i * 4 + 3] = 255;
  }
  const err = OB.errorFieldOf(result, eff.LIN, src, W, H);
  assert.strictEqual(err.length, W * H);
  const s2l = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  for (let i = 0; i < W * H; i++)
    for (let c = 0; c < 3; c++)
      assert.ok(Math.abs(err[i][c] - (eff.LIN[result[i]][c] - s2l(src[i * 4 + c]))) < 1e-15,
        'cell ' + i + ' ch ' + c + ' = effective − linear target');
  // empty cells are zero, not errors
  result[0] = -1;
  const err2 = OB.errorFieldOf(result, eff.LIN, src, W, H);
  assert.deepStrictEqual(err2[0], [0, 0, 0], 'empty cell contributes zero error');
  // the per-mode calibration lineage composes: measured per table flows through
  const per = [];
  for (let i = 0; i < 96; i++) for (let c = 0; c < 3; c++) per.push(Math.round((0.62 * pal.LIN[i][c] + 0.05) * 1e4) / 1e4);
  const effPer = PH.effectiveCtx(pal, PH.params({ measured: { kc: 0.62, add: '#52514f', per } }));
  const errPer = OB.errorFieldOf(result, effPer.LIN, src, W, H);
  assert.ok(Math.abs(errPer[1][0] - (per[3] - s2l(src[4]))) < 1e-12, 'per-mode table judged verbatim');
  assert.throws(() => OB.errorFieldOf(result, eff.LIN, new Uint8ClampedArray(4), W, H), RangeError, 'short srcGrid loud');
  assert.throws(() => OB.errorFieldOf(null, eff.LIN, src, W, H), RangeError, 'missing result loud');
  // the visibility chain end-to-end on the error field
  const v = OB.visibility(errPer, W, H, { pitch: 5, dist: 1000 });
  assert.ok(v.rg.rms > 0 && v.rg.ratio >= 0 && v.rg.ratio <= 1, 'chain computes on pipeline data');
}

console.log('observer: CSF 形状/几何临界距离往返/FFT Parseval/可见度极限（藏颗粒不藏错误）/管线误差场（逐色模式兼容）');
