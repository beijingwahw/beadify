'use strict';
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
// require(esm): public/js modules are real ESM (node >= 20.19)
const A = require('../public/js/appearance.js');
const CM = require('../public/js/colormath.js');
assert.ok(A, 'appearance module exported');

// ---- oracle fixture: generated from colour-science (tools/oracle/gen_reference.py);
// tolerances carry measured headroom (~3x the observed max deviation, which
// comes from colour's 4-decimal IEC sRGB->XYZ matrix vs our full-precision one)
const R = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'tools', 'oracle', 'appearance_reference.json'), 'utf8'));

// ---- OKLab (Ottosson 2020) ----
{
  for (let i = 0; i < R.grid.length; i++) {
    const [r, g, b] = R.grid[i];
    const ok = A.rgbToOklab(r, g, b);
    for (let k = 0; k < 3; k++)
      assert.ok(Math.abs(ok[k] - R.oklab[i][k]) < 5e-4, `oklab[${i}] (${r},${g},${b}) comp${k}: ${ok[k]} vs ${R.oklab[i][k]}`);
    // roundtrip: OKLab -> sRGB reproduces the input to quantization
    const back = A.oklabToSrgb255(ok[0], ok[1], ok[2]);
    for (let k = 0; k < 3; k++)
      assert.ok(Math.abs(back[k] - R.grid[i][k]) <= 1, `oklab roundtrip (${r},${g},${b}) comp${k}: ${back[k]}`);
  }
  // Ottosson's own published vector for linear-sRGB red (direct-matrix path)
  const red = A.rgbToOklab(255, 0, 0);
  assert.ok(Math.abs(red[0] - 0.6279636) < 1e-5 && Math.abs(red[1] - 0.2248639) < 1e-5 && Math.abs(red[2] - 0.1258463) < 1e-5,
    `Ottosson red OKLab pinned (${red.map(v => v.toFixed(7))})`);
  // structural: white L=1 a=b=0; grays are achromatic
  const w = A.rgbToOklab(255, 255, 255);
  assert.ok(Math.abs(w[0] - 1) < 1e-6 && Math.abs(w[1]) < 1e-6 && Math.abs(w[2]) < 1e-6, 'white is (1,0,0)');
  const gray = A.rgbToOklab(128, 128, 128);
  assert.ok(Math.abs(gray[1]) < 1e-6 && Math.abs(gray[2]) < 1e-6, 'gray is achromatic');
}

// ---- ICtCp (BT.2100-2 PQ, Dolby 2016 form) ----
{
  let lastI = -1;
  for (let i = 0; i < R.grid.length; i++) {
    const [r, g, b] = R.grid[i];
    const it = A.rgbToIctcp(r, g, b);
    for (let k = 0; k < 3; k++)
      assert.ok(Math.abs(it[k] - R.ictcp[i][k]) < 1e-4, `ictcp[${i}] (${r},${g},${b}) comp${k}: ${it[k]} vs ${R.ictcp[i][k]}`);
  }
  // intensity axis tracks luminance monotonically on the gray ramp
  for (const v of [0, 32, 64, 96, 128, 160, 192, 224, 255]) {
    const I = A.rgbToIctcp(v, v, v)[0];
    assert.ok(I > lastI, `ICtCp I monotonic at ${v}`);
    lastI = I;
  }
}

// ---- ΔE_ITP (BT.2124: T = 0.5·CT only, then 720·sqrt over the triple) ----
{
  assert.strictEqual(A.deltaEITP([12, 200, 77], [12, 200, 77]), 0, 'identical colors: dE 0');
  for (let i = 0; i < R.pairs.ids.length; i++) {
    const [a, b] = R.pairs.ids[i];
    const got = A.deltaEITP(R.grid[a], R.grid[b]);
    assert.ok(Math.abs(got - R.pairs.de_itp[i]) < 0.1, `dE_ITP pair ${i}: ${got.toFixed(4)} vs ${R.pairs.de_itp[i].toFixed(4)}`);
  }
}

