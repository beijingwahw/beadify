'use strict';
/* Cross-brand MIXED palette (混拼):
   - factory determinism (same ids -> identical order; explicit 'mix:a+b'
     equals a fresh build — the OG renderer and restores rely on this)
   - tier slices stay balanced across member brands (round-robin interleave)
   - measured benefit: full-palette nearest ΔE ~0.74x of the best single
     brand; subset K=12 ~0.81x (thresholds carry headroom)
   - pipeline runs end-to-end on a mixed palette with per-brand stock routing
   - OG server render resolves 'mix:...' palettes identically to the client */
const assert = require('node:assert');
const zlib = require('node:zlib');
// require(esm): public/js modules are real ESM (node >= 20.19)
const CM = require('../public/js/colormath.js');
const B = require('../public/js/brands.js');
const P = require('../public/js/pipeline.js');
const { Cloud } = require('../public/js/cloud.js');

function hsv2rgb(h, s, v) {
  const f = n => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)) };
  return [f(5) * 255, f(3) * 255, f(1) * 255];
}
function mkPal(entries) {
  const RGB = entries.map(e => CM.hexToRgb(e.hex));
  const LAB = CM.flatLab(RGB.map(([r, g, b]) => CM.rgbToLab(r, g, b)));
  const C = new Float64Array(LAB.length / 3);
  for (let i = 0; i < C.length; i++) { const o = i * 3; C[i] = Math.sqrt(LAB[o + 1] * LAB[o + 1] + LAB[o + 2] * LAB[o + 2]) }
  const LIN = RGB.map(([r, g, b]) => [CM.srgbToLinear(r), CM.srgbToLinear(g), CM.srgbToLinear(b)]);
  return { entries, RGB, LAB, C, LIN };
}

// ---- factory: registry, determinism, structure ----
{
  const mix = B.byId('mix');
  assert.ok(mix.mixed && mix.id === 'mix', "'mix' resolves to the live mixed brand");
  assert.strictEqual(mix.full, B.makeMixedBrand(mix.members).full, 'FULL size reproducible');
  // every entry is tagged with a real member brand
  mix.FULL.forEach(e => {
    assert.ok(e.brand && B.BYID[e.brand], `entry ${e.code} tagged with member brand`);
    assert.strictEqual(e.brandName, B.BYID[e.brand].name, 'brandName matches member');
  });
  // determinism: explicit id form rebuilds identically (twice, cached + fresh)
  const a = B.byId('mix:mard+youken');
  const b1 = B.makeMixedBrand(['mard', 'youken']);
  assert.deepStrictEqual(a.ORDER.map(e => e.brand + e.code), b1.ORDER.map(e => e.brand + e.code), 'explicit mix form is deterministic');
  assert.strictEqual(B.byId('mix:mard+youken'), a, 'explicit form cached (stable object identity)');
  // invalid members fall back to the default brand
  assert.strictEqual(B.byId('mix:nonsense').id, 'mard', 'garbage mix id falls back');
  // compat brands (same codes as MARD) are dropped from the union
  const withCompat = B.makeMixedBrand(['mard', 'doudou']);
  assert.deepStrictEqual(withCompat.members, ['mard'], 'compat brands do not double the union');
  // repeated ids collapse: 'mix:mard+mard' unions mard ONCE (a doubled union
  // wasted limited-color slots and double-counted shopping lists)
  const dup = B.byId('mix:mard+mard');
  const single = B.makeMixedBrand(['mard']);
  assert.strictEqual(dup.full, single.full, 'mix:mard+mard does not double the palette');
  assert.deepStrictEqual(dup.ORDER.map(e => e.brand + e.code), single.ORDER.map(e => e.brand + e.code),
    'mix:mard+mard order identical to a single-member union');
}

// ---- tier slices stay balanced across member brands ----
{
  const mix = B.makeMixedBrand(['mard', 'manman', 'youken', 'coco']);
  const pal = mix.buildPalette(96, true);
  const by = {};
  pal.forEach(e => by[e.brand] = (by[e.brand] || 0) + 1);
  const vals = Object.values(by);
  assert.strictEqual(vals.length, 4, 'all four members present in a 96-slice');
  assert.ok(Math.min(...vals) >= 96 / 4 - 8, `balanced interleave (min ${Math.min(...vals)} of 96)`);
  // nospec excludes special-material beads contributed by members
  const clean = mix.buildPalette(mix.full, true);
  clean.forEach(e => assert.ok(!e.special, 'clean slice has no special-material beads'));
  assert.strictEqual(clean.length, mix.fullClean, 'clean slice length = fullClean');
}

// ---- measured benefit: union beats every single brand ----
{
  const mard = mkPal(B.byId('mard').buildPalette(221, true));
  const youken = mkPal(B.byId('youken').buildPalette(408, true));
  const manman = mkPal(B.byId('manman').buildPalette(278, true));
  const coco = mkPal(B.byId('coco').buildPalette(291, true));
  const union = mkPal(B.makeMixedBrand(['mard', 'manman', 'youken', 'coco']).buildPalette(1167, true));
  const queries = [];
  for (let h = 0; h < 360; h += 5) {
    queries.push(hsv2rgb(h, 1, 1), hsv2rgb(h, 0.35, 0.85), hsv2rgb(h, 0.7, 0.35));
  }
  const meanD = pal => {
    const m = CM.createMatcher(pal.LAB, pal.C);
    let s = 0;
    for (const [r, g, b] of queries) {
      const l = CM.rgbToLab(r, g, b);
      const i = m(l[0], l[1], l[2]);
      s += CM.deltaE2000(l[0], l[1], l[2], pal.LAB[i * 3], pal.LAB[i * 3 + 1], pal.LAB[i * 3 + 2]);
    }
    return s / queries.length;
  };
  const best = Math.min(meanD(mard), meanD(youken), meanD(manman), meanD(coco));
  const mu = meanD(union);
  assert.ok(mu <= best * 0.85, `union beats best single brand by >=15% (${mu.toFixed(2)} vs ${best.toFixed(2)}, ratio ${(mu / best).toFixed(3)})`);
}

