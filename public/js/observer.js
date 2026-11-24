/* Beadify · CSF observer model (VIS) — the eye side, measured not assumed
   ---------------------------------------------------------------------------
   WHY THIS EXISTS (the honesty boundary, broken):
   solver.js:29 has carried a promise since round 25: the [.13,.24,.30,.33]
   pyramid mix "is a reproducible low-frequency-dominant approximation, NOT a
   calibrated human CSF/MTF". Round 28 modelled the MEDIUM (the far-view
   effective color of a cell) and left the EYE side at exactly that
   approximation: every score, heatmap and crown judges the artwork as if the
   observer were a pointwise ΔE meter — as if per-cell averaging worked at
   EVERY viewing distance. Physics says otherwise. The human visual system is
   a channel-separated FILTER, not an averager:

     · the LUMINANCE contrast sensitivity function (CSF) is band-pass,
       peaking near 8 cycles/degree and extending to ~50;
     · the CHROMATIC CSFs (red–green, blue–yellow, Mullen 1985) are low-pass
       and die an order of magnitude earlier — beyond ~8–11 cyc/deg (R–G)
       and ~5–7 (B–Y) the eye simply cannot resolve chromatic alternation.

   A 5 mm bead grid at 0.5 m sits at (π/180)·500/5 ≈ 1.75 cyc/deg — INSIDE
   the chromatic passband. The craft belief that adjacent bead colors "blend
   at distance" only becomes true beyond a computable CRITICAL DISTANCE
   (≈2.3 m for R–G at 10% residual gain on 5 mm beads). Closer than that,
   dither alternation is not a mixture — it is visible speckle. No bead tool
   or literature models any of this; halftoning has known it for decades
   (model-based halftoning, Analoui & Allebach; halftone-texture visibility,
   Mulligan) — this module imports that knowledge into the bead medium.

   THE MODEL (all closed-form, deterministic, no psychophysics runs):
     1. opponent decomposition of the linear-light ERROR field:
        Y = .2126r+.7152g+.0722b · RG = r−g · BY = b−(r+g)/2
        (the linear opponent approximation of the Poirson–Wandell class that
        S-CIELAB-style models start from);
     2. 2-D DFT (radix-2, zero-padded to a power of two, Parseval-exact);
     3. per-bin radial frequency in cycles/degree from the physical geometry:
        f = (180/π)·D·sqrt((kx/W)²+(ky/H)²)/p  (pitch p, distance D);
     4. CSF GAINS (normalized: each channel's peak = 1, DC = 1 — a mean
        shift is a Weber-visible color change, not a contrast):
        · luminance: the Mannos–Sakrison (1974) fit
          CSF(f)=2.6(0.0192+0.114f)exp(−(0.114f)^1.1), peak ≈ 8 cyc/deg;
        · chromatic: exponential low-passes fitted to Mullen's isoluminant
          grating data: G(f)=exp(−f/f0), f0 = 3.5 (R–G) / 2.5 (B–Y) cyc/deg
          (gain at 8 cyc/deg: 0.10 / 0.04 — the empirical cutoffs);
     5. visibility = CSF-weighted error energy per channel:
        V = sqrt( Σ_bins |X(f)|²·G(f)² / n² / (W·H) )   (linear-light RMS)
        plus the RATIO V/unfiltered-RMS ∈ [0,1] — "how much of this error
        channel survives the observer at this distance".

   THEOREM (the round-28 boundary, quantified): the per-cell area-average
   model is the limit "bead frequency beyond every cutoff"; its residual
   error at distance D is bounded by the CSF gain at the bead frequency —
   G_rg(f_bead(D))·||chromatic alternation||. The bench prints the validity
   curve; criticalDistance() gives the closed-form-ish crossings.

   HONEST BOUNDARIES (must travel with this feature):
   · the CSF constants are LITERATURE FITS for a standard observer at
     photopic mean luminance — no individual/age/scotopic calibration, and
     gains are NORMALIZED: this is a relative-visibility predictor, absolute
     just-noticeable-difference calibration is explicitly NOT claimed;
   · the opponent decomposition is the linear approximation (no full color
     appearance model: no adaptation, no Hunt/NCS effects);
   · intra-cell structure (hole vs face, ~p/2 scale) rides round-28's
     averaging — its angular frequency is ≥ the bead frequency, so its
     residual is bounded by the same curves (bench remark, not re-modelled);
   · the metric is a PREDICTOR; no human validation study yet (the standing
     boundary of rounds 28-30 — now with a measurable protocol attached).
   ES module: page + node tests. Depends on nothing (pure math). */