// ---- Hellwig & Fairchild (2022) ----
{
  for (const cond of R.hellwig) {
    const K = A.buildHellwigCond(cond.L_A, cond.Y_b);
    for (let i = 0; i < R.grid.length; i++) {
      const [r, g, b] = R.grid[i];
      const hw = A.rgbToHellwig(r, g, b, K);
      const e = cond.rows[i];
      assert.ok(Math.abs(hw.J - e[0]) < 0.02, `J[${i}] L_A=${cond.L_A}: ${hw.J.toFixed(4)} vs ${e[0].toFixed(4)}`);
      assert.ok(Math.abs(hw.C - e[1]) < 0.03, `C[${i}]: ${hw.C} vs ${e[1]}`);
      // hue is atan2 noise near achromatic — only pinned when M is meaningful
      if (e[4] > 0.5) {
        let dh = Math.abs(hw.h - e[2]); if (dh > 180) dh = 360 - dh;
        assert.ok(dh < 0.15, `h[${i}]: ${hw.h.toFixed(3)} vs ${e[2].toFixed(3)}`);
      }
      assert.ok(Math.abs(hw.Q - e[3]) < 0.03, `Q[${i}]: ${hw.Q} vs ${e[3]}`);
      assert.ok(Math.abs(hw.M - e[4]) < 0.04, `M[${i}]: ${hw.M} vs ${e[4]}`);
      // s = 100·M/Q is 0/0 noise at exact black and amplifies the tiny M/Q
      // deviations by 100/Q — pinned only for Q>1 with a wider band
      if (e[3] > 1) assert.ok(Math.abs(hw.s - e[5]) < 0.2, `s[${i}]: ${hw.s} vs ${e[5]}`);
      assert.ok(Math.abs(hw.JHK - e[6]) < 0.02, `J_HK[${i}]: ${hw.JHK} vs ${e[6]}`);
      assert.ok(Math.abs(hw.QHK - e[7]) < 0.03, `Q_HK[${i}]: ${hw.QHK} vs ${e[7]}`);
    }
  }
  // endpoints & condition-dependence
  const k64 = A.buildHellwigCond(64, 20);
  const k318 = A.buildHellwigCond(318.31, 20);
  assert.ok(Math.abs(A.rgbToHellwig(0, 0, 0, k64).J) < 1e-9, 'black J=0');
  // 7-digit matrix constants sum to 1.0000001, so white lands within 2e-4
  assert.ok(Math.abs(A.rgbToHellwig(255, 255, 255, k64).J - 100) < 2e-4, 'white J≈100');
  // the CAM is genuinely viewing-condition dependent (not a fixed transform)
  assert.notStrictEqual(k64.FL, k318.FL);
  assert.ok(Math.abs(A.rgbToHellwig(240, 73, 53, k64).J - A.rgbToHellwig(240, 73, 53, k318).J) > 0.05,
    'J depends on adapting luminance');
  // Helmholtz-Kohlrausch: saturated colors gain perceived lightness
  const red = A.rgbToHellwig(255, 0, 0, k64);
  assert.ok(red.JHK > red.J + 1, `HK effect lifts red lightness (${red.JHK.toFixed(2)} > ${red.J.toFixed(2)})`);
  // jab coords = J and the M·(cos h, sin h) plane (spot-check vs full correlates)
  const jab = A.rgbToHellwigJab(255, 0, 0, k64);
  assert.ok(Math.abs(jab[0] - red.J) < 1e-9 && Math.abs(Math.hypot(jab[1], jab[2]) - red.M) < 1e-9, 'jab consistent with correlates');
}

// ---- ΔE pairs: OK / Hellwig vs oracle; CIEDE2000 cross-check on the same fixture ----
{
  for (let i = 0; i < R.pairs.ids.length; i++) {
    const [a, b] = R.pairs.ids[i];
    const ra = R.grid[a], rb = R.grid[b];
    const ok = A.deltaEOK(A.rgbToOklab(ra[0], ra[1], ra[2]), A.rgbToOklab(rb[0], rb[1], rb[2]));
    assert.ok(Math.abs(ok - R.pairs.de_ok[i]) < 3e-4, `dE_OK pair ${i}`);
    const dh = A.deltaEHellwig(ra, rb);
    assert.ok(Math.abs(dh - R.pairs.de_hellwig[i]) < 0.05, `dE_Hellwig pair ${i}: ${dh.toFixed(4)} vs ${R.pairs.de_hellwig[i].toFixed(4)}`);
    const la = CM.rgbToLab(ra[0], ra[1], ra[2]), lb = CM.rgbToLab(rb[0], rb[1], rb[2]);
    const d2 = CM.deltaE2000(la[0], la[1], la[2], lb[0], lb[1], lb[2]);
    assert.ok(Math.abs(d2 - R.pairs.de2000[i]) < 0.03, `CIEDE2000 cross-check pair ${i}`);
  }
  // all four metrics should broadly agree on ordering (Spearman vs ΔE2000 >= 0.9)
  const spearman = (x, y) => {
    const rank = a => a.map((v, i) => [v, i]).sort((p, q) => p[0] - q[0]).map(([, i], r) => [i, r]).sort((p, q) => p[0] - q[0]).map(([, r]) => r);
    const rx = rank(x), ry = rank(y);
    const n = x.length, mx = rx.reduce((s, v) => s + v) / n, my = ry.reduce((s, v) => s + v) / n;
    let num = 0, dx = 0, dy = 0;
    for (let i = 0; i < n; i++) { num += (rx[i] - mx) * (ry[i] - my); dx += (rx[i] - mx) ** 2; dy += (ry[i] - my) ** 2; }
    return num / Math.sqrt(dx * dy);
  };
  // broad agreement, not identity: measured rho on this fixture is
  // OK 0.853 / ITP 0.869 / Hellwig 0.905 (rank noise from near-zero pairs)
  for (const [name, vals] of [['OK', R.pairs.de_ok], ['ITP', R.pairs.de_itp], ['Hellwig', R.pairs.de_hellwig]]) {
    const rho = spearman(vals, R.pairs.de2000);
    assert.ok(rho >= 0.8, `${name} rank-correlates with ΔE2000 (rho=${rho.toFixed(3)})`);
  }
}

