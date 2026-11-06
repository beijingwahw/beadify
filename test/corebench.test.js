'use strict';
/* Core-algorithm benchmarks (v2 core):
   - subset selection: k-means++/Lloyd (pickSubset) vs median-cut (legacy) —
     mean nearest-ΔE of image samples to the chosen beads, same K
   - content-adaptive hue-preserving gamut mapping: engages only when the
     image is measurably out of gamut; photos must stay BIT-IDENTICAL
   - compressLab unit math; LUT palette self-mapping regression
   Thresholds carry measured headroom (v2/legacy ≈ 0.76–0.77; gamut hue
   ratio ≈ 0.82 on saturated art, dE ratio ≈ 1.18). */
const assert = require('node:assert');
// require(esm): public/js modules are real ESM (node >= 20.19)
const CM = require('../public/js/colormath.js');
const P = require('../public/js/pipeline.js');
const B = require('../public/js/brands.js');
assert.ok(P.pickSubsetLegacy, 'legacy comparator exported');

function hsv2rgb(h, s, v) {
  const f = n => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)) };
  return [f(5) * 255, f(3) * 255, f(1) * 255];
}
function mulberry32(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 } }
function mkPal(hexes) {
  // shared single-constructor context (colormath.buildPaletteCtx)
  return CM.buildPaletteCtx(hexes.map(hex => ({ hex })));
}
const hexOf = rgb => '#' + rgb.map(x => Math.round(x).toString(16).padStart(2, '0')).join('');
const hueOf = l => { let h = Math.atan2(l[2], l[1]) * 180 / Math.PI; return h < 0 ? h + 360 : h };

// ---- compressLab unit math ----
{
  const G = new Float64Array(24).fill(30); // uniform envelope: max chroma 30
  const out = new Float64Array(3);
  CM.compressLab(out, 50, 80, 0, G); // C=80 -> knee: 30 + 0.25*(80-30) = 42.5
  assert.strictEqual(out[0], 50, 'L untouched');
  assert.ok(Math.abs(out[1] - 42.5) < 1e-9 && Math.abs(out[2]) < 1e-9, `soft-knee chroma 42.5 (got ${out[1].toFixed(3)})`);
  const out2 = CM.compressLab(new Float64Array(3), 60, 40 * Math.cos(0.7), 40 * Math.sin(0.7), G);
  const h = Math.atan2(out2[2], out2[1]);
  assert.ok(Math.abs(h - 0.7) < 1e-12, 'hue exactly preserved');
  CM.compressLab(out, 50, 10, 5, G); // in-gamut
  assert.ok(out[1] === 10 && out[2] === 5, 'in-gamut passthrough');
  // near-neutral must not rotate (C<1e-6 guard)
  CM.compressLab(out, 50, 0, 0, G);
  assert.deepStrictEqual([out[0], out[1], out[2]], [50, 0, 0], 'neutral passthrough');
  // envelope accepts array-of-arrays too (dual-mode contract)
  const GArr = CM.buildGamutEnvelope([[50, 20, 0], [50, 0, 20], [80, 0, 0]]);
  const GFlat = CM.buildGamutEnvelope(CM.flatLab([[50, 20, 0], [50, 0, 20], [80, 0, 0]]));
  assert.deepStrictEqual(Array.from(GArr), Array.from(GFlat), 'envelope dual-mode identical');
}

