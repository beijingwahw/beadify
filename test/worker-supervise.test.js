'use strict';
/* app.js-side worker supervision protocol (P2):
   - the 6s watchdog is a LIVENESS probe, not a deadline: any progress/alive
     message renews it, even one from a QUEUED predecessor job (it proves the
     worker is alive and ours will get its turn)
   - expiry respawns the worker ONCE and re-dispatches the in-flight job; a
     second death in a row downgrades to the sync pipeline (a terminated
     worker used to be dropped for the whole session: every later generate
     then froze the UI thread)
   - 'ready' no longer re-earns the respawn credit — only a COMPLETED job
     does (a crash-looping worker handshakes fine on every respawn)
   - done messages carry the palette token they were matched against; a
     result computed into a since-replaced palette (undo/restore mid-generate)
     is dropped instead of recoloring every index
   Driven through the REAL App methods over a fake Worker class and a
   captured-timer setTimeout (the watchdog is all about (re)arming timers).
   Same-process hygiene: every replaced global is restored in finally. */
const assert = require('node:assert');

const prevDoc = globalThis.document, prevNav = globalThis.navigator, prevLS = globalThis.localStorage,
  prevWin = globalThis.window, prevAddEL = globalThis.addEventListener,
  prevWorker = globalThis.Worker, prevSetTO = globalThis.setTimeout, prevClearTO = globalThis.clearTimeout;
const stubEl = () => ({
  addEventListener() {}, classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
  querySelectorAll() { return []; }, querySelector() { return null; }, style: {}, dataset: {},
  value: '', textContent: '', checked: false, hidden: true, disabled: false, appendChild() {}, setAttribute() {},
});
globalThis.document = { addEventListener() {}, getElementById: () => stubEl(), createElement: () => stubEl(), body: { appendChild() {} } };
if (!prevNav) globalThis.navigator = {};
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.window = globalThis;
if (!prevAddEL) globalThis.addEventListener = () => {};

// captured timers: every setTimeout lands in a registry the tests fire by
// hand. Assertions are DELTA-based — in the shared test process, stray
// timers from earlier suites may land in the registry between blocks.
// 【P3 setTimeout 不记录 ms】delay 原先被 shim 丢弃——6s 看门狗 / 12s
// 扫描死线（app.js:1367 的三元与 :1810）从未被断言，改错预算不会翻红
const timers = []; let timerSeq = 1;
globalThis.setTimeout = (fn, ms) => { const t = { id: timerSeq++, fn, ms, dead: false }; timers.push(t); return t.id; };
globalThis.clearTimeout = id => { const t = timers.find(x => x.id === id); if (t) t.dead = true; };
const liveTimers = () => timers.filter(t => !t.dead);
const newestId = () => { const ls = liveTimers(); if (!ls.length) throw new Error('no live timer'); return ls[ls.length - 1].id };
const timerMs = id => { const t = timers.find(x => x.id === id); if (!t) throw new Error('timer ' + id + ' unknown'); return t.ms };
const fireTimer = id => { const t = timers.find(x => x.id === id); if (!t || t.dead) throw new Error('timer ' + id + ' not live'); t.dead = true; t.fn(); };

// fake Worker: records posted messages, delivers 'ready' as a microtask
const instances = [];
globalThis.Worker = class {
  constructor(url, opts) {
    this.url = url; this.opts = opts; this.onerror = null; this.onmessage = null;
    this.terminated = false; this._inbox = [];
    instances.push(this);
    Promise.resolve().then(() => { if (this.onmessage && !this.terminated) this.onmessage({ data: { type: 'ready' } }); });
  }
  postMessage(m) { this._inbox.push(m); }
  terminate() { this.terminated = true; }
};

const tick = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const JOB = () => ({ imgData: { data: new Uint8ClampedArray(16) }, gridW: 2, gridH: 2, mode: 'basic', maxColors: 0, metric: 'de2000', stock: null });