// ---- Euclidean matcher: exact vs brute force, with allow predicate ----
{
  function mulberry32(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 } }
  const rnd = mulberry32(99);
  const N = 150, P = [];
  for (let i = 0; i < N; i++) P.push([rnd(), rnd() * 0.4 - 0.2, rnd() * 0.4 - 0.2]);
  const { flatLab } = CM;
  for (const repr of ['array', 'flat']) {
    const F = repr === 'flat' ? flatLab(P) : P;
    const mask = P.map(() => rnd() < 0.6);
    for (const allow of [undefined, i => mask[i]]) {
      const m = A.createEuclidMatcher(F, allow);
      for (let t = 0; t < 300; t++) {
        const q = [rnd(), rnd() * 0.4 - 0.2, rnd() * 0.4 - 0.2];
        let best = -1, bd = Infinity;
        for (let i = 0; i < N; i++) {
          if (allow && !allow(i)) continue;
          const d = (P[i][0] - q[0]) ** 2 + (P[i][1] - q[1]) ** 2 + (P[i][2] - q[2]) ** 2;
          if (d < bd) { bd = d; best = i }
        }
        const got = m(q[0], q[1], q[2]);
        if (best < 0) { assert.strictEqual(got, -1, 'all-filtered returns -1'); continue }
        assert.ok(got >= 0 && (allow ? mask[got] : true), 'predicate respected');
        const dGot = (P[got][0] - q[0]) ** 2 + (P[got][1] - q[1]) ** 2 + (P[got][2] - q[2]) ** 2;
        assert.ok(Math.abs(dGot - bd) < 1e-12, `euclid matcher distance-exact (repr=${repr}, t=${t})`);
      }
    }
  }
}

console.log(`   ${R.grid.length} oracle colors × (OKLab+ICtCp+Hellwig×2) + ${R.pairs.ids.length} ΔE pairs ×4 metrics + matcher fuzz`);

