'use strict';
/* L3 dither kernels (perfect tier): 'fs' (serpentine Floyd-Steinberg, default),
   'blue' (blue-noise rank mask), 'bayer' (8x8 ordered), 'none' (nearest color).
   The contract that protects the existing suite: 'fs' and an absent dither opt
   are BIT-IDENTICAL, and the default path is untouched. Ordered/blue add a
   per-cell threshold offset gated by the SAME activity gate as FS — so a fully
   FLAT image gets zero dither under every kernel (the edge gate), while a
   gradient separates the kernels. All kernels are deterministic. */
const assert = require('node:assert');
const BP = require('../public/js/pipeline.js');
const CM = require('../public/js/colormath.js');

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
const W = 16, H = 16;
const gradient = new Uint8ClampedArray(W * H * 4);
for (let i = 0; i < W * H; i++) { const v = Math.round(255 * (i % W) / (W - 1)); gradient[i * 4] = v; gradient[i * 4 + 1] = v; gradient[i * 4 + 2] = v; gradient[i * 4 + 3] = 255; }
const run = (src, dither, mode = 'perfect') => BP.process({ src, gridW: W, gridH: H, mode, pal, dither }).result;
const diff = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; };

// ---- default === 'fs' (bit-identical), the regression guard ----
{
  const def = BP.process({ src: gradient, gridW: W, gridH: H, mode: 'perfect', pal }).result;
  const fs = run(gradient, 'fs');
  assert.strictEqual(diff(def, fs), 0, "absent dither opt === 'fs' (bit-identical default)");
  // an unknown kernel falls back to fs (typo guard)
  assert.strictEqual(diff(run(gradient, 'floyd'), fs), 0, 'unknown dither falls back to fs');
}

// ---- the kernels separate on a gradient ----
{
  const fs = run(gradient, 'fs'), blue = run(gradient, 'blue'), bayer = run(gradient, 'bayer'), none = run(gradient, 'none');
  assert.ok(diff(blue, fs) > 0, 'blue noise differs from FS on a gradient');
  assert.ok(diff(bayer, fs) > 0, 'Bayer differs from FS on a gradient');
  assert.ok(diff(none, fs) > 0, 'no-dither differs from FS on a gradient');
  assert.ok(diff(blue, bayer) > 0, 'blue noise and Bayer are distinct kernels');
  for (const [name, g] of [['blue', blue], ['bayer', bayer], ['none', none]])
    assert.ok(Array.from(g).every(v => v >= -1 && v < 6), `${name} grid addresses the palette`);
}

// ---- determinism: blue noise is seeded, repeat runs are byte-identical ----
{
  assert.strictEqual(diff(run(gradient, 'blue'), run(gradient, 'blue')), 0, 'blue noise deterministic');
  assert.strictEqual(diff(run(gradient, 'bayer'), run(gradient, 'bayer')), 0, 'Bayer deterministic');
}

// ---- edge gate: a FLAT image gets zero dither under every kernel ----
{
  const flat = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) { flat[i * 4] = 100; flat[i * 4 + 1] = 150; flat[i * 4 + 2] = 200; flat[i * 4 + 3] = 255; }
  const fs = run(flat, 'fs');
  assert.strictEqual(diff(run(flat, 'blue'), fs), 0, 'flat image: blue noise gated off (=== FS)');
  assert.strictEqual(diff(run(flat, 'bayer'), fs), 0, 'flat image: Bayer gated off (=== FS)');
  assert.strictEqual(diff(run(flat, 'none'), fs), 0, 'flat image: no-dither === FS');
  // a flat field collapses to a single bead color
  assert.strictEqual(new Set(Array.from(fs).filter(v => v >= 0)).size, 1, 'flat field uses one bead');
}

// ---- dither is a PERFECT-tier knob: medium ignores it ----
{
  const mDef = BP.process({ src: gradient, gridW: W, gridH: H, mode: 'medium', pal }).result;
  assert.strictEqual(diff(run(gradient, 'blue', 'medium'), mDef), 0, 'medium tier ignores the dither opt');
}

// ---- transparency preserved: empty pegs stay -1 under every kernel ----
{
  const half = new Uint8ClampedArray(gradient);
  for (let i = 0; i < W * H; i += 2) half[i * 4 + 3] = 0; // checkerboard of transparent pegs
  for (const k of ['fs', 'blue', 'bayer', 'none']) {
    const g = run(half, k);
    for (let i = 0; i < W * H; i += 2) assert.strictEqual(g[i], -1, `${k}: transparent peg stays empty`);
  }
}

console.log('   dither kernels: fs===default / blue·bayer·none separate / determinism / flat edge-gate / perfect-only');