// ---- subset benchmark: v2 vs legacy on clustered content ----
{
  const pal = mkPal((() => {
    const hx = [];
    for (let h = 0; h < 360; h += 30) for (const [s, v] of [[0.8, 0.8], [0.3, 0.6], [0.5, 0.95]])
      hx.push(hexOf(hsv2rgb(h, s, v)));
    return hx;
  })());
  const fullNearest = CM.createMatcher(pal.LAB, pal.C);
  const W = 48, H = 48, src = new Uint8ClampedArray(W * H * 4);
  const rnd = mulberry32(42);
  const clusters = [0, 60, 120, 180, 240, 300].map(h => hsv2rgb(h, 0.7, 0.8));
  for (let i = 0; i < W * H; i++) {
    const c = clusters[Math.floor(rnd() * 6)];
    const j = (rnd() - 0.5) * 30;
    src[i * 4] = Math.max(0, Math.min(255, c[0] + j));
    src[i * 4 + 1] = Math.max(0, Math.min(255, c[1] + j * 0.8));
    src[i * 4 + 2] = Math.max(0, Math.min(255, c[2] + j * 1.2));
    src[i * 4 + 3] = 255;
  }
  // mean nearest-ΔE of EVERY pixel to the chosen subset
  const err = set => {
    let s = 0;
    for (let i = 0; i < W * H; i++) {
      const l = CM.rgbToLab(src[i * 4], src[i * 4 + 1], src[i * 4 + 2]);
      let m = Infinity;
      for (const bi of set) { const o = bi * 3; m = Math.min(m, CM.deltaE2000(l[0], l[1], l[2], pal.LAB[o], pal.LAB[o + 1], pal.LAB[o + 2])) }
      s += m;
    }
    return s / (W * H);
  };
  for (const K of [4, 6]) {
    const v2 = P.pickSubset(src, W, H, K, pal.LAB, fullNearest);
    const lg = P.pickSubsetLegacy(src, W, H, K, pal.LAB, fullNearest);
    assert.strictEqual(v2.length, K, `K=${K}: v2 fills to K`);
    const ev2 = err(v2), elg = err(lg);
    // measured on this fixture (v4 multi-restart): K=4 0.577x, K=6 0.319x of
    // legacy (k-means++ + Teitz-Bart interchange; thresholds carry headroom)
    assert.ok(ev2 <= elg * (K === 4 ? 0.65 : 0.5), `K=${K}: v4 beats median-cut (${ev2.toFixed(2)} vs ${elg.toFixed(2)}, ratio ${(ev2 / elg).toFixed(3)})`);
  }
  // at high K both reach the no-gain ceiling: v2 must not be worse and should
  // not need MORE beads for the same error
  const v2 = P.pickSubset(src, W, H, 12, pal.LAB, fullNearest);
  const lg = P.pickSubsetLegacy(src, W, H, 12, pal.LAB, fullNearest);
  assert.ok(err(v2) <= err(lg) + 1e-9, 'K=12: v2 error not worse');
  assert.ok(v2.length <= lg.length, `K=12: v2 needs no extra beads (${v2.length} vs ${lg.length})`);
  // determinism (seeded k-means++ restarts AND seeded interchange)
  const again = P.pickSubset(src, W, H, 6, pal.LAB, fullNearest);
  assert.deepStrictEqual(again, P.pickSubset(src, W, H, 6, pal.LAB, fullNearest), 'v4 deterministic');

  // ---- K 边界（P3 零覆盖）：K=1 与 K≥palLen ----
  // K=1：interchangeRefine 对 K<2 直接返回 Infinity，四个 (seed×space)
  // 重启全部平手——pickSubset 的 `<=` 取首跑契约；仍必须给出恰好 1 个珠
  const palN = pal.LAB.length / 3;
  const one = P.pickSubset(src, W, H, 1, pal.LAB, fullNearest);
  assert.ok(Array.isArray(one) && one.length === 1, `K=1 yields exactly one bead (got ${JSON.stringify(one)})`);
  assert.ok(one[0] >= 0 && one[0] < palN, 'K=1 bead addresses the palette');
  assert.deepStrictEqual(one, P.pickSubset(src, W, H, 1, pal.LAB, fullNearest), 'K=1 deterministic (first restart wins the Infinity tie)');
  // K=palLen / K>palLen：全色板短路（0..n-1 原序），与 allow 门无关——
  // 门控调用方依赖这个「不浪费重启预算」的短路返回整板
  const all = P.pickSubset(src, W, H, palN, pal.LAB, fullNearest);
  assert.deepStrictEqual(all, Array.from({ length: palN }, (_, i) => i), 'K=palLen short-circuits to the whole palette');
  const over = P.pickSubset(src, W, H, palN + 25, pal.LAB, fullNearest);
  assert.deepStrictEqual(over, all, 'K>palLen clamps to the whole palette');
  const gatedAll = P.pickSubset(src, W, H, palN, pal.LAB, fullNearest, () => false);
  assert.deepStrictEqual(gatedAll, all, 'K>=palLen short-circuit is allow-independent');
}

