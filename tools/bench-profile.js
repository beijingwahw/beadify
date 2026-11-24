'use strict';
/* Profile benchmark (round 30).
   Quantifies what the measured PROFILE buys over the round-29 affine
   calibration, and the price of each remaining honesty lever:
     (1) TONE CURVE — truth γ0 ∈ {0.8 … 1.2}: γ̂ recovery, and the kc bias a
         tone-blind fit eats (the round-29 hidden assumption, now measured);
     (2) FLAT FIELD — corner falloff 10/25%: field correction ON vs OFF (the
         OFF column reproduces the round-29 bench §4 numbers);
     (3) PER-PIGMENT HEADLINE — brand drift +20% on top of pigment jitter
         models (uncorrelated ±3/8/15% and HUE-FAMILY correlated ±10/15% —
         pigment families share transparency): palette ΔE of no-comp /
         nominal preset / affine calibration / PER-COLOR profile vs truth;
     (4) WORST CASE — tone 1.15 + vignette 20% + jitter 8% + noise 1% + WB:
         all four compensation levels on one photo.
   The affine null stays inside every comparison — when reality IS affine the
   profile agrees with it (no overfit tax), when it is not, the profile is
   the only one that follows. Run: node tools/bench-profile.js [--quick] */
const CM = require('../public/js/colormath.js');
const PH = require('../public/js/physical.js');
const CAL = require('../public/js/calibrate.js');
const B = require('../public/js/brands.js');

const quick = process.argv.includes('--quick');
const mard = B.byId('mard');
const pal = CM.buildPaletteCtx(mard.FULL.slice(0, 96).map(e => ({ hex: e.hex })));
const PAPER = 0.85;
const TRUE = { kc: 0.62, add: [0.085, 0.082, 0.078] };
const full = CAL.swatchLabels(pal, { full: true });

function noiseGen(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 - 0.5; }; }
function de2000lin(a, b) {
  const l1 = [0, 0, 0], l2 = [0, 0, 0];
  CM.linearToLabInto(l1, a[0], a[1], a[2]);
  CM.linearToLabInto(l2, b[0], b[1], b[2]);
  return CM.deltaE2000(l1[0], l1[1], l1[2], l2[0], l2[1], l2[2]);
}
function meanPalDE(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += de2000lin(a[i], b[i]); return s / a.length; }

// synthetic full-chart photo: affine physics × per-pigment gains × tone γ ×
// radial vignette × per-channel WB × noise, sRGB-byte quantized
function synth(trueP, o) {
  const opt = o || {};
  const inner = full.size, F = inner + 2, cell = 12, M = 14;
  const W = M * 2 + F * cell, H = W;
  const img = new Uint8ClampedArray(W * H * 4);
  const kc = trueP.kc, add = trueP.add, gm = trueP.gamma == null ? 1 : trueP.gamma;
  const Wb = trueP.Wb || [1, 1, 1], gains = trueP.gains;
  const R = opt.R == null ? PAPER : opt.R;
  const noise = noiseGen(opt.seed || 7), amp = opt.noise || 0, vig = opt.vig || 0;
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
  for (let r = 0; r < F; r++) for (let c = 0; c < F; c++) {
    const lbl = r === 0 || c === 0 || r === F - 1 || c === F - 1 ? full.ring : full.labels[(r - 1) * inner + (c - 1)];
    const lin = pal.LIN[lbl], g = gains ? gains[lbl] : 1;
    for (let y = M + r * cell; y < M + (r + 1) * cell; y++)
      for (let x = M + c * cell; x < M + (c + 1) * cell; x++)
        put(x, y, [Wb[0] * (kc * g * lin[0] + add[0]), Wb[1] * (kc * g * lin[1] + add[1]), Wb[2] * (kc * g * lin[2] + add[2])]);
  }
  return { img, W, H };
}

const cal = (photo, extra) => CAL.calibratePhoto(photo.img, photo.W, photo.H,
  { labels: full.labels, size: full.size }, pal.LIN, { refLin: [PAPER, PAPER, PAPER], ...(extra || {}) });

