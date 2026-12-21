'use strict';
/* A3 · dominant / nearest resample modes + dispatcher (bead-design-handoff L1).
   The area resampler (resample.test.js) dilutes minority detail into the mean;
   these two opt-in modes preserve it differently:
   - dominant: saliency-weighted mean, keep the nearest 65% cluster in Lab,
     linear-average the kept cluster -> the perceptually dominant color wins
     (a 2-black/2-white checker resolves to WHITE 255, not area's gray 188).
   - nearest: center-pixel sample, no blending (pixel-art crispness).
   Default behavior is untouched: resample(...,'area') === resampleLinear and an
   unknown mode falls back to area, so existing callers stay bit-identical. */
const assert = require('node:assert');
// require(esm): public/js modules are real ESM (node >= 20.19)
const RS = require('../public/js/resample.js');

const cell = (out, i) => [out[i * 4], out[i * 4 + 1], out[i * 4 + 2], out[i * 4 + 3]];
const eq = (a, b) => Buffer.from(a).equals(Buffer.from(b));

// ---- nearest: each dst cell takes the source pixel at its center ----
{
  // 2x2 -> 1x1: center maps to floor((0+0.5)*2/1)=1 on both axes -> px3
  const src = new Uint8ClampedArray([10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255, 100, 110, 120, 255]);
  assert.deepStrictEqual(cell(RS.resampleNearest(src, 2, 2, 1, 1), 0), [100, 110, 120, 255],
    'nearest 2x2->1x1 samples the center pixel (px3), never blends');
  // 1:1 is a byte-exact copy (no interpolation)
  const id = RS.resampleNearest(src, 2, 2, 2, 2);
  assert.deepStrictEqual(Array.from(id), Array.from(src), 'nearest 1:1 is bit-exact');
  // integral upscale replicates the anchored source pixel
  const up = RS.resampleNearest(new Uint8ClampedArray([90, 60, 30, 255]), 1, 1, 2, 2);
  for (let i = 0; i < 4; i++) assert.deepStrictEqual(cell(up, i), [90, 60, 30, 255], `nearest upscale cell ${i} replicates`);
}

// ---- dominant: the majority cluster wins, area's gray is rejected ----
{
  const checker = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255, 0, 0, 0, 255]);
  const dom = cell(RS.resampleDominant(checker, 2, 2, 1, 1), 0);
  const area = cell(RS.resampleLinear(checker, 2, 2, 1, 1), 0);
  assert.deepStrictEqual(dom, [255, 255, 255, 255], `dominant checker resolves to the bright cluster (got ${dom})`);
  assert.deepStrictEqual(area, [188, 188, 188, 255], 'fixture sanity: area dilutes the checker to 188');
  assert.notDeepStrictEqual(dom, area, 'dominant !== area on high-contrast content (the whole point)');
}

// ---- dominant: uniform source passes through unchanged ----
{
  const uni = new Uint8ClampedArray([90, 60, 30, 255, 90, 60, 30, 255, 90, 60, 30, 255, 90, 60, 30, 255]);
  assert.deepStrictEqual(cell(RS.resampleDominant(uni, 2, 2, 1, 1), 0), [90, 60, 30, 255], 'uniform dominant passthrough');
}

// ---- dominant: a faint minority pixel is dropped from the color cluster but
//      still counts toward mean coverage (alpha) ----
{
  // 3 opaque red + 1 blue at alpha 40 (< 0.35*255 = 89.25 -> skipped as invisible)
  const src = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 40, 255, 0, 0, 255, 255, 0, 0, 255]);
  const out = cell(RS.resampleDominant(src, 2, 2, 1, 1), 0);
  assert.deepStrictEqual([out[0], out[1], out[2]], [255, 0, 0], 'faint blue excluded from the dominant color');
  assert.strictEqual(out[3], 201, `alpha = mean coverage round(255*(3+40/255)/4) = 201 (got ${out[3]})`);
}

// ---- transparency: a cell with no visible pixel comes out (0,0,0,0) ----
{
  const tr = new Uint8ClampedArray(16); // 2x2, all alpha 0
  assert.deepStrictEqual(cell(RS.resampleDominant(tr, 2, 2, 1, 1), 0), [0, 0, 0, 0], 'dominant all-transparent -> zero');
  assert.deepStrictEqual(cell(RS.resampleNearest(tr, 2, 2, 1, 1), 0), [0, 0, 0, 0], 'nearest copies the transparent pixel');
}

// ---- dispatcher routes by mode; area + unknown stay bit-identical to linear ----
{
  const checker = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255, 0, 0, 0, 255]);
  const nn = new Uint8ClampedArray([10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255, 100, 110, 120, 255]);
  assert.ok(eq(RS.resample(checker, 2, 2, 1, 1, 'area'), RS.resampleLinear(checker, 2, 2, 1, 1)), "resample('area') === resampleLinear");
  assert.ok(eq(RS.resample(checker, 2, 2, 1, 1), RS.resampleLinear(checker, 2, 2, 1, 1)), 'resample() with no mode defaults to area (bit-identical)');
  assert.ok(eq(RS.resample(checker, 2, 2, 1, 1, 'bogus'), RS.resampleLinear(checker, 2, 2, 1, 1)), 'unknown mode falls back to area, never throws');
  assert.ok(eq(RS.resample(nn, 2, 2, 1, 1, 'nearest'), RS.resampleNearest(nn, 2, 2, 1, 1)), "resample('nearest') === resampleNearest");
  assert.ok(eq(RS.resample(checker, 2, 2, 1, 1, 'dominant'), RS.resampleDominant(checker, 2, 2, 1, 1)), "resample('dominant') === resampleDominant");
}

// ---- determinism: no RNG, repeated calls are byte-identical ----
{
  const checker = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255, 0, 0, 0, 255]);
  assert.ok(eq(RS.resampleDominant(checker, 2, 2, 1, 1), RS.resampleDominant(checker, 2, 2, 1, 1)), 'dominant is deterministic');
}

// ---- loud validation (same contract as resampleLinear) ----
{
  assert.throws(() => RS.resampleDominant(new Uint8ClampedArray(7), 2, 2, 1, 1),
    err => err instanceof RangeError && /needs >= 16 bytes/.test(err.message), 'dominant short src rejected');
  assert.throws(() => RS.resampleNearest(new Uint8ClampedArray(7), 2, 2, 1, 1),
    err => err instanceof RangeError && /needs >= 16 bytes/.test(err.message), 'nearest short src rejected');
  assert.throws(() => RS.resampleDominant(new Uint8ClampedArray(16), 2.5, 2, 1, 1),
    err => err instanceof RangeError && /non-negative integers/.test(err.message), 'dominant fractional dim rejected');
  assert.throws(() => RS.resampleNearest(new Uint8ClampedArray(16), -1, 2, 1, 1),
    err => err instanceof RangeError && /non-negative integers/.test(err.message), 'nearest negative dim rejected');
  // zero dimensions stay a legal degenerate (empty output, no throw)
  assert.strictEqual(RS.resampleDominant(new Uint8ClampedArray(0), 0, 0, 2, 2).length, 16, 'dominant zero-area -> zero-filled dst');
  assert.strictEqual(RS.resampleNearest(new Uint8ClampedArray(0), 0, 0, 2, 2).length, 16, 'nearest zero-area -> zero-filled dst');
}

console.log('   resample modes: nearest center-px / dominant cluster (checker 255 vs area 188) / dispatcher area-default / validation');