module.exports = (async () => {
  require('../public/js/app.js'); // real module graph; top-level shims above
  const App = globalThis.window.BeadifyApp;
  assert.ok(App, 'App exported on window.BeadifyApp');
  const fresh = () => { instances.length = 0; timers.length = 0; };
  const makeCtx = () => Object.assign(Object.create(App), {
    state: { brand: 'mard', tier: 96, nospec: true, mode: 'perfect' },
    el: {
      loaderText: { textContent: '' }, loaderPercent:{textContent:'',hidden:true}, loaderBar: { style: {} },
      scanOverlay: { hidden: true }, scanProgress: { textContent: '' },
    },
    jobId: 0, _pendingJob: null, _workerFails: 0, toasts: [],
    toast(msg) { this.toasts.push(msg); },
    hideLoader() { this._hid = true; },
    closeScan() { this._scanClosed = true; },
    syncProcessJob(job) { this._synced = job; },
    onProcessDone(m) { this._done = m; clearTimeout(this._genTimer); }, // real onProcessDone clears the watchdog
  });

  try {
    // ---- 1. liveness renewal is not jobId-filtered ----
    fresh();
    const ctx = makeCtx();
    App.initWorker.call(ctx);
    const w1 = instances[instances.length - 1];
    await tick(); // ready handshake
    assert.strictEqual(ctx._workerReady, true, 'ready delivered');
    const init0 = w1._inbox[0];
    assert.strictEqual(init0.type, 'init', 'initial init posted');
    assert.ok(typeof init0.tok === 'string' && init0.tok.length, 'initial init carries a palette token');
    ctx.jobId = 9;
    const job = JOB(); ctx._pendingJob = job;
    const stray = liveTimers().length; // shared process: ignore foreign timers
    w1.onmessage({ data: { type: 'progress', p: 0.5, jobId: 8 } }); // QUEUED predecessor's progress
    assert.strictEqual(liveTimers().length, stray + 1, 'predecessor progress renews the watchdog');
    assert.strictEqual(ctx.el.loaderText.textContent, '', "predecessor progress doesn't touch our UI");
    const idBefore = newestId();
    w1.onmessage({ data: { type: 'alive', phase: 'subset', jobId: 8 } }); // phase beat
    assert.strictEqual(liveTimers().length, stray + 1, 'alive re-arms (one live watchdog)');
    assert.notStrictEqual(newestId(), idBefore, 'renewal replaced the timer');
    w1.onmessage({ data: { type: 'progress', p: 0.5, jobId: 9 } }); // OUR progress
    assert.strictEqual(ctx.el.loaderText.textContent, '正在匹配豆色', 'own progress is scoped to the initial stage');
    assert.strictEqual(ctx.el.loaderPercent.textContent, '50%', 'the measured portion stays visible');
    w1.onmessage({data:{type:'progress',p:1,jobId:9}});
    assert.strictEqual(ctx.el.loaderPercent.hidden,true,'the rest of the computation must never show 100%');
    assert.strictEqual(ctx.el.loaderText.textContent,'正在复核图纸');
    w1.onmessage({data:{type:'alive',phase:'adaptive',jobId:9}});
    w1.onmessage({data:{type:'alive',phase:'subset',jobId:9}});
    w1.onmessage({data:{type:'progress',p:.25,jobId:9}});
    assert.strictEqual(ctx.el.loaderText.textContent,'正在比较可用配色','nested matching must not regress the display');
    w1.onmessage({data:{type:'alive',phase:'apex',jobId:9}});
    w1.onmessage({data:{type:'alive',phase:'dither',jobId:8}});
    assert.strictEqual(ctx.el.loaderText.textContent,'正在优化远观效果','stale messages only renew liveness');
    w1.onmessage({data:{type:'alive',phase:'craft-clean',jobId:9}});
    assert.strictEqual(ctx.el.loaderText.textContent,'正在整理孤珠');
    assert.strictEqual(ctx.el.loaderPercent.hidden,true);
    assert.strictEqual(ctx.toasts.length, 0, 'renewals are silent');
    const wd1 = newestId(); // the armed watchdog (armed synchronously by the renewal above)
    assert.strictEqual(timerMs(wd1), 6000, 'generate watchdog budget is the 6s liveness contract');

    // ---- 2. watchdog expiry: respawn once + re-dispatch, then sync ----
    fireTimer(wd1); // the worker went silent
    assert.strictEqual(instances.length, 2, 'worker respawned');
    assert.strictEqual(w1.terminated, true, 'silent worker terminated');
    const w2 = instances[1];
    assert.ok(w2._inbox.some(m => m.type === 'process' && m.jobId === 9), 'in-flight job re-dispatched');
    assert.strictEqual(w2._inbox[0].type, 'init', 'fresh worker re-armed with the palette first');
    assert.ok(ctx.toasts.some(t => t.includes('正在重启')), 'user told about the respawn');
    assert.strictEqual(ctx.el.loaderText.textContent,'正在重新计算图纸','retry starts a fresh truthful display');
    await tick();
    assert.strictEqual(ctx._workerFails, 1, "'ready' alone does not re-earn the respawn credit");
    assert.ok(liveTimers().length >= 1, 'watchdog re-armed over the re-dispatched job');
    w2.onmessage({ data: { type: 'progress', p: 0, jobId: 9 } }); // ack renews
    const wd2 = newestId();
    fireTimer(wd2); // the fresh worker dies on the same job too
    assert.strictEqual(instances.length, 2, 'no infinite respawn loop');
    assert.strictEqual(w2.terminated, true, 'repeat failure terminates for good');
    assert.strictEqual(ctx.worker, null, 'session downgraded: no worker');
    assert.strictEqual(ctx._synced, job, 'job re-run synchronously');
    assert.ok(ctx.toasts.some(t => t.includes('改用同步处理')), 'user told about the downgrade');

    // ---- 3. done against a REPLACED palette is dropped ----
    fresh();
    const ctx3 = makeCtx();
    App.initWorker.call(ctx3);
    const w3 = instances[0];
    ctx3._palTok = 'mard|96|1';
    ctx3.jobId = 3; const job3 = JOB(); ctx3._pendingJob = job3;
    const before3 = liveTimers().length;
    App._renewWatchdog.call(ctx3);
    assert.strictEqual(liveTimers().length, before3 + 1, 'watchdog armed');
    w3.onmessage({ data: { type: 'done', jobId: 3, tok: 'youken|408|1', result: [0, 1] } });
    assert.strictEqual(ctx3._done, undefined, 'stale-palette result dropped');
    assert.strictEqual(ctx3._pendingJob, null, 'pending job cleared');
    assert.ok(ctx3._hid, 'loader hidden');
    assert.ok(ctx3.toasts.some(t => t.includes('已忽略')), 'drop is explained to the user');
    assert.strictEqual(liveTimers().length, before3, 'watchdog cleared with the job');

    // ---- 4. done with the CURRENT palette applies + re-earns respawn credit ----
    fresh();
    const ctx4 = makeCtx();
    App.initWorker.call(ctx4);
    const w4 = instances[0];
    ctx4._palTok = 'mard|96|1'; ctx4._workerFails = 2;
    ctx4.jobId = 4; ctx4._pendingJob = JOB();
    const before4 = liveTimers().length;
    App._renewWatchdog.call(ctx4);
    const m4 = { type: 'done', jobId: 4, tok: 'mard|96|1', result: [0, 1] };
    w4.onmessage({ data: m4 });
    assert.strictEqual(ctx4._done, m4, 'result applied');
    assert.strictEqual(ctx4._workerFails, 0, 'completed job re-earns the respawn credit');
    assert.strictEqual(liveTimers().length, before4, 'watchdog cleared');

    // ---- 5. load-phase failure: permanent sync, no respawn ----
    fresh();
    const ctx5 = makeCtx();
    App.initWorker.call(ctx5);
    ctx5._workerReady = false; // script never parsed
    const job5 = JOB(); ctx5._pendingJob = job5;
    instances[0].onerror(new Error('404'));
    assert.strictEqual(ctx5._synced, job5, 'load failure runs the job synchronously');
    assert.strictEqual(instances.length, 1, 'no respawn: a fresh Worker hits the same 404');
    assert.strictEqual(ctx5._workerFails, 99, 'downgrade marked permanent');
    assert.strictEqual(ctx5.worker, null, 'worker dropped');

    // ---- 5b. respawn ITSELF fails (constructor throws): the job must fall
    // back to sync, not hang with the loader up (P2-D). The old code's
    // `if(this.worker && job ...)` had no else-leg — _genTimer was already
    // cleared and nothing ever re-armed or resolved ----
    fresh();
    const ctx5b = makeCtx();
    App.initWorker.call(ctx5b);
    await tick();
    const RealWorker = globalThis.Worker;
    let ctorCalls = 0;
    globalThis.Worker = class { constructor() { ctorCalls++; throw new Error('CSP blocked') } };
    try {
      ctx5b.jobId = 11; const job5b = JOB(); ctx5b._pendingJob = job5b;
      App._renewWatchdog.call(ctx5b);
      const wd5b = newestId();
      fireTimer(wd5b); // watchdog: tries respawn -> constructor throws
      assert.strictEqual(ctorCalls, 1, 'respawn attempted');
      assert.strictEqual(ctx5b.worker, null, 'no worker after failed respawn');
      assert.strictEqual(ctx5b._synced, job5b, 'failed respawn falls back to SYNC processing');
      assert.strictEqual(ctx5b._pendingJob, null, 'pending job consumed (no hang)');
      assert.ok(ctx5b.toasts.some(t => t.includes('改用同步处理')), 'user told about the sync downgrade');
    } finally {
      globalThis.Worker = RealWorker;
    }

    // ---- 6. applyPalette token consistency ----
    fresh();
    const ctx6 = makeCtx();
    App.initWorker.call(ctx6);
    const w6 = instances[0];
    App.applyPalette.call(ctx6);
    assert.strictEqual(ctx6._palTok, 'mard|96|1', 'token reflects brand|tier|nospec');
    assert.strictEqual(w6._inbox[w6._inbox.length - 1].tok, 'mard|96|1', 'init carries the token');
    ctx6.state.brand = 'youken'; ctx6.state.tier = 408;
    App.applyPalette.call(ctx6);
    // youken without special-material colors tops out at 377 — applyPalette
    // snaps the tier, and the token reflects the SNAPPED palette (the one
    // actually built), which is exactly what the worker must be told
    assert.strictEqual(ctx6._palTok, 'youken|377|1', 'palette switch advances the token (tier snapped)');
    assert.strictEqual(w6._inbox[w6._inbox.length - 1].tok, 'youken|377|1', 'worker re-init carries the new token');

    // renewal without a pending job must be a no-op (no stray timers)
    fresh();
    const ctx7 = makeCtx();
    App.initWorker.call(ctx7);
    const before7 = liveTimers().length;
    instances[0].onmessage({ data: { type: 'progress', p: 0.1, jobId: 1 } });
    assert.strictEqual(liveTimers().length, before7, 'no watchdog without a pending job');

    // ---- 7. 'ready' renews the watchdog while a job is pending ----
    // slow-network first load / respawn: the worker script (module worker +
    // its import chain) can download for >6s while OUR job already waits —
    // 'ready' proves the worker is coming alive, so it must renew the probe
    // instead of misjudging the download as silence (which used to downgrade
    // the whole session to the freezing sync path after one restart)
    fresh();
    const ctxR = makeCtx();
    App.initWorker.call(ctxR);
    await tick(); // initial handshake (no pending job -> renewal is a no-op)
    const wR = instances[0];
    ctxR.jobId = 5; ctxR._pendingJob = JOB();
    const beforeR = liveTimers().length;
    wR.onmessage({ data: { type: 'ready' } }); // e.g. respawn handshake mid-job
    assert.strictEqual(liveTimers().length, beforeR + 1, "'ready' renews the watchdog while a job is pending");
    assert.strictEqual(ctxR._workerReady, true, 'ready flag still set');
    assert.strictEqual(timerMs(newestId()), 6000, "'ready' renewal keeps the 6s budget");

    // ---- 7b. 扫描占队（_scanAhead）时看门狗预算翻倍 ----
    // worker 一次只磨一个配置：generate 排在长扫描后面时，一个 6s 预算
    // 会在扫描自然推进中误杀健康 worker（app.js:1367 的三元）。_scanAhead
    // 由消息形态守真：携带 seq 的 alive = 扫描配置心跳（队列被扫描占着）
    // → 12s 预算；progress / 只带 jobId 的 alive = 队列已排空 → 6s
    fresh();
    const ctxA = makeCtx();
    App.initWorker.call(ctxA);
    await tick();
    const wA = instances[0];
    ctxA.jobId = 6; ctxA._pendingJob = JOB();
    wA.onmessage({ data: { type: 'alive', phase: 'dither', seq: 3 } }); // scan-scoped beat
    assert.strictEqual(timerMs(newestId()), 12000, 'scan-queued (alive+seq) renewal arms the 12s budget');
    wA.onmessage({ data: { type: 'alive', phase: 'gamut', jobId: 7 } }); // a process beat: queue drained
    assert.strictEqual(timerMs(newestId()), 6000, 'process-scoped alive (no seq) returns to the 6s budget');
    wA.onmessage({ data: { type: 'progress', p: 0, jobId: 6 } });
    assert.strictEqual(timerMs(newestId()), 6000, 'progress renewal keeps the 6s budget');

    // ---- 8. scan watchdog: silent worker -> toast + close, no respawn ----
    // a scan posted to a worker that then hangs (no crash) used to leave the
    // progress panel stuck on 正在扫描 x/y forever; the 12s deadline must
    // toast and close the panel WITHOUT restarting an otherwise healthy worker
    const SCAN_JOBS = () => [{ src: { data: new Uint8ClampedArray(16) }, gridW: 2, gridH: 2, mode: 'basic', maxColors: 0, metric: 'de2000' }];
    fresh();
    const ctxS = makeCtx();
    App.initWorker.call(ctxS);
    await tick();
    const wS = instances[0];
    ctxS.el.scanOverlay.hidden = false;
    ctxS._scanSeq = 1;
    ctxS._buildScanJobs = async () => SCAN_JOBS(); // unit focus: the deadline, not the prep
    const beforeS = liveTimers().length;
    await App._runScan.call(ctxS, 1); // posts the scan + arms the 12s deadline
    assert.ok(wS._inbox.some(m => m.type === 'scan' && m.seq === 1), 'scan posted to the worker');
    assert.strictEqual(liveTimers().length, beforeS + 1, 'scan watchdog armed');
    assert.strictEqual(timerMs(newestId()), 12000, 'scan deadline budget is 12s (advisory scan, generous)');
    fireTimer(newestId()); // the worker received the scan and went silent
    assert.ok(ctxS.toasts.some(t => t.includes('扫描超时')), 'timeout surfaced as a toast');
    assert.strictEqual(ctxS._scanClosed, true, 'scan panel closed on timeout');
    assert.strictEqual(instances.length, 1, 'worker NOT restarted (scan is advisory — conservative choice)');

    // ---- 9. scanDone clears the scan watchdog (no zombie deadline) ----
    fresh();
    const ctxD = makeCtx();
    App.initWorker.call(ctxD);
    await tick();
    const wD = instances[0];
    ctxD.el.scanOverlay.hidden = false; ctxD._scanSeq = 2;
    ctxD._buildScanJobs = async () => SCAN_JOBS();
    const beforeD = liveTimers().length;
    await App._runScan.call(ctxD, 2);
    assert.strictEqual(liveTimers().length, beforeD + 1, 'scan watchdog armed');
    wD.onmessage({ data: { type: 'scanDone', seq: 2, results: [] } });
    assert.strictEqual(liveTimers().length, beforeD, 'deadline cleared when the scan completes');

    console.log('   worker supervision: liveness renewal / respawn-once / tok gate / load-phase fallback / scan watchdog');
  } finally {
    globalThis.document = prevDoc; globalThis.localStorage = prevLS; globalThis.window = prevWin;
    globalThis.Worker = prevWorker; globalThis.setTimeout = prevSetTO; globalThis.clearTimeout = prevClearTO;
    if (prevNav === undefined) { try { delete globalThis.navigator; } catch (e) { /* getter-only on newer node */ } }
    // else: navigator was never replaced (its getter returned the real one)
    if (prevAddEL === undefined) { try { delete globalThis.addEventListener; } catch (e) { /* n/a */ } }
    // else: never replaced
  }
})();
