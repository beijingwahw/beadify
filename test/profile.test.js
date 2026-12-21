'use strict';
/* profile.test.js — the PROF measured profile (round 30).
   Pins: the full-palette characterization chart (every palette color gets a
   patch — the identifiability proposition made executable: per-color tables
   exist ONLY with full coverage, quick 6×6 swatches stay affine), the
   flat-field correction (the paper margin IS the illumination field: a 25%
   vignette photo calibrates as cleanly as a flat one, and field:false
   reproduces the round-29 bias), the tone-curve γ (a single power commutes
   through the whole anchor chain: γ0=1.12/0.88 recover EXACTLY, γ=1 stays 1
   and matches fitAffine verbatim, tone-blind fitting eats a measurable kc
   bias), the per-color table (per-pigment gains recovered where the affine
   family cannot follow, duplicates averaged, truth palette ΔE halved+), and
   physical.js PROFILE mode (per triples verbatim in LIN, digest rules,
   effectiveOf loud, wrong-palette loud, pipeline report mode/perN). */
const assert = require('node:assert');
const CM = require('../public/js/colormath.js');
const CAL = require('../public/js/calibrate.js');
const PH = require('../public/js/physical.js');
const BP = require('../public/js/pipeline.js');
const B = require('../public/js/brands.js');

const mard = B.byId('mard');
const pal = CM.buildPaletteCtx(mard.FULL.slice(0, 96).map(e => ({ hex: e.hex })));
const PAPER = 0.85;

function noiseGen(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 - 0.5; }; }

// synthetic calibration photo with the round-30 physics: per-pigment gains
// (gains[label] multiplies the bead term only), tone curve γ in the linear
// domain (decoded = (linear·field)^γ — what a phone's tone mapping does to
// the linear capture before sRGB encoding), and radial vignetting.
function synthPhoto(sw, palLin, trueP, opts) {
  const o = opts || {};
  const inner = sw.size, full = inner + 2, cell = o.cell || 12, M = o.margin || 14;
  const W = M * 2 + full * cell, H = W;
  const img = new Uint8ClampedArray(W * H * 4);
  const { kc, add, gamma, gains } = trueP, Wb = trueP.Wb || [1, 1, 1];
  const gm = gamma == null ? 1 : gamma;
  const R = o.R == null ? PAPER : o.R;
  const noise = noiseGen(o.seed || 7), amp = o.noise || 0, vig = o.vig || 0;
  const cx = W / 2, cy = H / 2, rmax = Math.hypot(cx, cy);
  const q = v => Math.max(0, Math.min(255, Math.round(CM.linearToSrgb255(Math.max(0, v)))));
  const put = (x, y, rgb) => {
    const i = (y * W + x) * 4;
    let f = 1;
    if (vig) { const r = Math.hypot(x - cx, y - cy) / rmax; f = 1 - vig * r * r; }
    for (let c = 0; c < 3; c++)
      img[i + c] = q(Math.pow(Math.min(1.2, Math.max(0, rgb[c] * f)), gm) + (amp ? amp * noise() : 0));
    img[i + 3] = 255;
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) put(x, y, [Wb[0] * R, Wb[1] * R, Wb[2] * R]);
  for (let r = 0; r < full; r++) for (let c = 0; c < full; c++) {
    const lbl = r === 0 || c === 0 || r === full - 1 || c === full - 1 ? sw.ring : sw.labels[(r - 1) * inner + (c - 1)];
    const lin = palLin[lbl], g = gains ? gains[lbl] : 1;
    for (let y = M + r * cell; y < M + (r + 1) * cell; y++)
      for (let x = M + c * cell; x < M + (c + 1) * cell; x++)
        put(x, y, [Wb[0] * (kc * g * lin[0] + add[0]), Wb[1] * (kc * g * lin[1] + add[1]), Wb[2] * (kc * g * lin[2] + add[2])]);
  }
  return { img, W, H };
}

const TRUE = { kc: 0.62, add: [0.085, 0.082, 0.078] };
const full = CAL.swatchLabels(pal, { full: true });
const quick = CAL.swatchLabels(pal, { size: 6 });

function de2000lin(a, b) {
  const l1 = [0, 0, 0], l2 = [0, 0, 0];
  CM.linearToLabInto(l1, a[0], a[1], a[2]);
  CM.linearToLabInto(l2, b[0], b[1], b[2]);
  return CM.deltaE2000(l1[0], l1[1], l1[2], l2[0], l2[1], l2[2]);
}
function meanPalDE(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += de2000lin(a[i], b[i]); return s / a.length; }

