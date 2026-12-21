'use strict';
/* app.js worker dispatch discipline (04-P2-14): every {type:'process'} send
   carries the payload ImageData's backing ArrayBuffer in the postMessage
   transfer list — the copy+transfer contract on BOTH dispatch paths:
   - generate(): send = fresh copy of the job's detached-safe keep copy;
     transfer[0] === send.data.buffer (the old code transferred the ORIGINAL
     buffer while the message carried an untransferred clone — a transfer
     list that bought nothing)
   - _workerFailed() respawn re-dispatch: same discipline, copied from the
     still-intact keep (a buffer the first dispatch transferred would be
     detached and unusable — the whole reason keep exists)
   The keep copy must survive both sends with its bytes intact (watchdog /
   sync-fallback paths reprocess it). Same-process hygiene: stubs restored in
   finally. */
const assert = require('node:assert');

const stubEl = () => ({
  addEventListener() {}, classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
  querySelectorAll() { return []; }, querySelector: () => null, style: {}, dataset: {},
  value: '', textContent: '', checked: false, hidden: true, disabled: false, innerHTML: '', appendChild(c) { return c; },
});

module.exports = (async () => {
  // 【P3 顶层替换在 try 外】存根赋值原先位于模块顶层、finally 之外——
  // require(app.js) 或其后任何一步抛错时存根永久泄漏（restore 只挂在
  // IIFE 内的 try/finally 上）。赋值全部移进 try，捕获仍在赋值之前
  const prevDoc = globalThis.document, prevNav = globalThis.navigator, prevLS = globalThis.localStorage,
    prevWin = globalThis.window, prevAddEL = globalThis.addEventListener, prevImg = globalThis.ImageData;
  try {
  globalThis.document = { addEventListener() {}, getElementById: () => stubEl(), createElement: () => stubEl(), body: { appendChild(c) { return c; } } };
  if (!prevNav) globalThis.navigator = {};
  globalThis.localStorage = (() => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), _m: m }; })();
  globalThis.window = globalThis;
  if (!prevAddEL) globalThis.addEventListener = () => {};
  // minimal ImageData ctor shim: app.js gates the transfer branch on
  // `typeof ImageData === 'function'` (Node has no DOM). 【P3 shim 无校验】
  // 只存字段的旧 shim 对构造契约零感知——传错 (data, w, h)（data 非字节
  // 数组、长度 != 4wh、维度非正整数）照样静默通过，而真实构造器会抛
  // TypeError。按 WHATWG 规格校验，让 dispatch 路径每一次 new ImageData
  // 都受真契约约束（app.js:1391/1465/1475/1487 四处构造全部经此校验）
  globalThis.ImageData = class ImageData {
    constructor(data, w, h) {
      if (!(data instanceof Uint8ClampedArray)) throw new TypeError('ImageData: data must be a Uint8ClampedArray, got ' + Object.prototype.toString.call(data));
      if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0)
        throw new TypeError('ImageData: dimensions must be positive integers, got ' + w + 'x' + h);
      if (data.length !== 4 * w * h)
        throw new TypeError('ImageData: data length ' + data.length + ' != 4*' + w + '*' + h);
      this.data = data; this.width = w; this.height = h;
    }
  };

  require('../public/js/app.js');
  const App = globalThis.window.BeadifyApp;

  const GW = 8, GH = 6, N = GW * GH * 4;
  const sent = [];
  const fakeWorker = () => ({
    postMessage(msg, transfer) { sent.push({ msg, transfer }); },
    terminate() {},
  });

  const makeCtx = () => {
    const ctx = Object.assign(Object.create(App), {
      // deterministic overrides: the real downsample/render paths are covered
      // elsewhere; this suite pins only the dispatch discipline
      state: { src: { any: 'source' }, mode: 'medium', maxColors: 0, metric: null },
      jobId: 5,
      worker: fakeWorker(),
      el: { scanOverlay: { hidden: true } },
      closeDrawers() {}, computeDims: () => ({ gridW: GW, gridH: GH }),
      _gridPixels: () => { const a = new Uint8ClampedArray(N); a.fill(200); return a; },
      showLoader() {}, setResultEnabled() {}, stockArrayForPalette: () => null,
      _renewWatchdog() {}, toast() {},
      // respawn path: _workerFailed calls initWorker() before re-dispatching
      initWorker() { this.worker = fakeWorker(); },
    });
    return ctx;
  };

  // ---- generate(): loader painted BEFORE the dispatch (P1-4) ----
  // in a real browser the downsample inside _dispatchGenerate can freeze
  // the main thread for hundreds of ms; the dispatch must wait one
  // committed loader frame (double rAF). Simulate a browser by QUEUEING
  // rAF callbacks instead of running them inline.
  {
      const rafQ = [];
      const prevRAF = globalThis.requestAnimationFrame;
      globalThis.requestAnimationFrame = fn => { rafQ.push(fn); return rafQ.length; };
      try {
        const order = [];
        const ctx = makeCtx();
        ctx.showLoader = () => { order.push('loader'); };
        ctx.el = ctx.el || {};
        // clearImage during the rAF window must CANCEL the queued dispatch
        // (seq bump) — a dispatched-then-dropped job would race the cleared
        // state with a now-matching jobId
        const cancelCtx = makeCtx();
        cancelCtx.showLoader = () => { order.push('loader'); };
        cancelCtx.el = cancelCtx.el || {};

        ctx.generate();
        assert.strictEqual(sent.length, 0, 'nothing dispatched before the rAF window closes');
        assert.deepStrictEqual(order, ['loader'], 'loader shown synchronously, before any heavy work');
        const flush = () => { for (let i = 0; i < 2; i++) { const q = rafQ.splice(0); q.forEach(fn => fn()); } };
        flush();
        assert.strictEqual(sent.length, 1, 'dispatch fires after the double-rAF window');
        assert.strictEqual(sent[0].msg.type, 'process', 'rAF-deferred dispatch is a process message');

        // clearImage inside the window cancels: schedule, clear, flush -> no dispatch
        sent.length = 0;
        cancelCtx.generate();
        assert.strictEqual(sent.length, 0, 'scheduled but not yet dispatched');
        cancelCtx.jobId = 9; cancelCtx._pendingJob = { stale: true };
        cancelCtx._genSeq = (cancelCtx._genSeq || 0) + 1; // what clearImage now does
        rafQ.splice(0).forEach(fn => fn());
        rafQ.splice(0).forEach(fn => fn());
        assert.strictEqual(sent.length, 0, 'a cleared image never dispatches (seq-cancelled)');
      } finally {
        if (prevRAF === undefined) { try { delete globalThis.requestAnimationFrame; } catch (e) { /* n/a */ } }
        else globalThis.requestAnimationFrame = prevRAF;
      }
    }

    // ---- generate(): copy-once + transfer THAT copy ----
    const ctx = makeCtx();
    const oldComparison=ctx._srcGrid=new Uint8ClampedArray([41,22,3,255]);
    ctx.generate();
    assert.strictEqual(sent.length, 1, 'one dispatch');
    const d = sent[0];
    assert.strictEqual(d.msg.type, 'process', 'process message');
    assert.strictEqual(d.msg.gridW, GW, 'gridW echoed');
    assert.strictEqual(d.msg.jobId, 6, 'jobId advanced and echoed');
    assert.ok(Array.isArray(d.transfer) && d.transfer.length === 1, 'transfer list present');
    assert.strictEqual(d.transfer[0], d.msg.imgData.data.buffer, 'transfer list carries exactly the payload buffer');
    // keep copy: a DIFFERENT buffer, still fully intact for the fallbacks
    const keep = ctx._pendingJob.imgData.data;
    assert.notStrictEqual(keep.buffer, d.transfer[0], 'job keep copy is not the transferred buffer');
    assert.strictEqual(keep.byteLength, N, 'keep copy intact (detached-safe)');
    // The pending bytes are intact, but do not overwrite the old chart's
    // comparison pixels until a result is actually adopted.
    assert.strictEqual(ctx._srcGrid,oldComparison,'pending solve preserves previously adopted comparison data');

    // ---- _workerFailed(): respawn re-dispatch honors the same discipline ----
    ctx._workerFailed(ctx._pendingJob, '测试失败');
    assert.strictEqual(sent.length, 2, 'respawn re-dispatched');
    const d2 = sent[1];
    assert.ok(Array.isArray(d2.transfer) && d2.transfer.length === 1, 're-dispatch transfer list present');
    assert.strictEqual(d2.transfer[0], d2.msg.imgData.data.buffer, 're-dispatch transfers exactly its payload buffer');
    assert.strictEqual(d2.msg.imgData.data.byteLength, N, 're-dispatch payload rebuilt from the intact keep copy');
    assert.strictEqual(d2.msg.jobId, 6, 're-dispatch echoes the same jobId');

    console.log('   worker dispatch: loader-before-freeze double-rAF (+seq cancel on clear) + transfer list === payload buffer on generate + respawn re-dispatch');
  } finally {
    globalThis.document = prevDoc; globalThis.localStorage = prevLS; globalThis.window = prevWin;
    if (prevImg === undefined) { try { delete globalThis.ImageData; } catch (e) { /* n/a */ } }
    else globalThis.ImageData = prevImg;
    if (prevNav === undefined) { try { delete globalThis.navigator; } catch (e) { /* getter-only */ } }
    if (prevAddEL === undefined) { try { delete globalThis.addEventListener; } catch (e) { /* n/a */ } }
  }
})().catch(e => { console.error(e); process.exit(1); });
