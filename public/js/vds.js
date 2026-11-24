/* Beadify · B4 VDS — the viewing-distance solver (round 32)
   ---------------------------------------------------------------------------
   WHY THIS EXISTS (the boundary this closes): round 31 built the observer
   (observer.js) — the eye is a channel-separated CSF filter, and VIS judges
   every generated grid against it — but the GENERATORS never listened. The
   matching/dither path and every L4 solver (PEL/DPP/FEAS/JPS) still descend
   pixel-wise CIELAB objectives or the [.13,.24,.30,.33] pyramid heuristic;
   audit 31 §2 says so verbatim ("VIS 是评判层……solver 的金字塔权重保持原
   样"). This module makes the observer's own energy the solver's objective:

     minimize  E(labels) = Σ_ch Σ_bins |X_ch(f)|² · G_ch(f)²
     over      labels ∈ palette^n   (hard palette constraint, every bead a
               real catalog color — same contract as every other solver)

   That is model-based halftoning (direct binary search under a human-visual-
   system weight — Analoui & Allebach; DBS, Allebach) transplanted to the bead
   medium for the first time, and parameterized by the PHYSICAL viewing
   geometry (pitch p, distance D) instead of a printer's dot pitch. What it
   does follows from the CSF, not from taste: near, G≈1 and VDS ≈ perceptually
   exact local matching; far, the chromatic gains collapse to DC and VDS
   matches the image MEANS in the opponent channels while spending its
   luminance budget where the 8 cyc/deg band-pass actually looks — the
   distance-dependent optimum no per-cell ΔE solver can express.

   THE ALGEBRA (exact, which is the whole point):
   · padded DFT grid n×n (n = 2^⌈log2 max(W,H)⌉); error field x_ch is zero
     outside W×H and zero at empty cells — the SAME convention visibility()
     judges under, so VDS descends EXACTLY the number the VIS panel prints;
   · H_ch(k) = G_ch(f(k))² on that grid (identical bin loop — signed wrap,
     f = kDeg·hypot(cx/W, cy/H), kDeg = (π/180)·D/p);
   · h_ch = IDFT(H_ch) (real, even) and Q_ch = IDFT(DFT(x_ch)·H_ch)·n², so
         E_ch = Σ_p x_ch(p)·Q_ch(p)  (raw bin energy, = n²·W·H·vrms²)
     and a single-bead swap at cell p changing x_ch(p) by δ costs
         ΔE_ch = 2·δ·Q_ch(p) + δ²·k0_ch,   k0_ch = Σ_bins H_ch
     — an O(1) closed form per candidate. Serial coordinate descent over a
     deterministic shuffled scan, accepting only ΔE < −tol, is therefore
     strictly monotone in the observer's own metric, BY CONSTRUCTION;
   · Q goes stale as swaps land (every swap shifts Q everywhere — the CSF
     kernels are WIDE, tens of cells: that width IS the physics of "at a
     distance only the mean is visible"). Pending swaps are carried exactly
     as a correction list (Q(p) = Q_base(p) + Σ_j δ_j·h(p−p_j), circular
     indexing on the padded grid) and folded back by a full FFT rebase every
     `rebase` accepted swaps. Both paths are algebraically exact; the rebase
     only bounds the list length.

   PROVENANCE / VALIDITY (same discipline as rounds 25–31):
   · the CSF constants inherit observer.js's standing boundaries (standard
     observer, photopic, literature fits, normalized gains — a relative
     visibility predictor, not JND-calibrated);
   · the error field rides the EFFECTIVE palette handed in (physical.js
     effectiveCtx — nominal/measured/per-color all flow through unchanged,
     the covariance machinery of rounds 28–30 reused a sixth time);
   · candidate reach: per cell, the Oklab top-k neighborhood of the target
     (solver.js prepare, k default 8). VDS repairs what a neighborhood can
     reach; whole-palette mean corrections beyond that are JPS/palette-level
     decisions, not cell swaps (bench §3 quantifies the achieved fraction);
   · a 2-D DFT of a zero-padded W×H window is a WINDOWED spectrum: boundary
     bins leak (the standing observer.js convention). VDS optimizes the
     judged quantity as-defined — it does not silently re-define the judge.
   Opt-in like every L4 tier; returns a NEW grid, never mutates the input.
   ES module: page + worker + node tests. Depends on observer + solver. */