'use strict';

// ---- CSF gains (cyc/deg → unitless gain, peak-normalized, G(0)=1) -----------
// luminance: Mannos–Sakrison fit, normalized by its maximum and pinned to 1
// at DC (a mean luminance shift is Weber-visible; the CSF shape governs
// CONTRAST around the mean, not the mean itself)
const MS_PEAK_F = 8; // cyc/deg (the fit's argmax, verified in tests)
function msRaw(f) { return 2.6 * (0.0192 + 0.114 * f) * Math.exp(-Math.pow(0.114 * f, 1.1)); }
const MS_MAX = msRaw(MS_PEAK_F);
function gainLum(f) { return f <= 0 ? 1 : Math.min(1, msRaw(f) / MS_MAX); }
// chromatic: Mullen-style exponential low-passes (see header for provenance)
function gainRG(f) { return Math.exp(-Math.max(0, f) / 3.5); }
function gainBY(f) { return Math.exp(-Math.max(0, f) / 2.5); }
const GAINS = { lum: gainLum, rg: gainRG, by: gainBY };

// ---- geometry: bead pitch + viewing distance → cycles/degree ----------------
// one cell subtends p/D rad → frequency = (180/π)·D/p cyc/deg. Units: any
// consistent pair (mm/mm, m/m).
function beadFreqDeg(pitch, dist) {
  if (!(pitch > 0) || !(dist > 0))
    throw new RangeError('observer: pitch and distance must be > 0, got ' + pitch + '/' + dist);
  return (Math.PI / 180) * dist / pitch;
}

// distance (same unit as pitch) beyond which a spatial component of
// `cyclesPerCell` cycles per bead pitch (default 1; the adjacent-bead
// ALTERNATION fundamental is 0.5) has its CSF gain in `channel`
// ('lum'|'rg'|'by') below `eps`. Searches the LAST (far) crossing — the
// luminance CSF RISES to its ~8 cyc/deg peak before decaying, so "first
// crossing" would misreport near distances; chromatic gains are monotone
// and the same search is exact for them. Deterministic log-scan + geometric
// bisection.
function criticalDistance(pitch, channel, eps, cyclesPerCell) {
  const g = GAINS[channel];
  if (!g) throw new RangeError('observer: unknown channel ' + channel + ' (lum|rg|by)');
  if (!(eps > 0 && eps < 1)) throw new RangeError('observer: eps must be in (0,1), got ' + eps);
  const cpc = cyclesPerCell == null ? 1 : +cyclesPerCell;
  if (!(cpc > 0 && cpc <= 1))
    throw new RangeError('observer: cyclesPerCell must be in (0,1] (the cell grid Nyquist), got ' + cyclesPerCell);
  const gainAt = D => g(beadFreqDeg(pitch, D) * cpc);
  const STEPS = 96, lo0 = 0.25 * pitch, hi0 = 4096 * pitch;
  const step = Math.pow(hi0 / lo0, 1 / (STEPS - 1));
  let last = null; // last scan distance still at/above eps
  for (let i = 0; i < STEPS; i++) {
    const D = lo0 * Math.pow(step, i);
    if (gainAt(D) >= eps) last = D;
  }
  if (last == null) return 0; // never visible even at a quarter pitch away
  if (last >= hi0 / step) throw new RangeError('observer: critical distance beyond scan bracket');
  let lo = last, hi = last * step;
  for (let i = 0; i < 60; i++) {
    const mid = Math.sqrt(lo * hi);
    if (gainAt(mid) >= eps) lo = mid; else hi = mid;
  }
  return Math.sqrt(lo * hi);
}