// ---- dim/dark surround（P3 零覆盖）----
// oracle 的 hellwig 档只有 (L_A, Y_b) 两形态且 gen_reference.py 从不传
// surround——buildHellwigCond 的 SURROUND 分档（average/dim/dark）与它对
// 全量相关量（J/M/Q/ΔE）的影响此前零覆盖。按 Hellwig(2022) 的分档常量钉：
// F 1.0/0.9/0.8（适应度 D 递减）、c 0.69/0.59/0.525（cz 指数递减）、
// Nc 1.0/0.9/0.8（色彩度 M 缩放递减）
{
  const avg = A.buildHellwigCond(64, 20, 'average');
  const dim = A.buildHellwigCond(64, 20, 'dim');
  const dark = A.buildHellwigCond(64, 20, 'dark');
  const def = A.buildHellwigCond(64, 20);
  // 不传 surround === 显式 'average'（缺省口径）；FL 只依赖 L_A，不分档
  assert.strictEqual(avg.cz, def.cz, 'explicit average === default surround (cz)');
  assert.strictEqual(avg.aw, def.aw, 'explicit average === default surround (aw)');
  assert.ok(avg.FL === dim.FL && dim.FL === dark.FL, 'FL independent of surround (L_A only)');
  assert.ok(avg.c > dim.c && dim.c > dark.c, `c decreases average>dim>dark (${avg.c}/${dim.c}/${dark.c})`);
  assert.ok(avg.cz > dim.cz && dim.cz > dark.cz, `cz decreases average>dim>dark (${avg.cz.toFixed(4)}/${dim.cz.toFixed(4)}/${dark.cz.toFixed(4)})`);
  assert.ok(avg.Nc > dim.Nc && dim.Nc > dark.Nc, `Nc decreases average>dim>dark (${avg.Nc}/${dim.Nc}/${dark.Nc})`);
  for (const [name, K] of [['dim', dim], ['dark', dark]]) {
    // 端点不变式与 surround 无关：A(black)=0 → J=0；A(white)=aw → J=100
    //（J=100·(A/aw)^cz，A/aw=1 时与 cz 无关；矩阵 7 位常量和 ≠1 留 2e-4）
    assert.ok(Math.abs(A.rgbToHellwig(0, 0, 0, K).J) < 1e-9, `${name}: black J=0`);
    assert.ok(Math.abs(A.rgbToHellwig(255, 255, 255, K).J - 100) < 2e-4, `${name}: white J≈100`);
    // 中间调：A/aw<1 时 cz 越小 (A/aw)^cz 越大——暗环境对比度下降的 CAM 表现
    const mid = A.rgbToHellwig(128, 128, 128, K).J;
    const midAvg = A.rgbToHellwig(128, 128, 128, avg).J;
    assert.ok(mid > midAvg, `${name}: mid-gray J lifted vs average (${mid.toFixed(2)} > ${midAvg.toFixed(2)})`);
    // M = 43·Nc·e_t·|opponent|：Nc 递减压低同一刺激的色彩度
    const mK = A.rgbToHellwig(255, 0, 0, K).M;
    const mAvg = A.rgbToHellwig(255, 0, 0, avg).M;
    assert.ok(mK < mAvg, `${name}: red M scaled down with Nc (${mK.toFixed(2)} < ${mAvg.toFixed(2)})`);
  }
  // ΔE 同样响应 surround 且有限（红/蓝对抗对在三个档下取三个不同值）
  const deAvg = A.deltaEHellwig([255, 0, 0], [0, 0, 255], avg);
  const deDim = A.deltaEHellwig([255, 0, 0], [0, 0, 255], dim);
  const deDark = A.deltaEHellwig([255, 0, 0], [0, 0, 255], dark);
  assert.ok([deAvg, deDim, deDark].every(Number.isFinite), 'deltaEHellwig finite under every surround');
  assert.ok(deAvg !== deDim && deDim !== deDark, `deltaEHellwig responds to surround (${deAvg.toFixed(2)}/${deDim.toFixed(2)}/${deDark.toFixed(2)})`);
}

// ---- Into twins ≡ boxed forms, bit-identical (P1-8) ----
// the pipeline's research-metric path precomputes palette coords with the
// Into variants (rgbToOklabInto/rgbToIctcpInto/rgbToHellwigJabInto) while
// these oracle tests pin the boxed forms; appearance.js:233 claims
// "bit-identical" — pin it, per component, over the oracle grid + corners,
// and for Hellwig under NON-default viewing conditions (the cond parameter
// must flow identically through both twins).
{
  const out = [0, 0, 0];
  let n = 0;
  const pts = R.grid.slice();
  pts.push([0, 0, 0], [255, 255, 255], [4, 4, 4], [10, 3, 2]);
  const conds = [null, A.buildHellwigCond(64, 20, 'dim'), A.buildHellwigCond(10, 5, 'dark'), A.buildHellwigCond(300, 60, 'average')];
  const eq = (a, b, what, at) => assert.ok(a[0] === b[0] && a[1] === b[1] && a[2] === b[2],
    `${what} bit-identical at rgb(${at}) — got [${a}] vs [${b}]`);
  for (const [r, g, b] of pts) {
    A.rgbToOklabInto(out, r, g, b); eq(out.slice(), A.rgbToOklab(r, g, b), 'rgbToOklabInto≡rgbToOklab', `${r},${g},${b}`);
    A.rgbToIctcpInto(out, r, g, b); eq(out.slice(), A.rgbToIctcp(r, g, b), 'rgbToIctcpInto≡rgbToIctcp', `${r},${g},${b}`);
    for (const cond of conds) {
      A.rgbToHellwigJabInto(out, r, g, b, cond || undefined);
      eq(out.slice(), A.rgbToHellwigJab(r, g, b, cond || undefined), 'rgbToHellwigJabInto≡rgbToHellwigJab', `${r},${g},${b}${cond ? '+cond' : ''}`);
      n++;
    }
    n += 2;
  }
  console.log(`   Into≡boxed: ${pts.length} oracle colors × (OKLab+ICtCp+Hellwig×${conds.length} conds) = ${n} twin comparisons, strict ===`);
}
