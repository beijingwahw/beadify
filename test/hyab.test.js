'use strict';
/* L2 hybrid matching metric: HyAB + the hybrid blend, and their routing through
   the pipeline. HyAB = |ΔL*| + hypot(Δa*,Δb*) (cheap, far-region stable);
   hybrid = 0.72·ΔE2000 + 0.28·(HyAB/3). Both are Lab-space distances with no
   calibrated prefilter bound, so they use an EXACT full-scan matcher (opt-in;
   the default CIEDE2000 keeps its fast two-stage matcher). 限色 subset selection
   always stays on the ΔE2000 objective regardless of the per-pixel metric. */
const assert = require('node:assert');
const CM = require('../public/js/colormath.js');
const BP = require('../public/js/pipeline.js');

// ---- HyAB known values ----
{
  assert.strictEqual(CM.hyab(50, 0, 0, 60, 0, 0), 10, 'pure lightness delta = |ΔL|');
  assert.strictEqual(CM.hyab(50, 3, 4, 50, 0, 0), 5, 'pure chroma delta = hypot(3,4)');
  assert.strictEqual(CM.hyab(50, 20, -10, 50, 20, -10), 0, 'identical color = 0');
  // hybrid blend matches its definition exactly
  const L1 = 55, a1 = 12, b1 = -8, L2 = 48, a2 = -3, b2 = 20;
  const expect = 0.72 * CM.deltaE2000(L1, a1, b1, L2, a2, b2) + 0.28 * CM.hyab(L1, a1, b1, L2, a2, b2) / 3;
  assert.strictEqual(CM.hybridDeltaE(L1, a1, b1, L2, a2, b2), expect, 'hybrid = 0.72·ΔE00 + 0.28·HyAB/3');
}

// ---- exact full-scan matchers agree with a brute-force reference ----
{
  const LAB = new Float64Array([50, 20, -10, 60, -5, 30, 30, 0, 0, 80, 10, 10]);
  const brute = (dist, L, a, b, allow) => {
    let best = -1, min = Infinity;
    for (let i = 0; i < LAB.length / 3; i++) {
      if (allow && !allow(i)) continue;
      const d = dist(L, a, b, LAB[i * 3], LAB[i * 3 + 1], LAB[i * 3 + 2]);
      if (d < min) { min = d; best = i; }
    }
    return best;
  };
  const hm = CM.createHybridMatcher(LAB), ym = CM.createHyabMatcher(LAB);
  for (const [L, a, b] of [[50, 20, -10], [62, -4, 28], [10, 5, 5], [75, 12, 8]]) {
    assert.strictEqual(hm(L, a, b), brute(CM.hybridDeltaE, L, a, b), `hybrid exact nearest at (${L},${a},${b})`);
    assert.strictEqual(ym(L, a, b), brute(CM.hyab, L, a, b), `hyab exact nearest at (${L},${a},${b})`);
  }
  // allow gate scopes the scan
  const gated = CM.createHyabMatcher(LAB, i => i !== 0);
  assert.strictEqual(gated(50, 20, -10), brute(CM.hyab, 50, 20, -10, i => i !== 0), 'allow gate honored');
  assert.notStrictEqual(gated(50, 20, -10), 0, 'excluded bead never returned');
  // empty palette -> -1 (createMatcher contract)
  assert.strictEqual(CM.createHyabMatcher(new Float64Array(0))(50, 0, 0), -1, 'empty palette returns -1');
  assert.strictEqual(CM.createHybridMatcher([])(50, 0, 0), -1, 'empty boxed palette returns -1');
}

// ---- pipeline routing ----
const mkPal = rgb => {
  const RGB = rgb, n = RGB.length, LAB = new Float64Array(n * 3), LIN = [], C = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const [r, g, b] = RGB[i], l = CM.rgbToLab(r, g, b);
    LAB[i * 3] = l[0]; LAB[i * 3 + 1] = l[1]; LAB[i * 3 + 2] = l[2];
    LIN.push([CM.srgbToLinear(r), CM.srgbToLinear(g), CM.srgbToLinear(b)]);
    C[i] = Math.hypot(l[1], l[2]);
  }
  return { LAB, RGB, LIN, C };
};
const pal = mkPal([[255, 255, 255], [0, 0, 0], [255, 0, 0], [0, 0, 255], [0, 255, 0], [128, 128, 128]]);
const W = 16, H = 16, src = new Uint8ClampedArray(W * H * 4);
for (let i = 0; i < W * H; i++) { const v = Math.round(255 * (i % W) / (W - 1)); src[i * 4] = v; src[i * 4 + 1] = v; src[i * 4 + 2] = v; src[i * 4 + 3] = 255; }
const diff = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; };

{
  // default metric is unchanged: undefined === explicit de2000 (bit-identical)
  const d0 = BP.process({ src, gridW: W, gridH: H, mode: 'medium', pal, metric: 'de2000' }).result;
  const dU = BP.process({ src, gridW: W, gridH: H, mode: 'medium', pal }).result;
  assert.strictEqual(diff(d0, dU), 0, 'metric routing leaves the default bit-identical');
  // hybrid + hyab produce valid grids
  const hy = BP.process({ src, gridW: W, gridH: H, mode: 'medium', pal, metric: 'hybrid' }).result;
  const ya = BP.process({ src, gridW: W, gridH: H, mode: 'medium', pal, metric: 'hyab' }).result;
  assert.ok(Array.from(hy).every(v => v >= 0 && v < 6), 'hybrid grid addresses the palette');
  assert.ok(Array.from(ya).every(v => v >= 0 && v < 6), 'hyab grid addresses the palette');
  // HyAB genuinely re-ranks vs ΔE2000 on this content (not a silent fallback)
  assert.ok(diff(ya, d0) > 0, 'hyab selects different beads than de2000 on graded content');
  // an unknown metric still falls back to de2000 (typo guard, no throw)
  const typo = BP.process({ src, gridW: W, gridH: H, mode: 'medium', pal, metric: 'hybird' }).result;
  assert.strictEqual(diff(typo, d0), 0, 'unknown metric falls back to de2000');
}

{
  // 限色 selection stays on ΔE2000 and still caps the color count under hybrid
  const out = BP.process({ src, gridW: W, gridH: H, mode: 'perfect', pal, metric: 'hybrid', maxColors: 3 });
  assert.ok(out.sub > 0 && out.sub <= 3, `hybrid + maxColors caps the subset (${out.sub} <= 3)`);
  const used = new Set(Array.from(out.result).filter(v => v >= 0));
  assert.ok(used.size <= 3, 'at most 3 distinct beads survive limiting');
}

console.log('   HyAB/hybrid: known values / exact matchers / allow gate / pipeline routing / default unchanged');