// ---- radix-2 FFT (in-place, Float64 re/im; length must be a power of two) ---
function fft1d(re, im) {
  const n = re.length;
  // bit reversal permutation
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len >> 1; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + (len >> 1)] * cr - im[i + k + (len >> 1)] * ci;
        const vi = re[i + k + (len >> 1)] * ci + im[i + k + (len >> 1)] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + (len >> 1)] = ur - vr; im[i + k + (len >> 1)] = ui - vi;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}

// 2-D DFT of a real field (W×H, row-major, any sign) on a zero-padded n×n
// power-of-two grid (n = 2^⌈log2 max(W,H)⌉). Returns {re,im,n}. Parseval
// exactness is pinned in the tests: Σ|X|² = n²·Σ|x_padded|².
const FFT_MAX = 4096;
function fft2d(field, W, H) {
  if (!(W > 0 && H > 0) || field.length !== W * H)
    throw new RangeError('observer: field must be W×H (' + W + '×' + H + '), got ' + field.length);
  let n = 1;
  while (n < Math.max(W, H)) n <<= 1;
  if (n > FFT_MAX) throw new RangeError('observer: grid too large for FFT (' + n + '>' + FFT_MAX + ')');
  const re = new Float64Array(n * n), im = new Float64Array(n * n);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) re[y * n + x] = field[y * W + x];
  // rows then columns, using strided temp buffers
  const tr = new Float64Array(n), ti = new Float64Array(n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) { tr[x] = re[y * n + x]; ti[x] = im[y * n + x]; }
    fft1d(tr, ti);
    for (let x = 0; x < n; x++) { re[y * n + x] = tr[x]; im[y * n + x] = ti[x]; }
  }
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) { tr[y] = re[y * n + x]; ti[y] = im[y * n + x]; }
    fft1d(tr, ti);
    for (let y = 0; y < n; y++) { re[y * n + x] = tr[y]; im[y * n + x] = ti[y]; }
  }
  return { re, im, n };
}

// complex 2-D DFT on PRE-PADDED n×n arrays (in-place, n a power of two).
// fft2d above is the real-input zero-padding convenience; these two are the
// primitives a caller needs when BOTH directions carry complex spectra —
// round 32's viewing-distance solver (vds.js) builds its exact kernel algebra
// (h = IDFT(G²), F = IDFT(DFT(x)·G²)) on them. Round-trip and Parseval are
// pinned in the tests alongside fft2d's.
function fft2dC(re, im, n) {
  if (!(n >= 1 && (n & (n - 1)) === 0) || re.length !== n * n || im.length !== n * n)
    throw new RangeError('observer: fft2dC needs n×n power-of-two arrays, got n=' + n);
  const tr = new Float64Array(n), ti = new Float64Array(n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) { tr[x] = re[y * n + x]; ti[x] = im[y * n + x]; }
    fft1d(tr, ti);
    for (let x = 0; x < n; x++) { re[y * n + x] = tr[x]; im[y * n + x] = ti[x]; }
  }
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) { tr[y] = re[y * n + x]; ti[y] = im[y * n + x]; }
    fft1d(tr, ti);
    for (let y = 0; y < n; y++) { re[y * n + x] = tr[y]; im[y * n + x] = ti[y]; }
  }
}
// inverse: conj-FFT-conj with the 1/n² normalization folded in, so
// ifft2dC∘fft2dC is the identity to FFT precision (pinned in the tests).
function ifft2dC(re, im, n) {
  for (let i = 0; i < re.length; i++) im[i] = -im[i];
  fft2dC(re, im, n);
  const s = 1 / (n * n);
  for (let i = 0; i < re.length; i++) { re[i] *= s; im[i] = -im[i] * s; }
}

// ---- opponent decomposition (linear-light triples → Y/RG/BY fields) --------
function opponentFields(err, W, H) {
  if (err.length !== W * H) throw new RangeError('observer: error field must be W×H');
  const y = new Float64Array(W * H), rg = new Float64Array(W * H), by = new Float64Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const e = err[i];
    if (!Array.isArray(e) || e.length !== 3 || !e.every(v => Number.isFinite(v)))
      throw new RangeError('observer: error cell ' + i + ' is not a finite [r,g,b] linear triple — got ' + JSON.stringify(e));
    y[i] = 0.2126 * e[0] + 0.7152 * e[1] + 0.0722 * e[2];
    rg[i] = e[0] - e[1];
    by[i] = e[2] - (e[0] + e[1]) / 2;
  }
  return { y, rg, by };
}