// ---- limited-color selection through the union ----
{
  const mard = mkPal(B.byId('mard').buildPalette(221, true));
  const union = mkPal(B.makeMixedBrand(['mard', 'manman', 'youken', 'coco']).buildPalette(1167, true));
  const W = 48, H = 48, src = new Uint8ClampedArray(W * H * 4);
  let i = 0;
  for (let h = 0; h < 360; h += 15) { const [r, g, b] = hsv2rgb(h, 0.9, 0.8); src[i++] = r; src[i++] = g; src[i++] = b; src[i++] = 255 }
  for (let p = 24; p < W * H; p++) { const j = (p * 7 % 24) * 4; src[p * 4] = src[j]; src[p * 4 + 1] = src[j + 1]; src[p * 4 + 2] = src[j + 2]; src[p * 4 + 3] = 255 }
  const err = (pal, set) => {
    let s = 0;
    for (let p = 0; p < W * H; p++) {
      const l = CM.rgbToLab(src[p * 4], src[p * 4 + 1], src[p * 4 + 2]);
      let m = Infinity;
      for (const bi of set) { const o = bi * 3; m = Math.min(m, CM.deltaE2000(l[0], l[1], l[2], pal.LAB[o], pal.LAB[o + 1], pal.LAB[o + 2])) }
      s += m;
    }
    return s / (W * H);
  };
  for (const K of [12, 24]) {
    const em = err(mard, P.pickSubset(src, W, H, K, mard.LAB, CM.createMatcher(mard.LAB, mard.C)));
    const eu = err(union, P.pickSubset(src, W, H, K, union.LAB, CM.createMatcher(union.LAB, union.C)));
    assert.ok(eu <= em * 0.95, `subset K=${K}: union <=0.95x mard (${eu.toFixed(2)} vs ${em.toFixed(2)})`);
  }
}

// ---- end-to-end pipeline on a mixed palette + per-brand stock routing ----
{
  const mixBrand = B.makeMixedBrand(['mard', 'youken']);
  const tier = mixBrand.tiers(true).includes(384) ? 384 : mixBrand.tiers(true)[1];
  const pal = mkPal(mixBrand.buildPalette(tier, true));
  const W = 24, H = 16, src = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [r, g, b] = hsv2rgb(x / W * 360, 0.8, 0.8);
    const i = (y * W + x) * 4; src[i] = r; src[i + 1] = g; src[i + 2] = b; src[i + 3] = 255;
  }
  // stock: zero out every mard entry -> the pattern must route to youken beads
  const stock = new Float64Array(pal.entries.length).fill(-1);
  pal.entries.forEach((e, i2) => { if (e.brand === 'mard') stock[i2] = 0 });
  const out = P.process({ src, gridW: W, gridH: H, mode: 'medium', maxColors: 0, stock, pal, onProgress: null });
  const used = new Set(Array.from(out.result).filter(v => v >= 0));
  assert.ok(used.size > 0, 'mixed pattern produced beads');
  used.forEach(v => assert.notStrictEqual(pal.entries[v].brand, 'mard', 'sold-out mard slot not used'));
}

// ---- OG renderer resolves 'mix:...' identically to the client palette ----
{
  const OG = require('../lib/ogimage.js');
  const mixIdStr = 'mix:mard+coco';
  const clientPal = B.byId(mixIdStr).buildPalette(192, true);
  const idx = new Int32Array([0, -1, 1, 0]);
  const png = OG.renderOg({ data: Cloud.encode(idx), grid_w: 2, grid_h: 2, brand: mixIdStr, tier: 192, nospec: true });
  assert.ok(png, 'renderOg with a mixed brand');
  // decode IDAT and compare bead centers against the CLIENT palette entries
  const w = png.readUInt32BE(16);
  const at = png.indexOf(Buffer.from('IDAT'));
  const data = zlib.inflateSync(png.subarray(at + 4, at + 4 + png.readUInt32BE(at - 4)));
  const get = (x, y) => { const o = y * (w * 3 + 1) + 1 + x * 3; return [data[o], data[o + 1], data[o + 2]] };
  const hexRgb = h => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255] };
  const bead = (col, row) => get(345 + col * 255 + 127, 60 + row * 255 + 127);
  assert.deepStrictEqual(bead(0, 0), hexRgb(clientPal[0].hex), 'OG cell(0,0) = client palette[0]');
  assert.deepStrictEqual(bead(0, 1), hexRgb(clientPal[1].hex), 'OG cell(0,1) = client palette[1]');
  assert.deepStrictEqual(bead(1, 0), [38, 34, 32], 'transparent cell renders hole color');
  // 4th cell of the 2x2 probe grid (idx[3]=0): the SAME palette entry may be
  // placed twice — a painter that reuses row 0's colors for row 1 (or drops
  // the last row) still passed with only 3 cells asserted
  assert.deepStrictEqual(bead(1, 1), hexRgb(clientPal[0].hex), 'OG cell(1,1) = client palette[0]');
}

console.log('   mixed palette: determinism + balance + measured wins + stock routing + OG');