// ---- 1 · full-chart swatchLabels: the characterization target ---------------
{
  assert.strictEqual(full.size, 10, '96-color palette → ⌈√96⌉ = 10 inner');
  assert.strictEqual(full.full, 12, 'border ring adds one cell per side');
  assert.strictEqual(full.labels.length, 100, '10×10 patches (padded past 96)');
  const seen = new Set([...full.labels]);
  assert.strictEqual(seen.size, pal.LIN.length, 'EVERY palette color has a patch — the identifiability proposition');
  assert.deepStrictEqual([...CAL.swatchLabels(pal, { full: true }).labels], [...full.labels], 'deterministic');
  // grid contract: border ring, inner row-major labels
  for (let r = 0; r < full.full; r++) for (let c = 0; c < full.full; c++) {
    const border = r === 0 || c === 0 || r === full.full - 1 || c === full.full - 1;
    assert.strictEqual(full.grid[r * full.full + c],
      border ? full.ring : full.labels[(r - 1) * full.size + (c - 1)], 'full-chart grid contract');
  }
  // a 16-color palette: full chart 4×4 covers all 16 with NO padding
  const small = CM.buildPaletteCtx(
    ['#000000', '#ffffff', '#545a61', '#c7cbd0', '#d6322f', '#8e1f28', '#f0665a', '#f08a2c',
     '#d9a21b', '#f6d743', '#3a7d44', '#2f5fd6', '#7a4b32', '#e3b48c', '#eeafa9', '#5b2d8e'].map(hex => ({ hex })));
  const sf = CAL.swatchLabels(small, { full: true });
  assert.strictEqual(sf.size, 4);
  assert.strictEqual(new Set([...sf.labels]).size, 16, 'small palette: exact square, no padding');
  // quick mode regression: 36 representative picks, NOT full coverage
  assert.strictEqual(quick.labels.length, 36);
  assert.ok(new Set([...quick.labels]).size < 96, 'quick swatch does not cover the palette (affine only)');
  // loud: palettes too big for any practical chart
  const huge = [];
  for (let i = 0; i < 600; i++) huge.push({ hex: '#' + [0, 1, 2].map(() => Math.round((i * 37 % 200) + 20).toString(16).padStart(2, '0')).join('') });
  assert.throws(() => CAL.swatchLabels(CM.buildPaletteCtx(huge), { full: true }), RangeError,
    '600 colors would need 25×25 inner — loud, points at quick mode');
  // quick-mode size bounds unchanged
  assert.throws(() => CAL.swatchLabels(pal, { size: 13 }), RangeError);
}

// ---- 2 · flat field: the paper margin IS the illumination field -------------
{
  const p = synthPhoto(full, pal.LIN, TRUE, { vig: 0.25, seed: 3 });
  const aOn = CAL.analyzePhoto(p.img, p.W, p.H, full.size, full.size);
  const aOff = CAL.analyzePhoto(p.img, p.W, p.H, full.size, full.size, { field: false });
  assert.strictEqual(aOn.field.ok, true, 'vignetted photo: field fitted from the paper margin');
  assert.ok(aOn.field.range > 0.05, 'field corner swing reported (was 25% falloff)');
  assert.strictEqual(aOff.field.ok, false, 'field:false reproduces the round-29 behavior');
  // the corrected cell means sit measurably closer to the flat-field truth:
  // mean |ΔE| to the true Wb·(kc·b+add) over all inner cells
  const deOf = a => {
    let s = 0;
    for (let i = 0; i < a.cells.length; i++)
      s += de2000lin(a.cells[i], [0.62 * pal.LIN[full.labels[i]][0] + 0.085,
                                   0.62 * pal.LIN[full.labels[i]][1] + 0.082,
                                   0.62 * pal.LIN[full.labels[i]][2] + 0.078]);
    return s / a.cells.length;
  };
  const on = deOf(aOn), off = deOf(aOff);
  assert.ok(off > 0.6, 'uncorrected vignetting leaves a visible cell bias (' + off.toFixed(2) + ' ΔE)');
  assert.ok(on < off / 2, 'flat-field correction at least halves it (' + on.toFixed(2) + ' vs ' + off.toFixed(2) + ' ΔE)');
  // uniform photo: field engages but is ≈ identity (round-29 regression)
  const u = synthPhoto(full, pal.LIN, TRUE);
  const au = CAL.analyzePhoto(u.img, u.W, u.H, full.size, full.size);
  assert.strictEqual(au.field.ok, true);
  assert.ok(au.field.range < 0.02, 'uniform light → field ≈ identity');
  for (let i = 0; i < au.cells.length; i++)
    for (let c = 0; c < 3; c++)
      assert.ok(Math.abs(au.cells[i][c] - (0.62 * pal.LIN[full.labels[i]][c] + TRUE.add[c])) < 0.01,
        'uniform photo cell means still exact with field on');
}

