'use strict';
/* P3 round · algorithm-layer regressions (pure functions + worker protocol):
   - B3 hexToRgb strict validation (garbage -> null, never a wrong color)
   - B8 empty/malformed palettes rejected at the ONE choke point (worker init
     answers a typed error instead of ready-then-blank-grid)
   - B9 colorscience.setPalette atomicity (a throw keeps the old PAL/CTX pair)
   - B10 Hellwig saturation finite at/near black
   - B11 block means computed from UNQUANTIZED linear averages (linearToLab)
   - B12 fidelity counts out-of-palette indices (bad) instead of scoring 0
   - B1 scan liveness: initial scanProgress beat + onPhase -> alive beats,
     scanDone carries the palette token
   - B4 scanChunked: yields per config, catches throws, honors shouldStop
   - B5 basic-tier exact per-color memo: bit-identical to brute force
   - B7 sample budget respected in the 9000-12000 opaque-cell band
   - B14 subset determinism pins (pre-refactor digests — the LRU-capped
     colCache and de-boxed sampler must not move a single pick)
   - A13 delete-token pruning (Cloud.dropToken + cap, LocalDB.removeToken) */
const assert = require('node:assert');
const crypto = require('node:crypto');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const imp = f => require(path.join(ROOT, 'public/js', f)); // require(esm)
const digest = x => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 16);