// ---- v4 multi-restart: dense-palette benchmark (MARD 96) ----
// The default pickSubset runs 4 deterministic (seed x cluster-space) restarts
// and keeps the lowest true ΔE2000 set error. The single-run Lab variant is
// BY CONSTRUCTION one of the restarts, so default <= single-run always; the
// fixtures below prove the extra restarts buy real error on dense palettes
// (Lab's ΔE76 geometry and single seeds leave several ΔE on the table).
{
  const pal = mkPal(B.byId('mard').buildPalette(96, true).map(e => e.hex));
  const full = CM.createMatcher(pal.LAB, pal.C);
  const mk = (clusters, jitter, seed) => {
    const W = 64, H = 64, src = new Uint8ClampedArray(W * H * 4);
    const rnd = mulberry32(seed);
    for (let i = 0; i < W * H; i++) {
      const c = clusters[Math.floor(rnd() * clusters.length)];
      const j = (rnd() - 0.5) * jitter;
      src[i * 4] = Math.max(0, Math.min(255, c[0] + j));
      src[i * 4 + 1] = Math.max(0, Math.min(255, c[1] + j * 0.8));
      src[i * 4 + 2] = Math.max(0, Math.min(255, c[2] + j * 1.2));
      src[i * 4 + 3] = 255;
    }
    return { W, H, src };
  };
  const hue6 = mk([0, 60, 120, 180, 240, 300].map(h => hsv2rgb(h, 0.7, 0.8)), 30, 42);
  // Lab is least uniform in the blue-violet wedge: cluster content there plus
  // warm accents stresses the ΔE76 clustering geometry
  const bluewarm = mk([230, 248, 265, 30, 42].map(h => hsv2rgb(h, 0.78, 0.8)), 28, 7);
  const ramp = (() => {
    const W = 64, H = 64, src = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const [r, g, b] = hsv2rgb(x / W * 360, 0.65, 0.35 + 0.6 * (y / H));
      const i = (y * W + x) * 4; src[i] = r; src[i + 1] = g; src[i + 2] = b; src[i + 3] = 255;
    }
    return { W, H, src };
  })();
  const err = (f, set) => {
    let s = 0;
    for (let i = 0; i < f.W * f.H; i++) {
      const l = CM.rgbToLab(f.src[i * 4], f.src[i * 4 + 1], f.src[i * 4 + 2]);
      let m = Infinity;
      for (const bi of set) { const o = bi * 3; m = Math.min(m, CM.deltaE2000(l[0], l[1], l[2], pal.LAB[o], pal.LAB[o + 1], pal.LAB[o + 2])) }
      s += m;
    }
    return s / (f.W * f.H);
  };
  for (const [name, f] of [['hue6', hue6], ['bluewarm', bluewarm], ['ramp', ramp]]) {
    for (const [K, mustWin] of [[4, name === 'hue6'], [8, false]]) {
      const v4 = P.pickSubset(f.src, f.W, f.H, K, pal.LAB, full);
      const single = P.pickSubset(f.src, f.W, f.H, K, pal.LAB, full, null, CM.rgbToLab);
      const e4 = err(f, v4), es = err(f, single);
      assert.ok(e4 <= es + 1e-9, `${name} K=${K}: multi-restart never loses to single-run (${e4.toFixed(3)} vs ${es.toFixed(3)})`);
      // measured: hue6 K=4 gains ~6% (10.01 vs 10.65); asserted with headroom
      if (mustWin) assert.ok(e4 <= es * 0.97, `${name} K=${K}: restarts buy real error (${e4.toFixed(3)} vs ${es.toFixed(3)}, ratio ${(e4 / es).toFixed(3)})`);
    }
    const lg = P.pickSubsetLegacy(f.src, f.W, f.H, 8, pal.LAB, full);
    const ev4 = err(f, P.pickSubset(f.src, f.W, f.H, 8, pal.LAB, full)), elg = err(f, lg);
    // measured: hue6 0.625x of legacy; bluewarm is floor-limited (both methods
    // reach the palette's best coverage — non-regression only). ramp measured
    // 0.942x (12.06 vs 12.81) on the fully-opaque gradient after the 2026-11
    // alpha-index fixture fix (the old striped 1/4-opaque fixture read 0.930x);
    // the win on smooth gradients is real but slim, so ramp's threshold is
    // loosened to 0.99 for >=5% headroom while hue6 keeps the stricter 0.98
    if (name === 'bluewarm') assert.ok(ev4 <= elg + 1e-9, `${name} K=8: never worse than median-cut`);
    else assert.ok(ev4 <= elg * (name === 'ramp' ? 0.99 : 0.98), `${name} K=8: v4 beats median-cut on dense palette (${ev4.toFixed(3)} vs ${elg.toFixed(3)})`);
  }
}

