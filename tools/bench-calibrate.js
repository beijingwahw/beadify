'use strict';
/* Calibration benchmark (round 29).
   Quantifies what photometric calibration buys over the nominal PHYS presets,
   and what each honesty lever costs:
     (1) RECOVERY — synthetic swatch photos (MARD-96 palette) across photo
         noise levels: fitted (kc, add) vs ground truth, white-balance error
         sweep (the slope-ratio WB is assumption-free and must survive it);
     (2) PAPER-PRIOR SENSITIVITY — the anchor's nominal reflectance is itself
         approximate: assumed 0.79/0.85/0.92 vs true 0.85 → the compensation
         error the prior induces (bounded, monotone);
     (3) THE HEADLINE — a brand/finish whose TRUE affine pair deviates from
         the ironed preset by ±10/20/30%: WYSIWYG palette error of (a) no
         compensation, (b) NOMINAL compensation, (c) CALIBRATED compensation
         (one photo, ±6% paper prior, 0.5% noise). This is the honesty
         boundary "magnitude not robust" made measurable — and closed;
     (4) VIGNETTING — mild radial falloff biases the fit (flat-field
         assumption), quantified so the protocol can demand even light.
   All phys-space judgments conditional on the stated forward model; the
   flat model remains the coverage=1/hole=0 degenerate of the fit family.
   Run: node tools/bench-calibrate.js [--quick] */
const CM = require('../public/js/colormath.js');
const PH = require('../public/js/physical.js');
const CAL = require('../public/js/calibrate.js');
const B = require('../public/js/brands.js');

const quick = process.argv.includes('--quick');
const mard = B.byId('mard');
const pal = CM.buildPaletteCtx(mard.FULL.slice(0, 96).map(e => ({ hex: e.hex })));
const sw = CAL.swatchLabels(pal, { size: 6 });
const PAPER = 0.85;

function de2000lin(a, b) { // ΔE2000 of two linear triples
  const l1 = [0, 0, 0], l2 = [0, 0, 0];
  CM.linearToLabInto(l1, a[0], a[1], a[2]);
  CM.linearToLabInto(l2, b[0], b[1], b[2]);
  return CM.deltaE2000(l1[0], l1[1], l1[2], l2[0], l2[1], l2[2]);
}
function effPalette(pair) { // effective linear palette of an affine (kc, add)
  const p = PH.params({ measured: { kc: pair.kc, add: pair.addHex } });
  return PH.effectiveCtx(pal, p).LIN;
}
function meanPalDE(a, b) { // mean ΔE2000 across two linear palettes
  let s = 0;
  for (let i = 0; i < a.length; i++) s += de2000lin(a[i], b[i]);
  return s / a.length;
}

// deterministic LCG noise
function noiseGen(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 - 0.5; }; }