// ---- 3 · tone curve γ: one power, measured from the swatch itself ------------
{
  // γ0 = 1.12: fitProfile recovers γ̂ and the affine pair stays exact
  for (const g0 of [1.12, 0.88]) {
    const p = synthPhoto(full, pal.LIN, { ...TRUE, gamma: g0 }, { seed: 7 });
    const f = CAL.calibratePhoto(p.img, p.W, p.H, { labels: full.labels, size: full.size }, pal.LIN,
      { refLin: [PAPER, PAPER, PAPER] });
    assert.ok(Math.abs(f.gamma - g0) < 0.01, 'γ̂ ' + f.gamma.toFixed(3) + ' ≈ γ0 ' + g0);
    assert.ok(Math.abs(f.kc - TRUE.kc) < 0.01, 'kc recovered THROUGH the tone curve');
  }
  // γ = 1 truth: γ̂ stays 1 and the fit equals tone-blind fitAffine verbatim
  const p1 = synthPhoto(full, pal.LIN, TRUE, { seed: 5 });
  const f1 = CAL.calibratePhoto(p1.img, p1.W, p1.H, { labels: full.labels, size: full.size }, pal.LIN,
    { refLin: [PAPER, PAPER, PAPER] });
  assert.ok(Math.abs(f1.gamma - 1) < 0.01, 'flat tone → γ̂ ≈ 1');
  const a1 = CAL.analyzePhoto(p1.img, p1.W, p1.H, full.size, full.size);
  const beadsLin = [...full.labels].map(i => pal.LIN[i]);
  const fa = CAL.fitAffine(a1.cells, beadsLin, { refLin: [PAPER, PAPER, PAPER], paperLin: a1.paper });
  assert.ok(Math.abs(fa.kc - f1.kc) < 1e-9, 'γ̂=1 profile ≡ tone-blind fitAffine (kc)');
  assert.deepStrictEqual(f1.add.map(v => Math.round(v * 1e9)), fa.add.map(v => Math.round(v * 1e9)),
    'γ̂=1 profile ≡ fitAffine (add)');
  // the boundary made visible: tone-blind fitting on a γ0=1.12 photo eats a
  // measurable kc bias — the OLD behavior, now quantified and closed
  const p2 = synthPhoto(full, pal.LIN, { ...TRUE, gamma: 1.12 }, { seed: 7 });
  const a2 = CAL.analyzePhoto(p2.img, p2.W, p2.H, full.size, full.size);
  let threw = null;
  try { CAL.fitAffine(a2.cells, beadsLin, { refLin: [PAPER, PAPER, PAPER], paperLin: a2.paper }); }
  catch (e) { threw = e; }
  if (!threw) {
    // if the bounds happen to admit it, the bias must still be visible
    const fb = CAL.fitAffine(a2.cells, beadsLin, { refLin: [PAPER, PAPER, PAPER], paperLin: a2.paper });
    assert.ok(Math.abs(fb.kc - TRUE.kc) > 0.005, 'tone-blind fit eats a kc bias (' + fb.kc.toFixed(3) + ' vs 0.620)');
  }
  // identifiability theorem still throws verbatim through fitProfile (γ=1
  // evaluated FIRST, its loud error not swallowed as a rejected candidate)
  assert.throws(() => CAL.fitProfile(a1.cells, beadsLin, { paperLin: a1.paper }), RangeError,
    'anchor-free profile rejected with the theorem');
  assert.throws(() => CAL.fitProfile(a1.cells, beadsLin.slice(0, 5), { refLin: [PAPER, PAPER, PAPER], paperLin: a1.paper }),
    RangeError, 'count mismatch surfaces verbatim');
}