// ---- matcher: sorted-L dual-window vs full-scan (exactness + speed) ----
{
  const big = mkPal(B.byId('youken').buildPalette(408, true).map(e => e.hex));
  const scan = CM.createScanMatcher(big.LAB, big.C);
  const sorted = CM.createMatcher(big.LAB, big.C);
  const rnd2 = mulberry32(31337);
  const far = [], near = [];
  for (let t = 0; t < 4000; t++) far.push(CM.rgbToLab(rnd2() * 255, rnd2() * 255, rnd2() * 255));
  for (let i = 0; i < 2000; i++) near.push(CM.rgbToLab(big.RGB[i % big.RGB.length][0], big.RGB[i % big.RGB.length][1], big.RGB[i % big.RGB.length][2]));
  // exactness: identical index or identical ΔE2000 distance on BOTH query sets
  let agree = 0, checked = 0;
  for (const q of far.concat(near)) {
    const a = scan(q[0], q[1], q[2]), b = sorted(q[0], q[1], q[2]);
    checked++;
    if (a === b) { agree++; continue; }
    const da = CM.deltaE2000(q[0], q[1], q[2], big.LAB[a * 3], big.LAB[a * 3 + 1], big.LAB[a * 3 + 2]);
    const db = CM.deltaE2000(q[0], q[1], q[2], big.LAB[b * 3], big.LAB[b * 3 + 1], big.LAB[b * 3 + 2]);
    if (Math.abs(da - db) < 1e-9) agree++;
  }
  assert.strictEqual(agree, checked, `sorted matcher is exact vs scan on ${checked} queries`);
  // palette self-mapping through the fast matcher. youken merges C197+M221,
  // so identical colors exist at multiple indices (#FFFFFF at 0 AND 8) — the
  // correct claim is DISTANCE equality, not index equality
  for (let i = 0; i < big.RGB.length; i++) {
    const [r, g, b] = big.RGB[i];
    const l = CM.rgbToLab(r, g, b);
    const got = sorted(l[0], l[1], l[2]);
    const d = CM.deltaE2000(l[0], l[1], l[2], big.LAB[got * 3], big.LAB[got * 3 + 1], big.LAB[got * 3 + 2]);
    assert.ok(d < 1e-9, `palette color ${i} resolves to an identical-color bead (got ${got}, dE ${d})`);
  }
  // speed. RECALIBRATED (P2-3): the CIE94 prefilter safety factor widened the
  // sorted matcher's pass-2 window |dL| <= 4·d* -> 6·d* (and the candidate
  // threshold by 1.5²), giving back its far/adversarial edge — measured
  // ~1.0-1.05x now (was 1.0-1.8x), with one 0.60x excursion observed under
  // background load.
  // 【纯计时门说明（P3）】速度本质上是计时量——不存在可从外部观测的确定
  // 性工作量指标（deltaE2000 调用次数封在模块内部）。为了把墙钟噪声从门
  // 里挤出去：near 比值改为 5 轮取中位数（单轮的一次性调度毛刺不再翻绿
  // 为红），并保留固定容差 5x——相对实测 13-24x 留 ≥2.4x 余量，容差取值
  // 与实测的差距即固定容差的依据。far 比值继续只记录不断言（0.5 下限曾
  // 落在观测到的 0.60x 毛刺之内——忙 CI 盒上的掷硬币失败）。
  const bench = (f, qs) => { const t0 = process.hrtime.bigint(); for (const q of qs) f(q[0], q[1], q[2]); return Number(process.hrtime.bigint() - t0) / 1e6 };
  for (const f of [scan, sorted]) for (let i = 0; i < 500; i++) f(...far[i % far.length].map((v, k) => v)); // warmup
  const median = a => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1] };
  const ratioMed = (qs, reps = 5) => {
    const rs = [];
    for (let i = 0; i < reps; i++) rs.push(bench(scan, qs) / bench(sorted, qs));
    return median(rs);
  };
  const farRatio = ratioMed(far);
  const nearRatio = ratioMed(near);
  // far is RECORDED, not gated: the far path has no exactness skin in this
  // game (both matchers return identical results, pinned above); only the
  // NEAR workload is the product claim, gated at the fixed 5x tolerance.
  console.log(`   far ratio (recorded, not asserted): ${farRatio.toFixed(2)}x`);
  assert.ok(nearRatio >= 5, `near-palette speedup >=5x (median of 5 reps, got ${nearRatio.toFixed(1)}x)`);
}

