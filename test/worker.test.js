'use strict';
/* worker.js message protocol: the bridge around the shared pipeline was the
   site of a real jobId race (fixed in b5f9fd6) but had zero tests. worker.js
   is now a MODULE worker — Node drives it directly via require(esm) with a
   minimal self shim (the static imports load the real algorithm modules):
   - init: ready handshake; broken palette -> typed error
   - process: jobId echoed, result is an index grid, palette-bound indices
   - scan: progress messages then scanDone with per-config results
   (Version coherence guarantees moved to assets.test.js: the worker URL in
   app.js must carry ?v= and {type:'module'}, and sw.js/bump-version hash the
   whole module graph so shell and libs can never desync.) */
const assert = require('node:assert');

async function main() {
  const posted = [];
  // postMessage 的第二参（transfer list）此前被 shim 丢弃——done 的零拷贝
  // 缓冲转移从未被断言过（P3）
  const transferred = [];
  // save the worker-context globals we stub, restore in finally: a leaked
  // fake postMessage/self would silently capture every later suite's output
  // (this file used to replace them permanently)
  const prevPerf = global.performance, prevPM = global.postMessage, prevSelf = global.self;
  // worker.js assigns self.onmessage === global.onmessage while self===global:
  // save it too, or the handler leaks onto the shared global past this suite
  const prevOnmessage = global.onmessage;
  global.performance = require('node:perf_hooks').performance;
  global.postMessage = (m, t) => { posted.push(m); transferred.push(t) };
  global.self = global;
  try {
  require('../public/js/worker.js');
  const onmessage = global.self.onmessage || global.onmessage;
  assert.strictEqual(typeof onmessage, 'function', 'worker defines self.onmessage');

  // init handshake with the real MARD palette (the worker itself never loads
  // brands.js — palettes arrive via the init message; the test loads it only
  // to build a realistic payload)
  const { byId } = require('../public/js/brands.js');
  const pal = byId('mard').buildPalette(96, true);
  onmessage({ data: { type: 'init', palette: pal } });
  assert.strictEqual(posted.at(-1).type, 'ready', 'init -> ready');

  // init with a broken palette must answer a typed error, not stay silent
  onmessage({ data: { type: 'init', palette: null, jobId: 7 } });
  assert.strictEqual(posted.at(-1).type, 'error', 'bad palette -> error message');
  assert.strictEqual(posted.at(-1).jobId, 7, 'error carries jobId');

  // process: 4x4 gradient, every cell opaque
  const W = 4, H = 4, src = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    src[i * 4] = (i * 37) % 256; src[i * 4 + 1] = 128; src[i * 4 + 2] = 255 - (i * 53) % 256; src[i * 4 + 3] = 255;
  }
  onmessage({ data: { type: 'process', imgData: { data: src }, gridW: W, gridH: H, mode: 'medium', maxColors: 0, stock: null, jobId: 42 } });
  const done = posted.find(m => m.type === 'done');
  assert.ok(done, 'process -> done');
  assert.strictEqual(done.jobId, 42, 'done echoes jobId');
  assert.strictEqual(done.gridW, W, 'done echoes gridW');
  assert.ok(done.result && done.result.length === W * H, 'result grid sized');
  // indices must address the palette the worker was initialized with
  for (const v of done.result) assert.ok(v === -1 || (v >= 0 && v < pal.length), `index ${v} in palette range`);

  // process with maxColors reports the subset size
  onmessage({ data: { type: 'process', imgData: { data: new Uint8ClampedArray(src) }, gridW: W, gridH: H, mode: 'medium', maxColors: 4, stock: null, jobId: 43 } });
  const done2 = posted.filter(m => m.type === 'done').pop();
  assert.strictEqual(done2.sub, 4, 'maxColors=4 limits to 4 colors');
  const used = new Set(Array.from(done2.result).filter(v => v >= 0));
  assert.ok(used.size <= 4, 'result uses <= 4 distinct indices');

  // a throwing job must answer error with the jobId (race-guard contract)
  onmessage({ data: { type: 'process', imgData: null, gridW: W, gridH: H, mode: 'medium', maxColors: 0, stock: null, jobId: 44 } });
  const err = posted.filter(m => m.type === 'error').pop();
  assert.strictEqual(err.jobId, 44, 'process failure carries jobId');

  // ---- liveness ack: p:0 progress BEFORE the heavy phases ----
  // subset selection / gamut detection run before the first pixel-loop
  // progress and can take seconds on their own; the ack renews the app's
  // watchdog before that silence starts
  const iAck = posted.findIndex(m => m.type === 'progress' && m.jobId === 42);
  const iDone42 = posted.findIndex(m => m.type === 'done' && m.jobId === 42);
  assert.ok(iAck >= 0 && iDone42 > iAck, 'process acks {p:0} before its done');

  // ---- supersession: a job queued behind a NEWER one is skipped at the door ----
  const count43 = posted.filter(m => m.jobId === 43).length;
  onmessage({ data: { type: 'process', imgData: { data: new Uint8ClampedArray(src) }, gridW: W, gridH: H, mode: 'medium', maxColors: 0, stock: null, jobId: 43 } });
  assert.strictEqual(posted.filter(m => m.jobId === 43).length, count43, 'superseded jobId leaves no trace (no ack, no done)');
  // a NEWER id still runs normally after a stale skip
  onmessage({ data: { type: 'process', imgData: { data: new Uint8ClampedArray(src) }, gridW: W, gridH: H, mode: 'medium', maxColors: 4, stock: null, jobId: 45 } });
  const done45 = posted.find(m => m.type === 'done' && m.jobId === 45);
  assert.ok(done45, 'newer job after a stale skip still completes');

  // ---- palette identity: done/error echo the token of the palette used ----
  onmessage({ data: { type: 'init', palette: pal, tok: 'mard|96|1' } });
  onmessage({ data: { type: 'process', imgData: { data: new Uint8ClampedArray(src) }, gridW: W, gridH: H, mode: 'medium', maxColors: 0, stock: null, jobId: 46 } });
  const done46 = posted.find(m => m.type === 'done' && m.jobId === 46);
  assert.strictEqual(done46.tok, 'mard|96|1', 'done echoes the palette token');
  // a REJECTED init keeps the old ctx AND the old token (the pair stays
  // consistent — the app compares tokens, never counts inits)
  onmessage({ data: { type: 'init', palette: null, tok: 'bogus|1|1' } });
  onmessage({ data: { type: 'process', imgData: { data: new Uint8ClampedArray(src) }, gridW: W, gridH: H, mode: 'medium', maxColors: 0, stock: null, jobId: 47 } });
  const done47 = posted.find(m => m.type === 'done' && m.jobId === 47);
  assert.strictEqual(done47.tok, 'mard|96|1', 'failed init does not advance the token');
  // accepted init advances it
  const palBig = byId('youken').buildPalette(408, true);
  onmessage({ data: { type: 'init', palette: palBig, tok: 'youken|408|1' } });
  onmessage({ data: { type: 'process', imgData: { data: new Uint8ClampedArray(src) }, gridW: W, gridH: H, mode: 'medium', maxColors: 0, stock: null, jobId: 48 } });
  const done48 = posted.find(m => m.type === 'done' && m.jobId === 48);
  assert.strictEqual(done48.tok, 'youken|408|1', 'accepted init advances the token');

  // The string mode must survive the worker protocol, rather than becoming
  // truthy "classic clean" which can erase true details or increase error.
  onmessage({data:{type:'process',imgData:{data:new Uint8ClampedArray(src)},gridW:W,gridH:H,
    mode:'perfect',maxColors:12,clean:'contour',jobId:49}});
  const craft=posted.find(m=>m.type==='done'&&m.jobId===49);
  assert.ok(craft?.craft,'worker returns contour-mode evidence');
  assert.ok(craft.craft.after<=craft.craft.before);
  assert.ok(posted.some(m=>m.jobId===49&&m.type==='alive'&&m.phase==='craft-clean'),'contour processing renews the watchdog');
  assert.ok(new Set(craft.result).size<=12);

  // ---- unknown message types answer instead of vanishing ----
  onmessage({ data: { type: 'bogus' } });
  const last = posted[posted.length - 1];
  assert.strictEqual(last.type, 'error', 'unknown type -> error reply');
  assert.ok(/unknown message type/.test(last.message), 'error names the type');

  // scan: progress then done with per-config results. The scan now runs ONE
  // config per macrotask (see worker.js) so a scanCancel can interleave —
  // the done message arrives asynchronously and carries the caller's seq.
  // Waiting is DETERMINISTIC: one config = one setTimeout(0) hop, so a fixed
  // tick budget (scaled by config count) drains the macrotask queue without
  // any wall-clock polling (the old 200x5ms poll turned slow machines into
  // flakes). Buffers are sized per-config: process() now REJECTS a src
  // shorter than w*h*4 (it used to read out of bounds and match garbage).
  const mkSrc = (w, h) => {
    const a = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) { a[i * 4] = (i * 31) % 256; a[i * 4 + 1] = 96; a[i * 4 + 2] = 224; a[i * 4 + 3] = 255 }
    return a;
  };
  const tick = () => new Promise(r => setTimeout(r, 0));
  const waitScanDone = async (seq, _legacyConfigsArg, timeoutMs = 5000) => {
    // deadline-based, not tick-budgeted: the old `configs + 8` tick budget was
    // welded to the worker's exact setTimeout(step,0) hop count — one added
    // legitimate yield in the implementation flipped this into a false
    // failure. A wall-clock deadline tolerates any scheduling shape while
    // still failing hung scans under the suite watchdog.
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const m = posted.find(x => x.type === 'scanDone' && x.seq === seq);
      if (m) return m;
      if (Date.now() > deadline) return null;
      await tick();
    }
  };
  const settle = async n => { for (let k = 0; k < n; k++) await tick() };
  onmessage({ data: { type: 'scan', seq: 1, jobs: [{ src: mkSrc(16, 4), gridW: 16, gridH: 4, mode: 'perfect' }, { src: mkSrc(20, 4), gridW: 20, gridH: 4, mode: 'basic' }] } });
  const scanDone = await waitScanDone(1, 2);
  assert.ok(scanDone, 'scan -> scanDone');
  assert.strictEqual(scanDone.seq, 1, 'scanDone echoes seq');
  assert.strictEqual(scanDone.results.length, 2, 'one result per config');
  assert.strictEqual(scanDone.results[0].cols, 16, 'result carries its config');
  assert.ok(Number.isFinite(scanDone.results[0].score), 'result carries a score');
  assert.ok(posted.some(m => m.type === 'scanProgress' && m.seq === 1), 'scan emits progress');

  // cancel: a scanCancel delivered between chunks must stop the scan — no
  // scanDone for that seq — while a fresh scan right after completes normally
  const mkJob = cols => ({ src: mkSrc(cols, 4), gridW: cols, gridH: 4, mode: 'basic' });
  onmessage({ data: { type: 'scan', seq: 2, jobs: [mkJob(16), mkJob(20), mkJob(24), mkJob(28)] } });
  onmessage({ data: { type: 'scanCancel' } }); // interleaves after chunk 1 ran synchronously
  await settle(4); // the one pending config hop fires, then the token gate stops the chain
  assert.ok(!posted.some(m => m.type === 'scanDone' && m.seq === 2), 'cancelled scan never completes');
  assert.ok(posted.some(m => m.type === 'scanProgress' && m.seq === 2), 'cancel observed after >= 1 chunk');
  onmessage({ data: { type: 'scan', seq: 3, jobs: [mkJob(16)] } });
  assert.ok(await waitScanDone(3, 1), 'scan after cancel works');

  // ---- scanDone echoes the token snapshotted at scan START ----
  // a palette switch landing mid-scan must not re-stamp stale scores with the
  // NEW token: the app's token gate would then ACCEPT results computed against
  // a palette it already replaced (the pal snapshot prevents mixing palettes
  // inside the scan; the token snapshot closes the loop — see worker.js)
  onmessage({ data: { type: 'init', palette: pal, tok: 'scan|old' } });
  onmessage({ data: { type: 'scan', seq: 4, jobs: [mkJob(16), mkJob(20)] } }); // config 0 runs synchronously
  onmessage({ data: { type: 'init', palette: palBig, tok: 'scan|new' } }); // mid-scan palette switch
  const sd4 = await waitScanDone(4, 2);
  assert.ok(sd4, 'scan completes across a mid-scan init');
  assert.strictEqual(sd4.tok, 'scan|old', 'scanDone echoes the scan-START token, not the mid-scan init');

  // ---- worker result === direct Pipeline.process result, element-wise ----
  // worker.js imports the very pipeline module the main-thread sync fallback
  // runs ("single source of truth ... match bit-for-bit"), but no test ever
  // compared the two paths — a diverged copy of the matching code inside the
  // worker would pass every existing assertion. Same input through the worker
  // bridge and through a direct process() call must agree on every element
  // (deterministic by construction: seeded mulberry32 restarts, no Math.random).
  const BP = await import('../public/js/pipeline.js');
  const CM = await import('../public/js/colormath.js');
  const cmpPal = byId('mard').buildPalette(96, true);
  onmessage({ data: { type: 'init', palette: cmpPal, tok: 'cmp' } });
  const cmpCtx = CM.buildPaletteCtx(cmpPal); // the exact ctx the worker builds from the same palette
  const GWc = 8, GHc = 8, gsrc = new Uint8ClampedArray(GWc * GHc * 4);
  for (let i = 0; i < GWc * GHc; i++) {
    gsrc[i * 4] = (i * 29) % 256; gsrc[i * 4 + 1] = 64 + (i * 13) % 128; gsrc[i * 4 + 2] = (i * 7) % 256;
    gsrc[i * 4 + 3] = i % 17 === 5 ? 0 : 255; // a few transparent cells -> -1 indices on both paths
  }
  const stock = new Array(cmpPal.length).fill(0); // only the first 8 beads carry stock (2 each) -> forces REM substitutions
  for (let i = 0; i < 8; i++) stock[i] = 2;
  const fixtures = [
    { jobId: 60, mode: 'medium', maxColors: 4 },    // subset selection (pickSubset + SUB matcher)
    { jobId: 61, mode: 'medium', stock },           // stock-aware replacement (REM path)
    { jobId: 62, mode: 'perfect', metric: 'oklab' } // non-default matching metric + dither
  ];
  for (const f of fixtures) {
    const label = `fixture ${f.jobId} (${f.mode}${f.maxColors ? ' maxColors=' + f.maxColors : ''}${f.stock ? ' stock' : ''}${f.metric ? ' metric=' + f.metric : ''})`;
    onmessage({ data: { type: 'process', imgData: { data: new Uint8ClampedArray(gsrc) }, gridW: GWc, gridH: GHc, mode: f.mode, maxColors: f.maxColors || 0, stock: f.stock || null, metric: f.metric || null, jobId: f.jobId } });
    const d = posted.find(m => m.type === 'done' && m.jobId === f.jobId);
    assert.ok(d, `${label}: worker done`);
    assert.strictEqual(d.tok, 'cmp', `${label}: computed against the init palette`);
    const ref = BP.process({ src: new Uint8ClampedArray(gsrc), gridW: GWc, gridH: GHc, mode: f.mode, maxColors: (f.maxColors || 0) | 0, stock: f.stock || null, metric: f.metric || null, pal: cmpCtx });
    assert.deepStrictEqual(Array.from(d.result), Array.from(ref.result), `${label}: worker result === sync-fallback result, element-wise`);
    // the scalar outcomes ride the same single-source-of-truth contract
    assert.strictEqual(d.sub, ref.sub, `${label}: sub matches`);
    assert.strictEqual(d.out, ref.out, `${label}: out-of-stock count matches`);
    assert.strictEqual(d.swaps, ref.swaps, `${label}: swap count matches`);
    assert.strictEqual(d.dither, ref.dither, `${label}: dither strength matches`);
  }
  // ---- transfer list（P3 无断言）：done 零拷贝转移结果缓冲 ----
  // worker.js 的 done postMessage 带第二参 [out.result.buffer]——丢掉这个
  // 转移（手改/未来重构）意味着每张图纸都走结构化克隆整拷贝且无测试翻红；
  // 其它消息类型一律不转移
  {
    const iDone = posted.findIndex(m => m.type === 'done' && m.jobId === 42);
    assert.ok(iDone >= 0, 'job 42 done present for transfer check');
    const t = transferred[iDone];
    assert.ok(Array.isArray(t) && t.length === 1 && t[0] === done.result.buffer,
      'done transfers exactly the result buffer (zero-copy)');
    for (let i = 0; i < posted.length; i++)
      assert.ok(posted[i].type === 'done' ? Boolean(transferred[i]) : !transferred[i],
        `transfer list used by done messages only (index ${i}, type ${posted[i].type})`);
  }

  // ---- alive 心跳内容（P3 零断言）：phase 名与归属 id ----
  // worker 的看门狗续约依赖 alive 心跳——phase 必须是 pipeline 的已知档名、
  // 心跳必须带上所属 jobId（process）/seq（scan），否则 app 端无法归因
  {
    const PHASES = new Set(['start', 'subset', 'gamut', 'dither', 'craft-clean']);
    for (const m of posted)
      if (m.type === 'alive') {
        assert.ok(PHASES.has(m.phase), `alive phase is a known stage name (got '${m.phase}')`);
        assert.ok(m.jobId !== undefined || m.seq !== undefined, 'alive carries its correlation id (jobId or seq)');
      }
    const al60 = posted.filter(m => m.type === 'alive' && m.jobId === 60);
    const al62 = posted.filter(m => m.type === 'alive' && m.jobId === 62);
    assert.ok(al60.length > 0 && al60[0].phase === 'start', "job 60's first beat is 'start'");
    // medium 档没有抖动前置段；maxColors=4 有子集选择段
    assert.ok(al60.some(m => m.phase === 'subset'), "job 60 (maxColors) beats 'subset'");
    assert.ok(!al60.some(m => m.phase === 'dither'), "medium tier never beats 'dither'");
    // perfect 档：start < subset? 无 maxColors → 无 subset；gamut 检测后有 dither
    const idx = p => al62.findIndex(m => m.phase === p);
    assert.ok(idx('dither') >= 0, "job 62 (perfect) beats 'dither'");
    assert.ok(idx('start') >= 0 && idx('start') < idx('gamut') && idx('gamut') < idx('dither'),
      "job 62 beats in pipeline order: start < gamut < dither");
    // scan 路径的心跳带 seq、不带 jobId（worker.js startScan 的 phase 转发）
    const scanAlive = posted.filter(m => m.type === 'alive' && m.seq === 1);
    assert.ok(scanAlive.length > 0, 'scan emits alive beats');
    for (const m of scanAlive) assert.strictEqual(m.jobId, undefined, 'scan alive is seq-attributed, not jobId');
  }

  // ---- 非数字 jobId 旁路（P3 零覆盖）：supersession 门只认数字 ----
  // 版本偏差/未来发送方可能不带 jobId——`typeof number` 门必须放行而不是
  // 吞掉（latestJob 此刻 = 62，一个数字 62 以下的 id 会被跳过，不带 id 的
  // 消息不受影响），done 原样回显 undefined jobId；随后的数字 id 语义不变
  {
    const before = posted.length;
    onmessage({ data: { type: 'process', imgData: { data: new Uint8ClampedArray(src) }, gridW: W, gridH: H, mode: 'medium', maxColors: 0, stock: null } });
    const grew = posted.length - before;
    assert.ok(grew >= 3, `jobId-less process still runs (progress/alive/done, ${grew} messages)`);
    const doneNoId = posted.filter(m => m.type === 'done').pop();
    assert.strictEqual(doneNoId.jobId, undefined, 'done echoes the absent jobId as undefined');
    assert.ok(doneNoId.result.length === W * H, 'jobId-less job produces a full grid');
    // 门未被非数字消息推进：新的数字大 id 照常完成；旧数字小 id 仍被跳过
    onmessage({ data: { type: 'process', imgData: { data: new Uint8ClampedArray(src) }, gridW: W, gridH: H, mode: 'medium', maxColors: 0, stock: null, jobId: 63 } });
    assert.ok(posted.some(m => m.type === 'done' && m.jobId === 63), 'numeric job after a jobId-less one still runs');
    const msgs63 = posted.filter(m => m.jobId === 63).length;
    onmessage({ data: { type: 'process', imgData: { data: new Uint8ClampedArray(src) }, gridW: W, gridH: H, mode: 'medium', maxColors: 0, stock: null, jobId: 50 } });
    assert.strictEqual(posted.filter(m => m.jobId === 50).length, 0, 'stale numeric id still superseded (gate unaffected)');
    assert.strictEqual(msgs63 > 0, true);
  }

  } finally {
    if (prevPerf === undefined) delete global.performance; else global.performance = prevPerf;
    if (prevPM === undefined) delete global.postMessage; else global.postMessage = prevPM;
    if (prevSelf === undefined) delete global.self; else global.self = prevSelf;
    if (prevOnmessage === undefined) delete global.onmessage; else global.onmessage = prevOnmessage;
  }
}

module.exports = main().then(() =>
  console.log('   worker protocol (module worker): ready/error handshake + jobId echo + scan + worker≡sync bit-for-bit'));
