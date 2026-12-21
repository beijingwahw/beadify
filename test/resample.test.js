'use strict';
/* Linear-light area resampler: known-value fixtures.
   The headline numbers are the gamma-correctness canaries:
   - 50/50 black/white checkerboard -> sRGB 188 (NOT 128: averaging encoded
     values yields 127.5, ΔE 18.8 wrong)
   - starfield (3 dark + 1 bright px) -> 138 (encoded averaging says 78.8)
   - alpha edges stay the color of the VISIBLE pixel (premultiplied), never
     darkened by transparent neighbors */
const assert = require('node:assert');
// require(esm): public/js modules are real ESM (node >= 20.19)
const CM = require('../public/js/colormath.js');
const RS = require('../public/js/resample.js');

const px = (r, g, b, a = 255) => new Uint8ClampedArray([r, g, b, a]);
const cell = (out, i) => [out[i * 4], out[i * 4 + 1], out[i * 4 + 2], out[i * 4 + 3]];

// ---- identity is bit-exact ----
{
  const src = new Uint8ClampedArray(4 * 4 * 4);
  for (let i = 0; i < 16; i++) { src[i * 4] = (i * 37) & 255; src[i * 4 + 1] = (i * 91 + 5) & 255; src[i * 4 + 2] = (i * 53 + 11) & 255; src[i * 4 + 3] = i % 5 === 0 ? 0 : 255 }
  const out = RS.resampleLinear(src, 4, 4, 4, 4);
  assert.deepStrictEqual(Array.from(out), Array.from(src), '1:1 resample is a byte-exact copy');
}

// ---- checkerboard: the gamma-correctness canary ----
{
  const src = new Uint8ClampedArray([
    0, 0, 0, 255, 255, 255, 255, 255,
    255, 255, 255, 255, 0, 0, 0, 255,
  ]);
  const out = RS.resampleLinear(src, 2, 2, 1, 1);
  assert.strictEqual(out[0], 188, `checkerboard -> 188 (got ${out[0]}; sRGB-space averaging would say 128)`);
  assert.strictEqual(out[3], 255, 'fully opaque coverage');
}

// ---- starfield: bright detail on dark ground stays bright ----
{
  const src = new Uint8ClampedArray([
    20, 20, 20, 255, 20, 20, 20, 255, 20, 20, 20, 255, 255, 255, 255, 255,
  ]);
  const out = RS.resampleLinear(src, 4, 1, 1, 1);
  const expect = CM.linearToSrgb255((3 * CM.srgbToLinear(20) + CM.srgbToLinear(255)) / 4);
  assert.strictEqual(expect, 138, 'fixture sanity: expected value is 138');
  assert.strictEqual(out[0], 138, `starfield -> 138 (got ${out[0]}; encoded averaging says 79)`);
}

// ---- saturated color keeps its hue-weighted lightness ----
{
  const src = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 0, 255]);
  const out = RS.resampleLinear(src, 2, 1, 1, 1);
  // red channel: linear avg 0.5 -> 188; green/blue: 0
  assert.deepStrictEqual([out[0], out[1], out[2]], [188, 0, 0], 'red/black mix keeps gamma-correct channels');
}

// ---- alpha edge: premultiplied — transparent never darkens the visible ----
{
  const src = new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 0]);
  const out = RS.resampleLinear(src, 2, 1, 1, 1);
  assert.deepStrictEqual(cell(out, 0), [255, 255, 255, 128], 'half-covered white stays WHITE at alpha 128 (naive avg: 127 gray)');
}
{
  // soft alpha (50%): color unchanged, alpha averaged
  const src = new Uint8ClampedArray([200, 100, 50, 128, 200, 100, 50, 128]);
  const out = RS.resampleLinear(src, 2, 1, 1, 1);
  assert.deepStrictEqual(cell(out, 0), [200, 100, 50, 128], 'uniform semi-transparent passthrough');
  // fully transparent output cell
  const out2 = RS.resampleLinear(new Uint8ClampedArray(8), 2, 1, 2, 1);
  assert.deepStrictEqual(cell(out2, 1), [0, 0, 0, 0], 'all-transparent cell -> zero');
}

// ---- fractional edge weights (3 -> 2 downscale) ----
{
  const src = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 128, 128, 128, 255]);
  const out = RS.resampleLinear(src, 3, 1, 2, 1);
  // cell0 covers px0 (w1) + half of px1 (w0.5): linear (0 + 0.5)/1.5 = 1/3
  const e0 = CM.linearToSrgb255(1 / 3);
  assert.strictEqual(out[0], e0, `left cell = linearToSrgb(1/3) = ${e0}`);
  // cell1 covers half of px1 (0.5) + px2 (1): linear (0.5 + lin(128))/1.5
  const e1 = CM.linearToSrgb255((0.5 + CM.srgbToLinear(128)) / 1.5);
  assert.strictEqual(out[4], e1, `right cell matches weighted linear average (${e1})`);
}

// ---- integral upscale replicates exactly; uniform stays uniform ----
{
  const out = RS.resampleLinear(px(90, 60, 30), 1, 1, 3, 3);
  for (let i = 0; i < 9; i++) assert.deepStrictEqual(cell(out, i), [90, 60, 30, 255], `upscaled cell ${i} replicates`);
  const uni = new Uint8ClampedArray(6 * 4 * 4).fill(7);
  for (let i = 3; i < uni.length; i += 4) uni[i] = 255;
  const out2 = RS.resampleLinear(uni, 6, 4, 3, 2);
  for (let i = 0; i < 6; i++) assert.deepStrictEqual(cell(out2, i), [7, 7, 7, 255], 'uniform source stays uniform');
}