// ---- 4 · per-color table: pigment physics the affine family cannot express ---
{
  const gains = new Float64Array(pal.LIN.length);
  const rng = noiseGen(42);
  for (let i = 0; i < gains.length; i++) gains[i] = 1 + 0.06 * rng() * 2; // ±6% per pigment
  const p = synthPhoto(full, pal.LIN, { ...TRUE, gains }, { noise: 0.005, seed: 9 });
  const f = CAL.calibratePhoto(p.img, p.W, p.H, { labels: full.labels, size: full.size }, pal.LIN,
    { refLin: [PAPER, PAPER, PAPER] });
  assert.strictEqual(f.perN, 96, 'full chart → per-color table measured');
  assert.strictEqual(f.per.length, 96 * 3, 'flat [r,g,b]×96 table');
  assert.ok(f.perMeanDE > 0.2, 'per-color deviations from the affine null reported (mean ' + f.perMeanDE.toFixed(2) + ' ΔE)');
  assert.ok(f.perMaxDE >= f.perMeanDE, 'max ≥ mean deviation');
  // headline: the measured per palette approximates the TRUE effective
  // palette strictly better than the affine fit can
  const truthEff = pal.LIN.map((t, i) => [0.62 * gains[i] * t[0] + 0.085, 0.62 * gains[i] * t[1] + 0.082, 0.62 * gains[i] * t[2] + 0.078]);
  const affEff = pal.LIN.map(t => [f.kc * t[0] + f.add[0], f.kc * t[1] + f.add[1], f.kc * t[2] + f.add[2]]);
  const perEff = [];
  for (let i = 0; i < 96; i++) perEff.push([f.per[i * 3], f.per[i * 3 + 1], f.per[i * 3 + 2]]);
  const dAff = meanPalDE(affEff, truthEff), dPer = meanPalDE(perEff, truthEff);
  assert.ok(dPer < dAff / 1.6, 'per-color beats the affine family on per-pigment truth (' + dPer.toFixed(3) + ' vs ' + dAff.toFixed(3) + ' ΔE)');
  // affine truth (no pigment spread): per ≈ affine (the null sits inside)
  const p0 = synthPhoto(full, pal.LIN, TRUE, { seed: 5 });
  const f0 = CAL.calibratePhoto(p0.img, p0.W, p0.H, { labels: full.labels, size: full.size }, pal.LIN,
    { refLin: [PAPER, PAPER, PAPER] });
  assert.ok(f0.perMeanDE < 0.35, 'affine truth: per table agrees with the affine null (' + f0.perMeanDE.toFixed(2) + ' ΔE)');
  // quick swatch: NO per table (the proposition — unmeasured colors are
  // unmeasurable, no interpolation is offered)
  const pq = synthPhoto(quick, pal.LIN, TRUE);
  const fq = CAL.calibratePhoto(pq.img, pq.W, pq.H, { labels: quick.labels, size: quick.size }, pal.LIN,
    { refLin: [PAPER, PAPER, PAPER] });
  assert.strictEqual(fq.per, null, 'quick swatch → per stays null');
  assert.strictEqual(fq.perN, 0);
  // padded chart (n=101 → 11×11=121 cells, 20 duplicates): duplicates average,
  // every color still covered, table length exact
  const pal101 = CM.buildPaletteCtx(mard.FULL.slice(0, 101).map(e => ({ hex: e.hex })));
  const sw101 = CAL.swatchLabels(pal101, { full: true });
  assert.strictEqual(sw101.size, 11);
  assert.strictEqual(new Set([...sw101.labels]).size, 101, 'padded chart covers every color');
  const p101 = synthPhoto(sw101, pal101.LIN, { kc: 0.6, add: [0.08, 0.08, 0.08] }, { seed: 4 });
  const f101 = CAL.calibratePhoto(p101.img, p101.W, p101.H, { labels: sw101.labels, size: sw101.size }, pal101.LIN,
    { refLin: [PAPER, PAPER, PAPER] });
  assert.strictEqual(f101.perN, 101, 'padded chart: per table complete (duplicates averaged)');
}