// ---- adaptive gamut mapping ----
{
  // sparse-anchor palette: pastel neutrals + 3 high-chroma beads
  const hx = [];
  for (let h = 0; h < 360; h += 30) hx.push(hexOf(hsv2rgb(h, 0.18, 0.75)));
  hx.push('#ffffff', '#c8c8c8', '#7d7d7d', '#3a3a3a', '#101010');
  for (const h of [40, 140, 300]) hx.push(hexOf(hsv2rgb(h, 1, 0.85)));
  const pal = mkPal(hx);
  const W = 24, H = 16, src = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [r, g, b] = hsv2rgb(x / (W - 1) * 360, 1, 1);
    const i = (y * W + x) * 4; src[i] = r; src[i + 1] = g; src[i + 2] = b; src[i + 3] = 255;
  }
  const score = res => {
    let he = 0, de = 0;
    for (let i = 0; i < W * H; i++) {
      const sl = CM.rgbToLab(src[i * 4], src[i * 4 + 1], src[i * 4 + 2]);
      const bR = pal.RGB[res[i]]; const bl = CM.rgbToLab(bR[0], bR[1], bR[2]);
      let dh = Math.abs(hueOf(sl) - hueOf(bl)); if (dh > 180) dh = 360 - dh;
      he += dh; de += CM.deltaE2000(sl[0], sl[1], sl[2], bl[0], bl[1], bl[2]);
    }
    return { hue: he / (W * H), dE: de / (W * H) };
  };
  const run = opt => P.process(Object.assign({ src, gridW: W, gridH: H, mode: 'medium', maxColors: 0, stock: null, pal, onProgress: null }, opt)).result;
  const off = score(run({ gamutMap: false }));
  const auto = score(run({}));           // adaptive default (forced-on compared below)
  assert.ok(auto.hue <= off.hue * 0.9, `saturated art: adaptive cuts hue error >=10% (${auto.hue.toFixed(2)} vs ${off.hue.toFixed(2)})`);
  assert.ok(auto.dE <= off.dE * 1.25, `hue win bounded: dE cost <=25% (${auto.dE.toFixed(2)} vs ${off.dE.toFixed(2)})`);
  assert.deepStrictEqual(run({}), run({ gamutMap: true }), 'adaptive engages fully out-of-gamut content');

  // photo-like content against a rich palette: adaptive MUST stay off
  // (bit-identical to the explicit opt-out — the zero-regression proof)
  const rich = mkPal(B.byId('mard').buildPalette(96, true).map(e => e.hex));
  const W2 = 48, H2 = 48, photo = new Uint8ClampedArray(W2 * H2 * 4);
  for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) {
    const band = Math.floor(x / 12);
    const rgb = band === 0 ? hsv2rgb(25, 0.5, 0.35 + 0.6 * (y / H2))
      : band === 1 ? hsv2rgb(210, 0.6, 0.4 + 0.55 * (y / H2))
        : band === 2 ? hsv2rgb(110, 0.55, 0.35 + 0.6 * (y / H2))
          : [255 * (1 - y / H2), 255 * (1 - y / H2), 255 * (1 - y / H2)];
    const i = (y * W2 + x) * 4; photo[i] = rgb[0]; photo[i + 1] = rgb[1]; photo[i + 2] = rgb[2]; photo[i + 3] = 255;
  }
  const a = P.process({ src: photo, gridW: W2, gridH: H2, mode: 'perfect', maxColors: 0, stock: null, pal: rich, onProgress: null }).result;
  const b = P.process({ src: photo, gridW: W2, gridH: H2, mode: 'perfect', maxColors: 0, stock: null, pal: rich, onProgress: null, gamutMap: false }).result;
  assert.deepStrictEqual(Array.from(a), Array.from(b), 'in-gamut photo: adaptive default is bit-identical to OFF');
}