'use strict';
import * as OB from './observer.js';
import * as SV from './solver.js';
import * as CM from './colormath.js';

// solver-side FFT cap: 3 channel tables + kernels + fields ≈ 60 MB at n=1024
// (1M cells — far beyond any physical bead board); loud, not approximated.
const VDS_MAX = 1024;

// opponent decomposition of a linear delta (same constants as observer.js)
function oppY(r, g, b) { return 0.2126 * r + 0.7152 * g + 0.0722 * b; }
function oppRG(r, g) { return r - g; }
function oppBY(r, g, b) { return b - (r + g) / 2; }

// G² table on the padded n×n grid — the EXACT bin loop visibility() uses
// (signed wraparound bins, f in cyc/deg). Any drift here would silently
// optimize a different metric than the one the VIS panel prints.
function gainTable(gain, W, H, n, kDeg) {
  const T = new Float64Array(n * n);
  for (let ky = 0; ky < n; ky++) {
    const cy = ky <= n / 2 ? ky : ky - n;
    for (let kx = 0; kx < n; kx++) {
      const cx = kx <= n / 2 ? kx : kx - n;
      const g = gain(kDeg * Math.sqrt((cx / W) * (cx / W) + (cy / H) * (cy / H)));
      T[ky * n + kx] = g * g;
    }
  }
  return T;
}

// padded opponent error fields (zero outside W×H and at empty/invalid cells —
// "nothing placed, nothing to see", the observer's own convention). Keys are
// the CHANNEL names so the per-channel loops index one namespace.
function paddedFields(labels, LIN, tgt, valid, W, H, n) {
  const lum = new Float64Array(n * n), rg = new Float64Array(n * n), by = new Float64Array(n * n);
  for (let yy = 0; yy < H; yy++) for (let xx = 0; xx < W; xx++) {
    const i = yy * W + xx, pi = yy * n + xx, v = labels[i];
    if (!valid[i] || v < 0) continue;
    const e = LIN[v], t = i * 3;
    lum[pi] = oppY(e[0] - tgt[t], e[1] - tgt[t + 1], e[2] - tgt[t + 2]);
    rg[pi] = oppRG(e[0] - tgt[t], e[1] - tgt[t + 1]);
    by[pi] = oppBY(e[0] - tgt[t], e[1] - tgt[t + 1], e[2] - tgt[t + 2]);
  }
  return { lum, rg, by };
}

// raw bin energy Σ_bins |X|²·H — the same accumulator visibility() divides
// by n²·W·H to get vrms². Takes a PADDED field, returns the raw sum + the
// spectrum (reused by the Q rebuild so the FFT is paid once).
function spectrumOf(field, n) {
  const re = new Float64Array(field), im = new Float64Array(n * n);
  OB.fft2dC(re, im, n);
  return { re, im };
}
function binEnergy(spec, T, n) {
  let sum = 0;
  for (let i = 0; i < n * n; i++) {
    const p2 = spec.re[i] * spec.re[i] + spec.im[i] * spec.im[i];
    sum += p2 * T[i];
  }
  return sum;
}

// Q = IDFT(DFT(x)·H)·n² (real: x real, H real&even ⇒ product Hermitian) and
// h·n², the two tables the O(1) swap algebra queries.
function filteredQ(spec, T, n) {
  const re = new Float64Array(spec.re), im = new Float64Array(spec.im);
  for (let i = 0; i < re.length; i++) { re[i] *= T[i]; im[i] *= T[i]; }
  OB.ifft2dC(re, im, n);
  const q = new Float64Array(re.length), c = n * n;
  for (let i = 0; i < re.length; i++) q[i] = re[i] * c; // fold n² in: E = Σ x·Q
  return q;
}
function kernelOf(T, n) {
  const re = new Float64Array(T), im = new Float64Array(n * n);
  OB.ifft2dC(re, im, n);
  const h = new Float64Array(re.length), c = n * n;
  for (let i = 0; i < re.length; i++) h[i] = re[i] * c;
  return h;
}