// ---- 5 · physical.js PROFILE mode: per triples verbatim + digest discipline --
{
  const kc = 0.62, addHex = '#52514f';
  const per = [];
  for (let i = 0; i < 96; i++)
    for (let c = 0; c < 3; c++) per.push(Math.round((kc * pal.LIN[i][c] + 0.05) * 1e4) / 1e4);
  const p = PH.params({ measured: { kc, add: addHex, per } });
  assert.strictEqual(p.measured.per.length, 288, 'per attached');
  const eff = PH.effectiveCtx(pal, p);
  for (let i = 0; i < 96; i++)
    for (let c = 0; c < 3; c++)
      assert.ok(eff.LIN[i][c] === per[i * 3 + c], 'LIN[i] is the measured triple VERBATIM at ' + i + ',' + c);
  // digest: the per table IS the transform — affine null differences must
  // share, different tables must separate
  assert.strictEqual(PH.digest(p), PH.digest(PH.params({ measured: { kc: 0.5, add: '#123456', per } })),
    'digest ignores the affine null in per mode');
  assert.notStrictEqual(PH.digest(p), PH.digest(PH.params({ measured: { kc, add: addHex, per: per.map(v => v + 0.01) } })),
    'digest separates different per tables');
  assert.notStrictEqual(PH.digest(p), PH.digest(PH.params({ measured: { kc, add: addHex } })),
    'per digest separates from affine digest');
  // loud validation
  assert.throws(() => PH.params({ measured: { kc, add: addHex, per: [0.1, 0.2] } }), RangeError, 'short per');
  assert.throws(() => PH.params({ measured: { kc, add: addHex, per: [-0.1, 0.2, 0.3, 0, 0, 0, 0, 0, 0] } }), RangeError, 'negative per');
  assert.throws(() => PH.params({ measured: { kc, add: addHex, per: 'abc' } }), RangeError, 'non-array per');
  assert.throws(() => PH.effectiveOf('#ffffff', p), RangeError, 'single-hex effective color is meaningless in per mode — loud');
  const pal48 = CM.buildPaletteCtx(mard.FULL.slice(0, 48).map(e => ({ hex: e.hex })));
  assert.throws(() => PH.effectiveCtx(pal48, p), RangeError, 'per table vs palette mismatch loud');
  assert.ok(Number.isFinite(PH.biasOf(pal, p).de), 'biasOf works in per mode');
  assert.strictEqual(PH.digest(PH.params({ measured: JSON.parse(JSON.stringify({ kc, add: addHex, per })) })),
    PH.digest(p), 'per is structured-clone safe');
  // pipeline: per runs, report carries mode/perN, LUT/cache behavior mirrors
  const W = 32, H = 32, src = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    src[i] = 150 + Math.round(60 * Math.sin(x / 4)); src[i + 1] = 120; src[i + 2] = 170; src[i + 3] = 255;
  }
  const cache = {};
  const run = phys => BP.process({ src, gridW: W, gridH: H, mode: 'perfect', maxColors: 0, pal,
    metric: 'de2000', dither: 'fs', phys, lutCache: cache, lutKey: 'k' });
  const rPer = run({ measured: { kc, add: addHex, per } });
  assert.strictEqual(rPer.phys.measured.mode, 'per', 'report carries mode per');
  assert.strictEqual(rPer.phys.measured.perN, 96, 'report carries perN');
  const rAff = run({ measured: { kc, add: addHex } });
  assert.strictEqual(rAff.phys.measured.mode, 'affine', 'affine report mode');
  assert.strictEqual(rAff.phys.measured.perN, 0);
  assert.notDeepStrictEqual(Array.from(rPer.result), Array.from(rAff.result), 'per-mode matching differs from affine');
  const rPer2 = run({ measured: { kc, add: addHex, per } });
  assert.deepStrictEqual(Array.from(rPer.result), Array.from(rPer2.result), 'per-mode runs deterministic');
  assert.notDeepStrictEqual(Array.from(rPer.result), Array.from(run(true).result), 'per-mode ≠ nominal preset');
}