// ---- stock-aware subset selection ----
{
  const rich = mkPal(B.byId('mard').buildPalette(96, true).map(e => e.hex));
  const W = 32, H = 32, src = new Uint8ClampedArray(W * H * 4);
  const rnd3 = mulberry32(7);
  const clusters = [0, 90, 180, 270].map(h => hsv2rgb(h, 0.75, 0.8));
  for (let i = 0; i < W * H; i++) {
    const c = clusters[Math.floor(rnd3() * 4)];
    const j = (rnd3() - 0.5) * 24;
    src[i * 4] = Math.max(0, Math.min(255, c[0] + j));
    src[i * 4 + 1] = Math.max(0, Math.min(255, c[1] + j * 0.9));
    src[i * 4 + 2] = Math.max(0, Math.min(255, c[2] + j * 1.1));
    src[i * 4 + 3] = 255;
  }
  const full = CM.createMatcher(rich.LAB, rich.C);
  const err = set => {
    let s = 0;
    for (let i = 0; i < W * H; i++) {
      const l = CM.rgbToLab(src[i * 4], src[i * 4 + 1], src[i * 4 + 2]);
      let m = Infinity;
      for (const bi of set) { const o = bi * 3; m = Math.min(m, CM.deltaE2000(l[0], l[1], l[2], rich.LAB[o], rich.LAB[o + 1], rich.LAB[o + 2])) }
      s += m;
    }
    return s / (W * H);
  };
  const K = 4;
  const want = P.pickSubset(src, W, H, K, rich.LAB, full); // ungated wish list
  // adversarial stock: exactly the wanted beads are sold out
  const stock = new Float64Array(rich.LAB.length / 3).fill(-1);
  for (const i of want) stock[i] = 0;
  const allow = i => stock[i] < 0 || stock[i] > 0;
  const gated = P.pickSubset(src, W, H, K, rich.LAB, full, allow);
  assert.strictEqual(gated.length, K, 'gated selection still fills K');
  gated.forEach(i => assert.ok(allow(i), `gated bead ${i} is in stock`));
  // old behavior emulation: sold-out wishlist beads substituted by their
  // nearest in-stock bead; gated selection must beat that by a real margin
  const stockFull = CM.createMatcher(rich.LAB, rich.C, allow);
  const old = [...new Set(want.map(i => {
    if (allow(i)) return i;
    const l = [rich.LAB[i * 3], rich.LAB[i * 3 + 1], rich.LAB[i * 3 + 2]];
    return stockFull(l[0], l[1], l[2]);
  }))];
  const eo = err(old), eg = err(gated);
  assert.ok(eg <= eo * 0.95, `gated beats substituted wishlist (${eg.toFixed(2)} vs ${eo.toFixed(2)})`);
  // end-to-end: process with stock + maxColors — no used index is sold out
  const res = P.process({ src, gridW: W, gridH: H, mode: 'medium', maxColors: K, stock, pal: rich, onProgress: null }).result;
  const used = new Set(Array.from(res).filter(v => v >= 0));
  assert.ok(used.size > 0, 'pattern uses beads');
  used.forEach(v => assert.ok(stock[v] !== 0, `used bead ${v} was sold out`));
}

// ---- LUT regression: every palette color maps to itself through the LUT ----
{
  const rich = mkPal(B.byId('mard').buildPalette(96, true).map(e => e.hex));
  for (let i = 0; i < rich.RGB.length; i++) {
    const [r, g, b] = rich.RGB[i];
    const out = P.process({ src: new Uint8ClampedArray([r, g, b, 255]), gridW: 1, gridH: 1, mode: 'medium', maxColors: 0, stock: null, pal: rich, onProgress: null });
    assert.strictEqual(out.result[0], i, `palette color ${i} self-maps through the LUT`);
  }
}

console.log('   subset(kmeans++ vs median-cut) + adaptive gamut + compressLab + LUT self-map');