// ============================ B4 · VDS ============================
// result: Int32 palette indices (−1 = empty, never touched); src: per-cell
// RGBA bytes of the target grid; pal: palette ctx WITH .LIN (the pipeline
// already hands solvers the EFFECTIVE palette when phys is on — the physical
// covariance flows through unchanged). opts:
//   pitch, dist  viewing geometry, any consistent unit (the app passes mm) —
//                REQUIRED, and must match what the VIS panel judges with
//   rounds       scan passes (default 2)
//   k            candidate reach, Oklab top-k per cell (default 8)
//   seed         deterministic scan order (default 0)
//   rebase       pending-swap list bound before an FFT fold-back (default 32)
//   budget       hard cap on accepted swaps (default Infinity)
//   track        record per-round normalized energy into .hist
function vdsSolve(result, src, pal, W, H, opts) {
  const o = opts || {};
  const pitch = +o.pitch, dist = +o.dist;
  if (!(pitch > 0) || !(dist > 0) || !Number.isFinite(pitch) || !Number.isFinite(dist))
    throw new RangeError('vds: pitch and distance required (same unit), got ' + pitch + '/' + dist);
  if (!result || result.length !== W * H || !(W > 0 && H > 0))
    throw new RangeError('vds: result must be W×H indices (W,H > 0)');
  if (!src || src.length < W * H * 4)
    throw new RangeError('vds: src must be ≥4·W·H bytes (RGBA per cell)');
  let n = 1;
  while (n < Math.max(W, H)) n <<= 1;
  if (n > VDS_MAX)
    throw new RangeError('vds: grid too large for the solver FFT (n=' + n + '>' + VDS_MAX + ')');
  const rounds = o.rounds == null ? 2 : Math.max(1, o.rounds | 0);
  const rebaseEvery = o.rebase == null ? 32 : Math.max(1, o.rebase | 0);
  const budget = o.budget == null ? Infinity : Math.max(0, o.budget);
  // candidates + validity from the shared solver preparation (Oklab top-k)
  const P = SV.prepare(src, pal, W, H, o.k == null ? 8 : o.k | 0);
  const nPal = P.n, LIN = pal.LIN;
  if (!LIN || LIN.length < nPal)
    throw new RangeError('vds: palette ctx must carry .LIN triples (physical effectiveCtx or a flat palette)');
  for (let c = 0; c < nPal; c++) {
    const e = LIN[c];
    if (!Array.isArray(e) || e.length !== 3 || !e.every(v => Number.isFinite(v)))
      throw new RangeError('vds: LIN[' + c + '] is not a finite [r,g,b] linear triple');
  }
  // target decoded to linear light — the LUT is built from the same formula
  // observer.js's errorFieldOf evaluates (bit-identical values, no rounding)
  const total = W * H, tgt = new Float64Array(total * 3);
  for (let i = 0; i < total; i++) {
    const v = i * 4;
    tgt[i * 3] = CM.SRGB_LIN_LUT[src[v]]; tgt[i * 3 + 1] = CM.SRGB_LIN_LUT[src[v + 1]]; tgt[i * 3 + 2] = CM.SRGB_LIN_LUT[src[v + 2]];
  }
  // channel tables + kernels (built ONCE; geometry-fixed)
  const kDeg = (Math.PI / 180) * dist / pitch;
  const CH = [['lum', OB.gainLum], ['rg', OB.gainRG], ['by', OB.gainBY]];
  const T = {}, K = {}, k0 = {};
  for (const [name, gain] of CH) {
    T[name] = gainTable(gain, W, H, n, kDeg);
    K[name] = kernelOf(T[name], n);
    let s = 0; for (let i = 0; i < n * n; i++) s += T[name][i];
    k0[name] = s; // Σ_bins H — the swap quadratic term, Parseval of the kernel
  }
  const labels = Int32Array.from(result);
  // fields + spectra + Q base + raw energies at entry
  let XP = paddedFields(labels, LIN, tgt, P.valid, W, H, n);
  let SPEC = {}, Q = {}, Eraw = {};
  const rebuild = () => {
    XP = paddedFields(labels, LIN, tgt, P.valid, W, H, n);
    for (const [name] of CH) {
      SPEC[name] = spectrumOf(XP[name], n);
      Q[name] = filteredQ(SPEC[name], T[name], n);
      Eraw[name] = binEnergy(SPEC[name], T[name], n);
    }
  };
  rebuild();
  const norm = total * n * n; // raw → Σ vrms² (the visibility scale)
  const energyAt = () => (Eraw.lum + Eraw.rg + Eraw.by) / norm;
  const before = { total: energyAt(), ch: { lum: Eraw.lum / norm, rg: Eraw.rg / norm, by: Eraw.by / norm } };
  // Eraw IS the bookkeeping accumulator: it starts at the recomputed truth,
  // adds every accepted ΔE, and is re-anchored to a fresh FFT at each rebase.
  // Its drift against the final full recompute is pinned in the tests.
  // pending swap corrections: {pi, dy, drg, dby} — folded into Q queries
  let pending = [];
  let rebases = 0, swaps = 0;
  const rng = SV.rngFactory(o.seed == null ? 0 : o.seed | 0);
  const hist = o.track ? [before.total] : null;
  const cells = [];
  for (let i = 0; i < total; i++) if (P.valid[i]) cells.push(i);
  let stop = false;
  for (let round = 0; round < rounds && !stop; round++) {
    const seq = shuffleIdx(cells.length, rng);
    for (let si = 0; si < seq.length && !stop; si++) {
      const i = cells[seq[si]], cur = labels[i];
      if (cur < 0) continue;
      const py = (i / W) | 0, px = i % W, pi = py * n + px;
      // current Q per channel: base + pending corrections (circular kernel)
      const q = { lum: Q.lum[pi], rg: Q.rg[pi], by: Q.by[pi] };
      for (let j = 0; j < pending.length; j++) {
        const s = pending[j];
        // circular |p − p_j| on the padded grid, axis-wise
        let dyk = py - ((s.pi / n) | 0), dxk = px - (s.pi % n);
        if (dyk < 0) dyk += n; if (dxk < 0) dxk += n;
        const ki = dyk * n + dxk;
        q.lum += s.dy * K.lum[ki]; q.rg += s.drg * K.rg[ki]; q.by += s.dby * K.by[ki];
      }
      // best candidate by the exact O(1) swap cost
      let bestC = -1, bestE = 0, beY = 0, beRG = 0, beBY = 0;
      for (let j = 0; j < P.kk; j++) {
        const c = P.cand[i * P.kk + j];
        if (c < 0 || c >= nPal || c === cur) continue;
        const e = LIN[c], b = LIN[cur];
        const dr = e[0] - b[0], dg = e[1] - b[1], db = e[2] - b[2];
        const dy = oppY(dr, dg, db), drg = oppRG(dr, dg), dby = oppBY(dr, dg, db);
        const eY = 2 * dy * q.lum + dy * dy * k0.lum;
        const eRG = 2 * drg * q.rg + drg * drg * k0.rg;
        const eBY = 2 * dby * q.by + dby * dby * k0.by;
        const dE = eY + eRG + eBY;
        if (dE < bestE) { bestE = dE; bestC = c; beY = eY; beRG = eRG; beBY = eBY; }
      }
      if (bestC < 0) continue; // no candidate improves
      const tol = 1e-15 * (1 + Math.abs(Eraw.lum + Eraw.rg + Eraw.by));
      if (bestE >= -tol) continue;
      // accept: flip, record, accumulate the SAME arithmetic the test used
      const e = LIN[bestC], b = LIN[cur];
      const dr = e[0] - b[0], dg = e[1] - b[1], db = e[2] - b[2];
      pending.push({ pi, dy: oppY(dr, dg, db), drg: oppRG(dr, dg), dby: oppBY(dr, dg, db) });
      labels[i] = bestC;
      Eraw.lum += beY; Eraw.rg += beRG; Eraw.by += beBY;
      swaps++;
      if (pending.length >= rebaseEvery) { rebuild(); pending = []; rebases++; }
      if (swaps >= budget) stop = true;
    }
    if (o.track) hist.push(energyAt());
  }
  // authoritative exit energy: full FFT recompute of the FINAL grid
  XP = paddedFields(labels, LIN, tgt, P.valid, W, H, n);
  const after = { ch: {}, total: 0 };
  for (const [name] of CH) {
    const sp = spectrumOf(XP[name], n);
    after.ch[name] = binEnergy(sp, T[name], n) / norm;
  }
  after.total = after.ch.lum + after.ch.rg + after.ch.by;
  return {
    result: labels, swaps, rebases,
    energy: { before, after, book: energyAt(), hist },
  };
}

// deterministic Fisher–Yates on indices (same RNG family as solver.js — the
// scan order is reproducible from the seed alone)
function shuffleIdx(m, rng) {
  const a = new Int32Array(m);
  for (let i = 0; i < m; i++) a[i] = i;
  for (let i = m - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

export { vdsSolve, gainTable, paddedFields, kernelOf, VDS_MAX };