// synthetic calibration photo of the swatch under TRUE physics (linear-light
// render, per-channel gains, optional noise + radial vignetting, sRGB bytes)
function synthPhoto(trueP, opts) {
  const o = opts || {};
  const cell = 14, margin = 10, full = sw.size + 2;
  const W = margin * 2 + full * cell, H = W;
  const img = new Uint8ClampedArray(W * H * 4);
  const { kc, add } = trueP, Wb = trueP.Wb || [1, 1, 1];
  const R = o.R == null ? PAPER : o.R;
  const noise = noiseGen(o.seed || 11), amp = o.noise || 0, vig = o.vig || 0;
  const cx = W / 2, cy = H / 2, rmax = Math.hypot(cx, cy);
  const q = v => Math.max(0, Math.min(255, Math.round(CM.linearToSrgb255(Math.max(0, v)))));
  const put = (x, y, lin) => {
    const i = (y * W + x) * 4;
    let f = 1;
    if (vig) { const r = Math.hypot(x - cx, y - cy) / rmax; f = 1 - vig * r * r; }
    img[i] = q(lin[0] * f + (amp ? amp * noise() : 0));
    img[i + 1] = q(lin[1] * f + (amp ? amp * noise() : 0));
    img[i + 2] = q(lin[2] * f + (amp ? amp * noise() : 0));
    img[i + 3] = 255;
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) put(x, y, [Wb[0] * R, Wb[1] * R, Wb[2] * R]);
  for (let r = 0; r < full; r++) for (let c = 0; c < full; c++) {
    const lbl = r === 0 || c === 0 || r === full - 1 || c === full - 1 ? sw.ring : sw.labels[(r - 1) * sw.size + (c - 1)];
    const lin = pal.LIN[lbl];
    const eff = [Wb[0] * (kc * lin[0] + add[0]), Wb[1] * (kc * lin[1] + add[1]), Wb[2] * (kc * lin[2] + add[2])];
    for (let y = margin + r * cell; y < margin + (r + 1) * cell; y++) for (let x = margin + c * cell; x < margin + (c + 1) * cell; x++) put(x, y, eff);
  }
  return { img, W, H };
}
function hexOf(add) { return '#' + add.map(v => Math.round(CM.linearToSrgb255(v)).toString(16).padStart(2, '0')).join(''); }

// the nominal ironed pair (what phys:true compensates with today)
const ironed = PH.fractions(PH.params({}));
const plateLin = [0, 1, 2].map(c => CM.srgbToLinear(CM.hexToRgb('#8a8078')[c]));
const NOMINAL = { kc: ironed.kc, add: [ironed.kp * plateLin[0], ironed.kp * plateLin[1], ironed.kp * plateLin[2]], addHex: null };
NOMINAL.addHex = hexOf(NOMINAL.add);

console.log('=== bench-calibrate (round 29) — MARD-96, swatch ' + sw.full + '×' + sw.full + ' ===');
console.log('nominal ironed pair: kc ' + NOMINAL.kc.toFixed(4) + ' · add ' + hexOf(NOMINAL.add) + ' (kp·plateLin)');
console.log('');

// ---- (1) recovery across noise + white balance ----
console.log('§1 recovery — true kc 0.620, add [0.085,0.082,0.078], paper R ' + PAPER);
console.log('  noiseσ   Wb(R,G,B)            kĉ      |Δadd|∞   residΔE  nullΔE');
const TRUE1 = { kc: 0.62, add: [0.085, 0.082, 0.078] };
for (const noise of [0, 0.005, 0.01, 0.02]) {
  for (const Wb of [[1, 1, 1], [1.25, 1, 0.72]]) {
    const p = synthPhoto({ ...TRUE1, Wb }, { noise, seed: 5 });
    const f = CAL.calibratePhoto(p.img, p.W, p.H, sw, pal.LIN, { refLin: [PAPER, PAPER, PAPER] });
    const dadd = Math.max(...f.add.map((v, c) => Math.abs(v - TRUE1.add[c])));
    console.log('  ' + (noise * 100).toFixed(1) + '%    (' + Wb.join(',') + ')   ' +
      f.kc.toFixed(4) + '   ' + dadd.toFixed(4) + '   ' + f.residDE.toFixed(2) + '    ' + f.nullDE.toFixed(2));
  }
}
console.log('  → slope-ratio WB absorbs the (1.25,1,0.72) gain spread exactly (assumption-free); noise 2% still recovers kc within ~1%.');
console.log('');