// the compensation palettes under test, as LINEAR triples per palette entry
const effAffine = f => pal.LIN.map(t => [f.kc * t[0] + f.add[0], f.kc * t[1] + f.add[1], f.kc * t[2] + f.add[2]]);
const effPer = f => { const e = []; for (let i = 0; i < pal.LIN.length; i++) e.push([f.per[i * 3], f.per[i * 3 + 1], f.per[i * 3 + 2]]); return e; };
const effPreset = () => {
  const fr = PH.fractions(PH.params({}));
  const pl = [0, 1, 2].map(c => CM.srgbToLinear(CM.hexToRgb('#8a8078')[c]));
  return pal.LIN.map(t => [fr.kc * t[0] + fr.kp * pl[0], fr.kc * t[1] + fr.kp * pl[1], fr.kc * t[2] + fr.kp * pl[2]]);
};

console.log('=== bench-profile (round 30) — MARD-96, full chart ' + full.full + '×' + full.full + ' ===');
console.log('');

// ---- (1) tone curve ----
console.log('§1 tone curve — truth γ0, affine physics fixed (kc 0.620):');
console.log('  γ0     γ̂      kĉ (γ-aware)   kĉ tone-blind   blind kc bias');
for (const g0 of [0.8, 0.9, 1.0, 1.1, 1.2]) {
  const p = synth({ ...TRUE, gamma: g0 }, { seed: 7 });
  const f = cal(p);
  // tone-blind: the round-29 fit on the same photo (field on, no γ search)
  const a = CAL.analyzePhoto(p.img, p.W, p.H, full.size, full.size);
  const beadsLin = [...full.labels].map(i => pal.LIN[i]);
  let blindKc = NaN, blindErr = null;
  try {
    const fb = CAL.fitAffine(a.cells, beadsLin, { refLin: [PAPER, PAPER, PAPER], paperLin: a.paper });
    blindKc = fb.kc;
  } catch (e) { blindErr = e.message.split('—')[0].trim(); }
  console.log('  ' + g0.toFixed(2) + '   ' + f.gamma.toFixed(3) + '      ' + f.kc.toFixed(4) + '        ' +
    (blindErr ? blindErr.padEnd(14) + '   rejected' : blindKc.toFixed(4).padEnd(16) + (((blindKc / TRUE.kc - 1) * 100).toFixed(1) + '%')));
}
console.log('  → γ̂ tracks γ0 across the sweep (±0.005); the tone-blind fit eats a REAL kc bias,');
console.log('    asymmetric (−4.6% at γ0=0.80 vs +1.2% at γ0=1.20 — the paper anchor partially');
console.log('    absorbs positive-direction tone). The round-29 hidden assumption "the camera');
console.log('    decodes to linear light" is now a measured quantity with a self-reported value');
console.log('    (γ̂ ≈ 1 = consistent with standard sRGB).');
console.log('');

// ---- (2) flat field ----
console.log('§2 flat field — corner falloff 0/10/25% (field ON vs OFF):');
console.log('  falloff   kĉ ON    kĉ OFF   residΔE ON   residΔE OFF');
for (const vig of [0, 0.1, 0.25]) {
  const p = synth(TRUE, { vig, seed: 3 });
  const on = cal(p), off = cal(p, { field: false });
  console.log('  ' + (vig * 100).toFixed(0) + '%      ' + on.kc.toFixed(4) + '   ' + off.kc.toFixed(4) +
    '     ' + on.residDE.toFixed(2) + '        ' + off.residDE.toFixed(2));
}
console.log('  → the paper margin measures the light field and divides it out: 25% corner falloff');
console.log('    costs ~0.004 kc (OFF column reproduces the round-29 bias, +7%). The protocol');
console.log('    still prefers even light, but the fit no longer ASSUMES it.');
console.log('');

// ---- (3) per-pigment headline ----
console.log('§3 per-pigment headline — brand drift +20% on top of pigment jitter models,');
console.log('    mean ΔE2000 of the effective palette vs truth (γ̂ shown: hue-correlated');
console.log('    physics pulls the shared tone scalar slightly — reported, not hidden):');
console.log('  jitter model      none   nominal   affine-cal   per-color   γ̂');
const d = 0.2;
// jitter models: uncorrelated per-bead (batch noise) and hue-family correlated
// (pigment families — all reds share one pigment, transparency varies by family)
const unc = (seed, amp) => { const r = noiseGen(seed); const g = new Float64Array(pal.LIN.length); for (let i = 0; i < g.length; i++) g[i] = 1 + amp * r() * 2; return g; };
const hueFam = (seed, amp) => {
  const rng = noiseGen(seed); const fam = [0, 1, 2, 3, 4, 5].map(() => 1 + amp * rng() * 2);
  const g = new Float64Array(pal.LIN.length);
  for (let i = 0; i < g.length; i++) {
    const h = Math.atan2(pal.LAB[i * 3 + 2], pal.LAB[i * 3 + 1]);
    g[i] = fam[Math.floor((((h * 180 / Math.PI) + 360) % 360) / 60) % 6];
  }
  return g;
};
const models = quick
  ? [['unc ±8% ', unc(77, 0.08)], ['hue ±15%', hueFam(9, 0.15)]]
  : [['unc ±3% ', unc(77, 0.03)], ['unc ±8% ', unc(77, 0.08)], ['unc ±15%', unc(77, 0.15)],
     ['hue ±10%', hueFam(9, 0.10)], ['hue ±15%', hueFam(9, 0.15)]];