// ---- 6 · end-to-end: worst case (tone + vignette + pigment + noise + WB) -----
{
  const gains = new Float64Array(pal.LIN.length);
  const rng = noiseGen(11);
  for (let i = 0; i < gains.length; i++) gains[i] = 1 + 0.04 * rng() * 2;
  const p = synthPhoto(full, pal.LIN,
    { kc: 0.58, add: [0.09, 0.085, 0.08], gamma: 1.12, gains, Wb: [1.15, 1, 0.85] },
    { vig: 0.2, noise: 0.008, seed: 13 });
  // 90°-rotated photo: orientation search on the full chart
  const rot = new Uint8ClampedArray(p.img.length);
  for (let y = 0; y < p.H; y++) for (let x = 0; x < p.W; x++) {
    const s = (y * p.W + x) * 4, d = (x * p.H + (p.H - 1 - y)) * 4;
    rot[d] = p.img[s]; rot[d + 1] = p.img[s + 1]; rot[d + 2] = p.img[s + 2]; rot[d + 3] = p.img[s + 3];
  }
  const f = CAL.calibratePhoto(rot, p.W, p.H, { labels: full.labels, size: full.size }, pal.LIN,
    { refLin: [PAPER, PAPER, PAPER] });
  assert.ok(Math.abs(f.gamma - 1.12) < 0.02, 'combined worst case: γ̂ ' + f.gamma.toFixed(3));
  assert.ok(Math.abs(f.kc - 0.58) < 0.015, 'kc through γ+vignette+noise');
  assert.strictEqual(f.perN, 96, 'per table complete');
  assert.ok(f.field.ok, 'field measured and corrected');
  // the palette-level headline: per-mode ΔE vs truth, affine-mode ΔE vs truth
  const truthEff = pal.LIN.map((t, i) => [0.58 * gains[i] * t[0] + 0.09, 0.58 * gains[i] * t[1] + 0.085, 0.58 * gains[i] * t[2] + 0.08]);
  const perEff = [];
  for (let i = 0; i < 96; i++) perEff.push([f.per[i * 3], f.per[i * 3 + 1], f.per[i * 3 + 2]]);
  const dPer = meanPalDE(perEff, truthEff);
  const affEff = pal.LIN.map(t => [f.kc * t[0] + f.add[0], f.kc * t[1] + f.add[1], f.kc * t[2] + f.add[2]]);
  const dAff = meanPalDE(affEff, truthEff);
  const dNone = meanPalDE(pal.LIN, truthEff);
  assert.ok(dPer < dAff, 'per beats affine end-to-end (' + dPer.toFixed(2) + ' < ' + dAff.toFixed(2) + ')');
  assert.ok(dAff < dNone, 'calibrated affine beats no-compensation (' + dAff.toFixed(2) + ' < ' + dNone.toFixed(2) + ')');
  // the bench-§3 headline case: HUE-FAMILY correlated pigment physics (each
  // hue sector's pigment family shares a transparency) — the affine family
  // cannot express it at all; the per table follows it
  {
    const rf = noiseGen(9); // ONE generator: consecutive small LCG seeds are
    // first-output-correlated (Δseed·1664525/2³² ≈ 0.0004) and would collapse
    // all six families into one global scale that kc absorbs exactly
    const fam = [0, 1, 2, 3, 4, 5].map(() => 1 + 0.2 * rf()); // ±10% families
    const hg = new Float64Array(pal.LIN.length);
    for (let i = 0; i < hg.length; i++) {
      const h = Math.atan2(pal.LAB[i * 3 + 2], pal.LAB[i * 3 + 1]);
      hg[i] = fam[Math.floor((((h * 180 / Math.PI) + 360) % 360) / 60) % 6];
    }
    const ph = synthPhoto(full, pal.LIN, { kc: 0.62, add: [0.085, 0.082, 0.078], gains: hg }, { noise: 0.005, seed: 6 });
    const fh = CAL.calibratePhoto(ph.img, ph.W, ph.H, { labels: full.labels, size: full.size }, pal.LIN,
      { refLin: [PAPER, PAPER, PAPER] });
    const truthH = pal.LIN.map((t, i) => [0.62 * hg[i] * t[0] + 0.085, 0.62 * hg[i] * t[1] + 0.082, 0.62 * hg[i] * t[2] + 0.078]);
    const affH = pal.LIN.map(t => [fh.kc * t[0] + fh.add[0], fh.kc * t[1] + fh.add[1], fh.kc * t[2] + fh.add[2]]);
    const perH = [];
    for (let i = 0; i < 96; i++) perH.push([fh.per[i * 3], fh.per[i * 3 + 1], fh.per[i * 3 + 2]]);
    const dAffH = meanPalDE(affH, truthH), dPerH = meanPalDE(perH, truthH);
    assert.ok(dAffH > 1.5, 'hue-family physics visibly beyond the affine family (' + dAffH.toFixed(2) + ' ΔE)');
    assert.ok(dPerH < dAffH / 1.5, 'per table follows pigment families (' + dPerH.toFixed(2) + ' vs ' + dAffH.toFixed(2) + ')');
    assert.ok(fh.perMeanDE > 1, 'the fit itself reports the per-vs-affine split (' + fh.perMeanDE.toFixed(2) + ' ΔE)');
  }
}

console.log('profile: 全色标定图（可辨识性命题）/ 纸边平场校正 / 色调 γ 实测 / 逐色表恢复 / PROFILE 模式管线 / 最坏情形端到端');