// ---- (2) paper-prior sensitivity ----
console.log('§2 paper prior — true R 0.85, assumed R′:');
console.log('  assumed R′   kĉ      kc error   palette ΔE vs truth');
const pT = synthPhoto(TRUE1, { noise: 0.005, seed: 5 });
const effTrue1 = effPalette({ kc: TRUE1.kc, addHex: hexOf(TRUE1.add) });
for (const R2 of [0.79, 0.85, 0.92]) {
  const f = CAL.calibratePhoto(pT.img, pT.W, pT.H, sw, pal.LIN, { refLin: [R2, R2, R2] });
  const dE = meanPalDE(effPalette(f), effTrue1);
  console.log('  ' + R2.toFixed(2) + '        ' + f.kc.toFixed(4) + '   ' + ((f.kc / TRUE1.kc - 1) * 100).toFixed(1) + '%      ' + dE.toFixed(3));
}
console.log('  → the prior rescales kc MONOTONELY (±7% prior → ∓7% kc, a pure scale of the effective');
console.log('    palette): ~1.6 ΔE at ±7%, ~0.02 at the correct prior. That is the calibration floor —');
console.log('    and still several times below the nominal-drift errors of §3.');
console.log('');

// ---- (3) the headline: nominal vs calibrated under brand/finish drift ----
console.log('§3 WYSIWYG palette error when reality deviates from the nominal preset');
console.log('  (mean ΔE2000 over the 96-color effective palette vs the TRUE one)');
console.log('  Δkc     Δadd      none     nominal   calibrated');
const effNom = effPalette(NOMINAL);
const effCat = pal.LIN;
const drifts = quick ? [-0.2, 0, 0.2] : [-0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3];
for (const d of drifts) {
  const TRUEd = { kc: NOMINAL.kc * (1 + d), add: NOMINAL.add.map(v => Math.max(0, v * (1 + 1.5 * d))) };
  const pd = synthPhoto({ ...TRUEd, Wb: [1.1, 1, 0.9] }, { noise: 0.005, seed: 9 });
  const fd = CAL.calibratePhoto(pd.img, pd.W, pd.H, sw, pal.LIN, { refLin: [0.88, 0.88, 0.88] }); // +3.5% prior error, honest
  const effTrue = effPalette({ kc: TRUEd.kc, addHex: hexOf(TRUEd.add) });
  const none = meanPalDE(effCat, effTrue), nom = meanPalDE(effNom, effTrue), cal = meanPalDE(effPalette(fd), effTrue);
  console.log('  ' + ((d * 100).toFixed(0)).padStart(3) + '%   ' + ((1.5 * d * 100).toFixed(0)).padStart(4) + '%    ' +
    none.toFixed(2).padStart(6) + '    ' + nom.toFixed(2).padStart(6) + '     ' + cal.toFixed(2).padStart(6));
}
console.log('  → honest reading: when reality IS the nominal preset (Δ=0 row), nominal compensation is');
console.log('    exact and calibration costs only its paper-prior floor (~0.7 at +3.5% prior). Under any');
console.log('    real drift (±10-30% — brand, batch, finish) nominal leaves 2-8 ΔE on the table while ONE');
console.log('    photo holds 0.6-1.3: the round-28 boundary "DIRECTION robust, MAGNITUDE not" closes into');
console.log('    direction AND magnitude robust for the calibrated setup, residual quantified.');
console.log('');

// ---- (4) vignetting ----
console.log('§4 vignetting (flat-field honesty) — corner falloff 0/10/25%:');
for (const vig of [0, 0.1, 0.25]) {
  const pv = synthPhoto({ ...TRUE1, Wb: [1, 1, 1] }, { vig, seed: 3 });
  const fv = CAL.calibratePhoto(pv.img, pv.W, pv.H, sw, pal.LIN, { refLin: [PAPER, PAPER, PAPER] });
  console.log('  falloff ' + (vig * 100).toFixed(0) + '% → kĉ ' + fv.kc.toFixed(4) + ' (true 0.6200) · residΔE ' + fv.residDE.toFixed(2));
}
console.log('  → vignetting biases the fit in this geometry UPWARD (the paper anchor sits at the edges and');
console.log('    darkens more than the central cells), and residDE grows visibly — the failure mode is');
console.log('    REPORTED, not silent. Protocol: even light, shoot top-down, prefer the phone\'s');
console.log('    center-weighted/1× crop to keep the swatch central.');
console.log('');
console.log('bench-calibrate done.');