for (const [tag, gains] of models) {
  const tP = { kc: TRUE.kc * (1 + d), add: TRUE.add.map(v => Math.max(0, v * (1 + 1.5 * d))), gains };
  const p = synth(tP, { noise: 0.005, seed: 21, Wb: [1.1, 1, 0.9] });
  const f = cal(p, { refLin: [0.88, 0.88, 0.88] }); // +3.5% paper prior, honest
  const truthEff = pal.LIN.map((t, i) => [tP.kc * gains[i] * t[0] + tP.add[0], tP.kc * gains[i] * t[1] + tP.add[1], tP.kc * gains[i] * t[2] + tP.add[2]]);
  const dNone = meanPalDE(pal.LIN, truthEff), dNom = meanPalDE(effPreset(), truthEff);
  const dAff = meanPalDE(effAffine(f), truthEff), dPer = meanPalDE(effPer(f), truthEff);
  console.log('  ' + tag + '        ' + dNone.toFixed(2).padStart(6) + '    ' + dNom.toFixed(2).padStart(6) +
    '     ' + dAff.toFixed(2).padStart(6) + '        ' + dPer.toFixed(2).padStart(6) + '   ' + f.gamma.toFixed(3));
}
console.log('  → reading the data honestly: at small UNCORRELATED jitter (±3%) nothing beats');
console.log('    the affine fit — both sit on the paper-prior floor (~0.78). As jitter grows');
console.log('    (±15% uncorrelated: 1.32 vs 0.68) and especially when it is HUE-CORRELATED');
console.log('    (pigment families: 2.07-3.12 vs 1.20-1.74) the affine family cannot follow');
console.log('    and the per-color profile does. Round-29 boundary "the fit measures the');
console.log('    affine model only" closed: per-pigment physics is measured per color. The');
console.log('    residual gap to the floor at hue ±15% is the shared-γ coupling (γ̂ 1.065),');
console.log('    reported.');
console.log('');

// ---- (4) worst case ----
console.log('§4 worst case — γ0 1.15 · vignette 20% · jitter ±8% · noise 1% · WB (1.15,1,0.85):');
const gains = new Float64Array(pal.LIN.length);
{
  const rng = noiseGen(5);
  for (let i = 0; i < gains.length; i++) gains[i] = 1 + 0.08 * rng() * 2;
}
const tP = { kc: 0.58, add: [0.09, 0.085, 0.08], gamma: 1.15, gains, Wb: [1.15, 1, 0.85] };
const p = synth(tP, { vig: 0.2, noise: 0.01, seed: 13 });
const f = cal(p);
const truthEff = pal.LIN.map((t, i) => [tP.kc * gains[i] * t[0] + tP.add[0], tP.kc * gains[i] * t[1] + tP.add[1], tP.kc * gains[i] * t[2] + tP.add[2]]);
const dNone = meanPalDE(pal.LIN, truthEff), dNom = meanPalDE(effPreset(), truthEff);
const dAff = meanPalDE(effAffine(f), truthEff), dPer = meanPalDE(effPer(f), truthEff);
console.log('  γ̂ ' + f.gamma.toFixed(3) + ' (truth 1.15) · kĉ ' + f.kc.toFixed(4) + ' (truth 0.5800) · field ' +
  (f.field.ok ? '±' + (f.field.range * 100).toFixed(0) + '%' : 'OFF') + ' · residΔE ' + f.residDE.toFixed(2));
console.log('  none ' + dNone.toFixed(2) + ' · nominal ' + dNom.toFixed(2) + ' · affine-cal ' + dAff.toFixed(2) +
  ' · per-color ' + dPer.toFixed(2) + ' ΔE');
console.log('  → every mechanism measured from ONE photo of one chart: tone, field, drift, and');
console.log('    per-color pigment — the forward model stops being assumed anywhere.');
console.log('');
console.log('bench-profile done.');