// ---- the visibility metric ----------------------------------------------------
// err: per-cell [r,g,b] LINEAR error (chosen effective − target). Returns per
// channel the unfiltered RMS, the CSF-weighted RMS at (pitch, dist), and the
// survival ratio. Pure; deterministic; W·H ≤ 4096².
function visibility(err, W, H, opts) {
  const o = opts || {};
  const pitch = +o.pitch, dist = +o.dist;
  if (!(pitch > 0) || !(dist > 0))
    throw new RangeError('observer: pitch and distance required (same unit), got ' + pitch + '/' + dist);
  const f = opponentFields(err, W, H);
  // cycles-per-cell → cycles/degree: a component of k periods across W cells
  // has period W·pitch/k, angular frequency (π/180)·D·k/(W·pitch) cyc/deg —
  // the SAME conversion as beadFreqDeg (1 cycle/pitch), NOT its inverse
  const kDeg = (Math.PI / 180) * dist / pitch;
  const out = {};
  for (const [name, field, gain] of [['lum', f.y, gainLum], ['rg', f.rg, gainRG], ['by', f.by, gainBY]]) {
    const { re, im, n } = fft2d(field, W, H);
    let total = 0, weighted = 0;
    for (let ky = 0; ky < n; ky++) {
      const cy = ky <= n / 2 ? ky : ky - n; // signed bins (wraparound Nyquist)
      for (let kx = 0; kx < n; kx++) {
        const cx = kx <= n / 2 ? kx : kx - n;
        const p2 = re[ky * n + kx] * re[ky * n + kx] + im[ky * n + kx] * im[ky * n + kx];
        total += p2;
        const fd = kDeg * Math.sqrt((cx / W) * (cx / W) + (cy / H) * (cy / H)); // cyc/deg
        const g = gain(fd);
        weighted += p2 * g * g;
      }
    }
    // Parseval on the padded grid; energy normalized back to the W·H real cells
    const rms = Math.sqrt(total / (n * n) / (W * H));
    const vrms = Math.sqrt(weighted / (n * n) / (W * H));
    out[name] = { rms, vrms, ratio: rms > 0 ? Math.min(1, vrms / rms) : 0 };
  }
  out.freqNyquistDeg = kDeg * Math.SQRT1_2; // diagonal Nyquist of the cell grid, cyc/deg
  return out;
}

// ---- error field from the live pipeline data ---------------------------------
// result: Int32 palette indices (−1 = empty); effLIN: the EFFECTIVE palette's
// LIN triples (physical.js effectiveCtx — nominal/measured/per all work);
// srcGrid: per-cell RGBA bytes of the target (the advisor's own _srcGrid
// contract). Empty cells contribute zero error (nothing placed, nothing to
// see — documented; sparse results read slightly optimistic and the UI
// surfaces the coverage alongside).
function errorFieldOf(result, effLIN, srcGrid, W, H) {
  if (!result || result.length !== W * H)
    throw new RangeError('observer: result must be W×H indices');
  if (!srcGrid || srcGrid.length < W * H * 4)
    throw new RangeError('observer: srcGrid must be ≥4·W·H bytes (RGBA per cell)');
  // decode the sRGB-byte target to linear light (the pipeline's own space)
  const s2l = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const err = new Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const idx = result[i];
    if (idx == null || idx < 0 || !effLIN[idx]) { err[i] = [0, 0, 0]; continue; }
    const lin = effLIN[idx];
    err[i] = [lin[0] - s2l(srcGrid[i * 4]), lin[1] - s2l(srcGrid[i * 4 + 1]), lin[2] - s2l(srcGrid[i * 4 + 2])];
  }
  return err;
}

export { GAINS, gainLum, gainRG, gainBY, beadFreqDeg, criticalDistance, opponentFields, fft2d, fft2dC, ifft2dC, visibility, errorFieldOf };