module.exports = (async () => {
  const CM = imp('colormath.js');
  const AP = imp('appearance.js');
  const BA = imp('advisor.js');
  const BP = imp('pipeline.js');
  const { byId } = imp('brands.js');
  const CS = imp('colorscience.js');
  const { Cloud } = imp('cloud.js');
  const { LocalDB } = imp('localdb.js');

  // ---- B3: hexToRgb is strict ----
  assert.deepStrictEqual(CM.hexToRgb('#fff'), [255, 255, 255], '3-digit expands');
  assert.deepStrictEqual(CM.hexToRgb('#FfFfFf'), [255, 255, 255], '6-digit case-insensitive');
  assert.deepStrictEqual(CM.hexToRgb('00ff00'), [0, 255, 0], 'bare 6-digit ok');
  for (const bad of ['#12345', '#ffff', '#1234567', 'ff 0000', '', '#zzzzzz', null, undefined, 123, { length: 3 }]) {
    assert.strictEqual(CM.hexToRgb(bad), null, `malformed hex -> null: ${JSON.stringify(bad)}`);
  }
  // old lenient behavior sanity: '#12345' used to silently yield [1,35,69]
  assert.notDeepStrictEqual(CM.hexToRgb('#12345'), [1, 35, 69], 'truncated hex no longer mis-colors');

  // ---- B8: buildPaletteCtx rejects empty + malformed at the choke point ----
  assert.throws(() => CM.buildPaletteCtx([]), /palette not initialized/, 'empty palette rejected');
  assert.throws(() => CM.buildPaletteCtx([{ hex: '#zzz' }]), /invalid palette hex/, 'malformed hex rejected');
  assert.throws(() => CM.buildPaletteCtx([{ hex: null }]), /invalid palette hex/, 'null hex rejected');

  // ---- B8/B13 (worker half): init [] answers a typed error, bogus messages
  //      echo correlation ids, scans carry liveness + token ----
  {
    const posted = [];
    // try/finally 复原纪律（P3）：worker 代码块此前在成功路径末尾手工
    // delete postMessage/self、且 performance 只装不收——块内任何断言失败
    // 都会把假全局泄漏给同进程的后续套件
    const prevPerf = global.performance, prevPM = global.postMessage, prevSelf = global.self;
    let onmessage;
    try {
    if (prevPerf === undefined) global.performance = require('node:perf_hooks').performance;
    global.postMessage = m => posted.push(m);
    global.self = global;
    imp('worker.js');
    onmessage = global.self.onmessage;
    assert.strictEqual(typeof onmessage, 'function', 'worker exports self.onmessage');

    onmessage({ data: { type: 'init', palette: byId('mard').buildPalette(96, true), tok: 'a|96|1' } });
    assert.strictEqual(posted.at(-1).type, 'ready', 'good init -> ready');
    onmessage({ data: { type: 'init', palette: [], jobId: 21 } });
    assert.strictEqual(posted.at(-1).type, 'error', 'EMPTY palette -> typed error (was ready)');
    assert.strictEqual(posted.at(-1).jobId, 21, 'error carries jobId');

    // B13: unknown-type errors echo the correlation ids of the incoming message
    onmessage({ data: { type: 'bogus', jobId: 52, seq: 9 } });
    assert.strictEqual(posted.at(-1).type, 'error');
    assert.ok(/unknown message type/.test(posted.at(-1).message), 'error names the type');
    assert.strictEqual(posted.at(-1).jobId, 52, 'unknown-type error echoes jobId');

    // B1: scan emits an initial done:0 beat BEFORE any config runs, alive
    // beats from the pipeline phases, and a scanDone carrying the palette token
    const mk = (w, h, mode) => {
      const src = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < w * h; i++) { src[i * 4] = (i * 37) % 256; src[i * 4 + 1] = 128; src[i * 4 + 2] = 200; src[i * 4 + 3] = 255 }
      return { src, gridW: w, gridH: h, mode };
    };
    onmessage({ data: { type: 'scan', seq: 41, jobs: [mk(16, 8, 'perfect'), mk(16, 8, 'basic')] } });
    for (let k = 0; k < 200 && !posted.some(m => m.type === 'scanDone' && m.seq === 41); k++) await new Promise(r => setTimeout(r, 5));
    const done41 = posted.find(m => m.type === 'scanDone' && m.seq === 41);
    assert.ok(done41, 'scan completes');
    assert.strictEqual(done41.tok, 'a|96|1', 'scanDone carries the palette token');
    const firstBeat = posted.findIndex(m => m.type === 'scanProgress' && m.seq === 41 && m.done === 0);
    const doneIdx = posted.indexOf(done41);
    assert.ok(firstBeat >= 0 && firstBeat < doneIdx, 'initial done:0 beat precedes scanDone');
    assert.ok(posted.some(m => m.type === 'alive' && m.seq === 41 && m.phase === 'dither'), 'perfect config emits alive phase beats');
    // leave the worker in the default-palette state for other suites
    onmessage({ data: { type: 'init', palette: byId('mard').buildPalette(96, true), tok: 'mard|96|1' } });
    } finally {
      if (prevPerf === undefined) { try { delete global.performance } catch (e) { /* n/a */ } }
      else global.performance = prevPerf;
      if (prevPM === undefined) { try { delete global.postMessage } catch (e) { /* n/a */ } }
      else global.postMessage = prevPM;
      if (prevSelf === undefined) { try { delete global.self } catch (e) { /* n/a */ } }
      else global.self = prevSelf;
    }
  }

  // ---- B9: setPalette is build-then-commit ----
  {
    const good = byId('mard').buildPalette(96, true);
    CS.setPalette(good);
    const palBefore = CS.getPalette(), labBefore = CS.ctx().LAB;
    assert.throws(() => CS.setPalette([{ hex: '#nope' }]), /invalid palette hex/, 'malformed palette throws');
    assert.strictEqual(CS.getPalette(), palBefore, 'PAL keeps the previous entries');
    assert.strictEqual(CS.ctx().LAB, labBefore, 'CTX keeps the previous matcher (pair stays coherent)');
    assert.throws(() => CS.setPalette([]), /palette not initialized/);
    assert.strictEqual(CS.getPalette(), palBefore, 'still the previous palette after empty reject');
    CS.setPalette(byId('mard').buildPalette(96, true)); // restore default
  }

  // ---- B10: Hellwig saturation is finite at/below black ----
  for (const [r, g, b] of [[0, 0, 0], [1, 1, 1], [8, 8, 8], [3, 2, 1]]) {
    const c = AP.rgbToHellwig(r, g, b);
    assert.ok(Number.isFinite(c.s), `s finite at rgb(${r},${g},${b})`);
    assert.ok(Number.isFinite(c.JHK) && Number.isFinite(c.QHK), 'HK correlates finite near black');
  }
  assert.strictEqual(AP.rgbToHellwig(0, 0, 0).s, 0, 'exact black: s === 0 (0/0 guarded)');

  // ---- B11: linearToLab + unquantized block means ----
  {
    // unit: linearToLab(srgbToLinear(r),...) === rgbToLab(r,...) — same math,
    // no 8-bit round trip in between
    for (const [r, g, b] of [[0, 0, 0], [255, 255, 255], [127, 63, 200], [1, 254, 128]]) {
      const a = CM.linearToLab(CM.srgbToLinear(r), CM.srgbToLinear(g), CM.srgbToLinear(b));
      const e = CM.rgbToLab(r, g, b);
      for (let i = 0; i < 3; i++) assert.ok(Math.abs(a[i] - e[i]) < 1e-12, `linearToLab matches rgbToLab channel ${i}`);
    }
    // fidelity block pass: a source whose linear mean is NON-integral in sRGB
    // used to quantize both sides through linearToSrgb255 and score exactly 0;
    // the true (tiny) difference must now be visible: 0 < blockMean < 0.6
    const pal2 = CM.buildPaletteCtx([{ hex: '#404040', code: 'X', name: 'x' }, { hex: '#3f3f3f', code: 'Y', name: 'y' }]);
    const W = 2, H = 2;
    const src = new Uint8ClampedArray(W * H * 4);
    [63, 64, 65, 66].forEach((v, i) => { src[i * 4] = v; src[i * 4 + 1] = v; src[i * 4 + 2] = v; src[i * 4 + 3] = 255 });
    // bead = the 8-bit-rounded mean (65): old code compared rounded-vs-rounded == 0
    const res = new Int32Array([0, 0, 0, 0]);
    const f = BA.fidelity(res, src, pal2, W, H);
    assert.ok(f.blockMean > 0 && f.blockMean < 0.6, `block mean reflects the unquantized source (${f.blockMean.toFixed(4)}), not a rounded 0`);
  }

  // ---- B12: fidelity counts invalid indices ----
  {
    const pal2 = CM.buildPaletteCtx([{ hex: '#808080', code: 'X', name: 'x' }, { hex: '#c0c0c0', code: 'Y', name: 'y' }]);
    const src = new Uint8ClampedArray(2 * 4);
    for (let i = 0; i < 2; i++) { src[i * 4] = 64; src[i * 4 + 1] = 64; src[i * 4 + 2] = 64; src[i * 4 + 3] = 255 }
    // valid cell 0: gray64 vs #808080 -> a solid, nonzero ΔE; cell 1: invalid
    const f = BA.fidelity(new Int32Array([0, 99]), src, pal2, 2, 1);
    assert.strictEqual(f.bad, 1, 'out-of-palette index counted as bad');
    assert.ok(f.mean > 10, 'mean reflects only the VALID cell (not diluted to 0)');
    assert.strictEqual(BA.fidelity(new Int32Array([0, 1]), src, pal2, 2, 1).bad, 0, 'all-valid grid: bad === 0');
  }

  // ---- B4: scanChunked yields, catches, honors shouldStop ----
  {
    const pal = CM.buildPaletteCtx(byId('mard').buildPalette(96, true));
    const mk = (w, h, mode) => {
      const src = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < w * h; i++) { src[i * 4] = (i * 31) % 256; src[i * 4 + 1] = 90; src[i * 4 + 2] = 200; src[i * 4 + 3] = 255 }
      return { src, gridW: w, gridH: h, mode };
    };
    let yields = 0; const progress = [];
    const out = await BA.scanChunked([mk(12, 6, 'basic'), mk(12, 6, 'medium'), mk(12, 6, 'basic')], pal,
      (d, t) => progress.push([d, t]), null,
      () => { yields++; return new Promise(r => setTimeout(r, 0)) }, null);
    assert.strictEqual(Array.isArray(out) && out.length, 3, 'all configs scored');
    assert.strictEqual(yields, 3, 'yieldTo awaited once per config (matches the 3 progress beats)');
    assert.deepStrictEqual(progress, [[1, 3], [2, 3], [3, 3]], 'progress after each config');
    // yielding: with a counting yield fn the run must have awaited 3 times
    let y2 = 0;
    await BA.scanChunked([mk(8, 4, 'basic')], pal, null, null, async () => { y2++ }, null);
    assert.strictEqual(y2, 1, 'yield awaited once per config');
    // shouldStop: superseded mid-scan -> null
    let stop = false;
    const stopped = await BA.scanChunked([mk(8, 4, 'basic'), mk(8, 4, 'basic')], pal, null, null,
      async () => { stop = true }, () => stop);
    assert.strictEqual(stopped, null, 'shouldStop aborts with null');
    // a throwing config is CAUGHT and returned ({error}), never thrown
    const threw = await BA.scanChunked([{ src: null, gridW: 4, gridH: 4, mode: 'basic' }], pal, null, null, null, null);
    assert.ok(threw && threw.error, 'throwing config captured as {error}');
  }

  // ---- B1 (advisor half): scan forwards onPhase into the pipeline ----
  {
    const pal = CM.buildPaletteCtx(byId('mard').buildPalette(96, true));
    const src = new Uint8ClampedArray(12 * 6 * 4);
    for (let i = 0; i < 12 * 6; i++) { src[i * 4] = (i * 53) % 256; src[i * 4 + 1] = 40; src[i * 4 + 2] = 220; src[i * 4 + 3] = 255 }
    const beats = [];
    BA.scan([{ src, gridW: 12, gridH: 6, mode: 'perfect' }], pal, null, ph => beats.push(ph));
    assert.ok(beats.includes('start'), 'scan forwards the start beat');
    assert.ok(beats.includes('dither'), 'scan forwards dither beats (perfect mode)');
  }

  // ---- B5: basic-tier memo is exact (bit-identical to brute force) ----
  {
    const pal = CM.buildPaletteCtx(byId('mard').buildPalette(96, true)); // close siblings present
    const W = 32, H = 24, total = W * H;
    const src = new Uint8ClampedArray(total * 4);
    let s = 42;
    for (let i = 0; i < total; i++) {
      s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s |= 0;
      src[i * 4] = s & 255; src[i * 4 + 1] = (s >>> 8) & 255; src[i * 4 + 2] = (s >>> 16) & 255;
      src[i * 4 + 3] = (i % 19 === 0) ? 0 : 255; // some transparent cells
    }
    const out = BP.process({ src, gridW: W, gridH: H, mode: 'basic', maxColors: 0, stock: null, pal });
    // brute-force reference (the same linear scan nearestRgb performs)
    const brute = (r, g, b, RGB) => {
      let best = 0, minD = Infinity;
      for (let i = 0; i < RGB.length; i++) {
        const pr = RGB[i];
        const d = (pr[0] - r) * (pr[0] - r) + (pr[1] - g) * (pr[1] - g) + (pr[2] - b) * (pr[2] - b);
        if (d < minD) { minD = d; best = i }
      }
      return best;
    };
    for (let i = 0; i < total; i++) {
      if (src[i * 4 + 3] < 128) { assert.strictEqual(out.result[i], -1, 'transparent stays -1'); continue }
      assert.strictEqual(out.result[i], brute(src[i * 4], src[i * 4 + 1], src[i * 4 + 2], pal.RGB),
        `cell ${i}: memoized nearest === brute force`);
    }
  }

  // ---- B15: unknown mode falls back to medium, not the heaviest path ----
  // a typo like 'prefect' used to run the full dither tier silently; it must
  // behave exactly like medium (no throw — the user flow stays alive; the UI
  // whitelists modes, this only guards typos and future senders)
  {
    const pal = CM.buildPaletteCtx(byId('mard').buildPalette(96, true));
    const W = 16, H = 8, src = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) { src[i * 4] = (i * 29) % 256; src[i * 4 + 1] = 140; src[i * 4 + 2] = 90; src[i * 4 + 3] = 255 }
    const typo = BP.process({ src, gridW: W, gridH: H, mode: 'prefect', maxColors: 0, stock: null, pal });
    const med = BP.process({ src, gridW: W, gridH: H, mode: 'medium', maxColors: 0, stock: null, pal });
    assert.deepStrictEqual(Array.from(typo.result), Array.from(med.result), "mode typo 'prefect' -> medium output");
    assert.strictEqual(typo.dither, med.dither, 'mode typo reports the medium dither scalar (1)');
  }

  // ---- B7: ~6000-sample budget holds in the 9000-12000 band ----
  {
    // pickSubset with an explicit clusterOf fn: the sampler wraps it once per
    // SAMPLED pixel, so a counting fn measures the sample count directly
    const pal = CM.buildPaletteCtx(byId('mard').buildPalette(96, true));
    const W = 110, H = 100, total = W * H; // 11000 cells -> ~10352 opaque
    const src = new Uint8ClampedArray(total * 4);
    let opaque = 0;
    for (let i = 0; i < total; i++) {
      src[i * 4] = (i * 29) % 256; src[i * 4 + 1] = 140; src[i * 4 + 2] = 90;
      const a = (i % 17 === 0) ? 0 : 255; src[i * 4 + 3] = a; if (a) opaque++;
      if (a) { src[i * 4] ^= 1 } // distinct-ish colors so memo paths differ
    }
    assert.ok(opaque > 9000 && opaque < 12000, `fixture in the overshoot band (${opaque} opaque)`);
    let calls = 0;
    const chosen = BP.pickSubset(src, W, H, 16, pal.LAB, CM.createMatcher(pal.LAB, pal.C), null,
      (r, g, b) => { calls++; return CM.rgbToLab(r, g, b) }, null);
    assert.ok(chosen && chosen.length, 'subset selected');
    // 预算钉死到公式（原 6100 上限留了 1.7% 松量，任何 ≤6100 的回归都
    // 过）：strideFor=round(n/6000) 在本夹具=2，采样数=ceil(n/2)——恰是
    // 9000-12000 带的预算上限 6000 的由来
    const stride = Math.max(1, Math.round(opaque / 6000));
    assert.strictEqual(calls, Math.ceil(opaque / stride),
      `sample count is exactly ceil(opaque/stride): ${calls} for ${opaque} opaque cells (stride ${stride})`);
    assert.ok(calls <= 6000, `sample budget respected: ${calls} <= 6000`);
  }

  // ---- B14: determinism pins (identical to the PRE-refactor digests — the
  //      de-boxed sampler, parallel-array votes and LRU colCache must not
  //      move a single pick; the 408-color palette drives >64 cached columns,
  //      so eviction actually engages here) ----
  {
    const pal377 = CM.buildPaletteCtx(byId('youken').buildPalette(408, true));
    const mkSrc = (w, h) => {
      const a = new Uint8ClampedArray(w * h * 4); let s = 123456789;
      for (let i = 0; i < w * h; i++) {
        s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s |= 0;
        a[i * 4] = s & 255; a[i * 4 + 1] = (s >>> 8) & 255; a[i * 4 + 2] = (s >>> 16) & 255;
        a[i * 4 + 3] = (i % 17 === 0) ? 0 : 255;
      }
      return a;
    };
    const run = (w, h, k, pal, allow) => BP.pickSubset(mkSrc(w, h), w, h, k, pal.LAB, CM.createMatcher(pal.LAB, pal.C), allow, null, null);
    const cases = [
      [24, 16, 24, pal377, null, 'e69eff6312e4dc91'],
      [96, 96, 24, pal377, null, 'bdde76ca7f63a5a4'],
      // allow 门（奇数珠售罄）：连 interchangeRefine 的 allow 分支也钉住
      // ——evalSet 列缓存重构（Map churn 消除）时的第二组位一致锚点
      [48, 32, 12, pal377, i => i % 2 === 0, 'd8f73a5afd157c58'],
      [96, 64, 20, pal377, i => i % 2 === 0, 'a6bd4144eb6ca901'],
    ];
    for (const [w, h, k, pal, allow, want] of cases) {
      const a = run(w, h, k, pal, allow), b = run(w, h, k, pal, allow);
      assert.deepStrictEqual(a, b, `${w}x${h}: deterministic across runs (LRU eviction recomputes identically)`);
      if (allow) a.forEach(i => assert.ok(allow(i), `${w}x${h}: gated pick ${i} respects allow`));
      assert.strictEqual(digest(Array.from(a)), want, `${w}x${h} k${k}: bit-identical to the pre-refactor pick`);
    }
  }

  // ---- A13: delete-token pruning ----
  {
    const prevLS = globalThis.localStorage;
    const store = new Map();
    globalThis.localStorage = {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k),
    };
    try {
      Cloud.saveToken('id-1', 'tok-1');
      assert.strictEqual(Cloud.getToken('id-1'), 'tok-1', 'token saved');
      Cloud.dropToken('id-1');
      assert.strictEqual(Cloud.getToken('id-1'), null, 'dropToken removes it');
      Cloud.dropToken('never-existed'); // must not throw
      // cap: 205 distinct saves evict oldest-first down to 200
      for (let i = 0; i < 205; i++) Cloud.saveToken('cap-' + i, 't' + i);
      const left = JSON.parse(store.get('beadify:delTokens:v1'));
      const keys = Object.keys(left);
      assert.strictEqual(keys.length, 200, 'token map capped at 200');
      assert.ok(!keys.includes('cap-0') && !keys.includes('cap-4'), 'oldest evicted');
      assert.ok(keys.includes('cap-204'), 'newest survives');

      // LocalDB fallback mode (no indexedDB in node): put -> get -> remove -> null
      LocalDB._reset();
      await LocalDB.putToken('a', 'secret');
      assert.strictEqual(await LocalDB.getToken('a'), 'secret', 'vault fallback put/get');
      await LocalDB.removeToken('a');
      assert.strictEqual(await LocalDB.getToken('a'), null, 'vault removeToken drops it');
      await LocalDB.removeToken('b'); // unknown id must not throw
    } finally {
      globalThis.localStorage = prevLS;
      LocalDB._reset();
    }
  }

  console.log('   p3 core: hex/palette gates + scan liveness/chunking + memo/stride/determinism + token pruning');
})().catch(e => { console.error(e); process.exit(1); });