// ---- bad input fails loudly (P2-8: short buffers used to read out of bounds
// and silently paint black; fractional dims silently mis-mapped) ----
{
  assert.throws(() => RS.resampleLinear(new Uint8ClampedArray(7), 2, 2, 1, 1),
    err => err instanceof RangeError && /needs >= 16 bytes/.test(err.message), 'short src rejected');
  assert.throws(() => RS.resampleLinear(new Uint8ClampedArray(0), 1, 1, 1, 1),
    err => err instanceof RangeError && /too short|needs/.test(err.message), 'empty src for 1x1 rejected');
  assert.throws(() => RS.resampleLinear(new Uint8ClampedArray(16), 2.5, 2, 1, 1),
    err => err instanceof RangeError && /non-negative integers/.test(err.message), 'fractional srcW rejected');
  assert.throws(() => RS.resampleLinear(px(1, 1, 1), 1, 1, 1.5, 1),
    err => err instanceof RangeError && /non-negative integers/.test(err.message), 'fractional dstW rejected');
  assert.throws(() => RS.resampleLinear(px(1, 1, 1), -1, 1, 1, 1),
    err => err instanceof RangeError && /non-negative integers/.test(err.message), 'negative dimension rejected');
  // zero dimensions stay a legal degenerate (empty output, no throw)
  const z = RS.resampleLinear(new Uint8ClampedArray(0), 0, 0, 2, 2);
  assert.strictEqual(z.length, 16, 'zero-area src -> zero-filled dst is fine');
}

// ---- fractional UPscale (P3 零覆盖)：目标格小于源格、跨两源格的部分覆盖 ----
// 既有用例只覆盖整数放大（1→3，格点对齐，每格恰落一个源格）与缩小；分数
// 放大（sx=2/3）走 wx<1 的分数权重路径——中间格同时覆盖上一格的尾与下一
// 格的头，是边累加权重里唯一没被钉过的形态
{
  const src = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]);
  const out = RS.resampleLinear(src, 2, 1, 3, 1);
  assert.deepStrictEqual(Array.from(out.slice(0, 4)), [0, 0, 0, 255], 'frac upscale: edge cell anchored to src px0');
  assert.strictEqual(out[4], 188, `frac upscale: middle cell = linear 0.5 -> 188 (got ${out[4]})`);
  assert.deepStrictEqual(Array.from(out.slice(8, 12)), [255, 255, 255, 255], 'frac upscale: edge cell anchored to src px1');
  // 2D 分数：2x2 -> 3x3 棋盘，中心格四源格各占 1/9 面积 -> 线性 0.5 -> 188；
  // 四角格纯落在一个源格内（锚定）
  const cb = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255, 0, 0, 0, 255]);
  const o2 = RS.resampleLinear(cb, 2, 2, 3, 3);
  assert.strictEqual(o2[(1 * 3 + 1) * 4], 188, `frac upscale 2D: center cell covers 4 px at 1/9 area each -> 188 (got ${o2[(1 * 3 + 1) * 4]})`);
  assert.strictEqual(o2[0], 0, 'frac upscale 2D: corner (0,0) pure black');
  assert.strictEqual(o2[(2 * 3) * 4], 255, 'frac upscale 2D: corner (2,0) pure white');
  assert.strictEqual(o2[(2 * 3 + 2) * 4], 0, 'frac upscale 2D: corner (2,2) pure black');
}

// ---- 两种不同颜色的半透明混合（P3 零覆盖）----
// 既有用例只验「同色半透明直通」与「不透明+全透明」的预乘；两颗不同色都
// 半透明时按预乘合同：颜色 = 可见内容的 alpha×面积 加权线性均值（去预乘），
// alpha = 面积均值
{
  const src = new Uint8ClampedArray([255, 0, 0, 128, 0, 0, 255, 128]);
  const out = RS.resampleLinear(src, 2, 1, 1, 1);
  assert.deepStrictEqual(cell(out, 0), [188, 0, 188, 128],
    'red@a128 + blue@a128: each channel is the alpha-weighted linear mean (188), alpha stays 128');
  // 不对称 alpha：不透明红压过半透明蓝——颜色均值只在「可见内容」上取
  const s2 = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 128]);
  const o2 = RS.resampleLinear(s2, 2, 1, 1, 1);
  const aL = 1 + 128 / 255; // 可见面积（线性 alpha 权重和）
  const eR = CM.linearToSrgb255(1 / aL);
  const eB = CM.linearToSrgb255((128 / 255) / aL);
  const eA = Math.round(255 * aL / 2);
  assert.deepStrictEqual(cell(o2, 0), [eR, 0, eB, eA],
    `asymmetric alphas: opaque red dominates (${[eR, 0, eB, eA]})`);
}

// ---- non-square mixed ratio stays anchored (rows and cols independent) ----
{
  const src = new Uint8ClampedArray(6 * 2 * 4);
  for (let x = 0; x < 6; x++) { const v = x < 3 ? 255 : 0; for (let y = 0; y < 2; y++) { const o = (y * 6 + x) * 4; src[o] = v; src[o + 1] = v; src[o + 2] = v; src[o + 3] = 255 } }
  const out = RS.resampleLinear(src, 6, 2, 2, 1);
  // 3:1 bright:dark ratio per half -> cell0 = 255 (only bright), cell1 = 0
  assert.strictEqual(out[0], 255, 'left cell pure bright');
  assert.strictEqual(out[4], 0, 'right cell pure dark');
}

console.log('   linear-light area resample: checker 188 / starfield 138 / alpha premult / identity');
