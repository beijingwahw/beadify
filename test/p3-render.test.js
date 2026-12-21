'use strict';
/* P3 round · renderer + service-worker regressions:
   - C1 setZoom/setCellSize/setData re-clamp pan (zoom-out after a corner pan
     used to leave the grid entirely off-screen)
   - C2 hover: latest-event wins, mouseleave cancels the queued frame (the tip
     used to resurrect after leaving the canvas)
   - C13 the ResizeObserver is stored + disconnectable (destroy())
   - C14 fitZoom fits inside the ruler-free band, not the full viewport
   - C16 downloadBlob clicks an ATTACHED anchor and defers the revoke
   - C5 a failed background cache.put is not an unhandled rejection
   - C6 install fetches each URL exactly once (shell + entry were double-fetched) */
const assert = require('node:assert');

const prevDoc = globalThis.document, prevWin = globalThis.window, prevRAF = globalThis.requestAnimationFrame,
  prevCAF = globalThis.cancelAnimationFrame, prevRO = globalThis.ResizeObserver;

class Mock2D {
  constructor() { this.ops = 0 }
  setTransform() {} fillRect() { this.ops++ } drawImage() {} beginPath() {} arc() {} fill() {} stroke() {}
  fillText() {} moveTo() {} lineTo() {} measureText() { return { width: 10 } }
}
class MockCanvas {
  constructor() { this.width = 300; this.height = 150; this.style = {}; this._ctx = new Mock2D() }
  getContext() { return this._ctx }
  addEventListener(ev, fn) { (this._h = this._h || {})[ev] = fn }
  removeEventListener(ev, fn) { if (this._h && this._h[ev] === fn) delete this._h[ev] }
  getBoundingClientRect() { return { left: 0, top: 0, width: this._vw || 800, height: 600 } }
  toBlob(cb) { cb(null) } toDataURL() { return 'data:' }
}
const rafQ = []; // {id, fn} — cancelAnimationFrame must actually remove entries
let rafSeq = 0;
// the body stub tracks attachment so C16 can prove the download anchor is
// clicked while connected (parentNode follows _attached)
const bodyStub = { appendChild(a) { a._attached = true; }, removeChild(a) { a._attached = false; } };
globalThis.document = { createElement: tag => new MockCanvas(), body: bodyStub };
globalThis.window = { devicePixelRatio: 1 };
globalThis.requestAnimationFrame = fn => { const id = ++rafSeq; rafQ.push({ id, fn }); return id };
globalThis.cancelAnimationFrame = id => { const i = rafQ.findIndex(e => e.id === id); if (i >= 0) rafQ.splice(i, 1) };

module.exports = (async () => {
  const { BeadRenderer } = require('../public/js/renderer.js');
  const { setPalette } = require('../public/js/colorscience.js');
  const { byId } = require('../public/js/brands.js');
  const { BeadifyUtil: U } = require('../public/js/shared.js');

  const flush = () => { while (rafQ.length) rafQ.shift().fn(); };

  // ---- C1: geometry changes re-clamp pan ----
  {
    setPalette(byId('mard').buildPalette(96, true));
    const r = new BeadRenderer(new MockCanvas(), {});
    r._vw = 800; r._vh = 600;
    r.setData(new Int32Array(96 * 96).fill(0), 96, 96); // 96*96 cells @ 14px
    r.setZoom(2); flush();
    // 激活 ops 插桩（P3 死插桩）：Mock2D 的计数器从未被读过——render() 若
    // 因守卫回归早退，本块全部几何断言仍会在「零绘制」下通过。钉住：一次
    // 刷新帧必须真的向 2D 上下文落笔（背景 fillRect 等）
    const ctx2d = r.canvas._ctx;
    const painted = ctx2d.ops;
    r.panBy(5, 5); flush();
    assert.ok(ctx2d.ops > painted, `a flushed frame paints to the 2D context (${ctx2d.ops - painted} fillRects)`);
    r.panBy(-99999, -99999); flush(); // clamps to the far corner
    // zoom OUT hard via the button path: content shrinks ~13x under the same pan
    for (let i = 0; i < 14; i++) r.setZoom(r.zoom / 1.2);
    flush();
    const cellz = r.cellPx();
    const destX = -r.panX, destY = -r.panY; // ruler off
    assert.ok(destX + 96 * cellz > 0, `content right edge on-screen after zoom-out (${(destX + 96 * cellz).toFixed(0)}px)`);
    assert.ok(destX < 800, 'content left edge on-screen');
    assert.ok(destY + 96 * cellz > 0 && destY < 600, 'content vertically on-screen');
    // pan sits inside the clamp band (small content: centered resting zone)
    const gw = 96 * cellz;
    const rest = (gw - 800) / 2;
    assert.ok(r.panX >= rest - gw / 2 - 1 && r.panX <= rest + gw / 2 + 1, 'panX inside the permitted band');
    // setCellSize also re-clamps
    r.panBy(99999, 99999); r.setCellSize(4); flush();
    assert.ok(-r.panX + 96 * 4 > 0 && -r.panX < 800, 'cell-size change keeps content visible');
  }

  // Toolbars mount in the same task as the first result. Fit must measure the
  // reduced viewport immediately, rather than using the stale observer size.
  {
    const r=new BeadRenderer(new MockCanvas(),{});
    r._vh=496;r._vw=320;
    r._scrollEl={clientWidth:320,clientHeight:289};
    r.setData(new Int32Array(29*29).fill(0),29,29);
    r.fitZoom();
    assert.equal(r._vh,289);
    const top=-r.panY,bottom=top+r.gridH*r.cellPx();
    assert.ok(top>=11&&bottom<=278,'the whole result sits above fixed controls with a margin');
  }

  // ---- C2: hover latest-event + leave-cancel ----
  {
    const r = new BeadRenderer(new MockCanvas(), {});
    r._vw = 800; r._vh = 600;
    // viewport-filling grid so pan rests at 0 and client coords map 1:1
    r.setData(new Int32Array(60 * 60).fill(0), 60, 60);
    assert.strictEqual(r.panX, 0, 'precondition: content >= viewport pins pan at 0');
    const seen = [];
    r.onHover = info => seen.push(info);
    r.bindHover();
    const h = r.canvas._h;
    const mv = (x, y) => h.mousemove({ clientX: x, clientY: y });
    mv(55, 55); mv(85, 85); // two events inside ONE frame (cellz 14)
    flush();
    assert.strictEqual(seen.length, 1, 'one frame, one callback');
    assert.deepStrictEqual([seen[0].x, seen[0].y], [6, 6], 'the LATEST event wins (was the first)');
    // move -> leave within one frame: the queued frame must NOT resurrect the tip
    seen.length = 0;
    mv(15, 15);
    h.mouseleave();
    flush();
    assert.strictEqual(seen.length, 1, 'leave produced exactly its null callback');
    assert.strictEqual(seen[0], null, 'last callback is null (no post-leave resurrection)');
    // events off-grid answer null on the next frame
    seen.length = 0;
    mv(5000, 5000);
    flush();
    assert.strictEqual(seen[0], null, 'off-grid hover reports null');
  }

  // ---- C13: ResizeObserver stored + destroy() ----
  {
    let observed = 0, disconnected = 0;
    globalThis.ResizeObserver = class { observe() { observed++ } disconnect() { disconnected++ } };
    try {
      const r = new BeadRenderer(new MockCanvas(), {});
      r.attachScroll({ clientWidth: 100, clientHeight: 100 });
      assert.strictEqual(observed, 1, 'observer attached');
      assert.ok(r._ro, 'observer handle stored (was dropped on the floor)');
      r.scheduleRender(); // queue a frame
      assert.ok(r._raf, 'frame queued');
      r.destroy();
      assert.strictEqual(disconnected, 1, 'observer disconnected');
      assert.strictEqual(r._raf, 0, 'queued frame cancelled');
      // ---- C13b: destroy() 同时解绑 bindHover 的监听对（P3 #8 的钉子）----
      // 旧实现从不解绑：监听→canvas→renderer→backing canvas 的引用链只有
      // 监听一环可断，16M px 位图靠 GC 永远收不回（MockCanvas 此前连
      // removeEventListener 都没有，_unbindHover 的 try/catch 把缺失静默吞掉）
      const rc = new BeadRenderer(new MockCanvas(), {});
      rc._vw = 800; rc._vh = 600;
      rc.setData(new Int32Array(20 * 20).fill(0), 20, 20);
      rc.bindHover();
      assert.ok(rc.canvas._h.mousemove && rc.canvas._h.mouseleave, 'hover pair bound');
      rc.destroy();
      assert.ok(!rc.canvas._h.mousemove && !rc.canvas._h.mouseleave,
        'destroy removed both hover listeners (canvas no longer pins the renderer + backing store)');
    } finally {
      if (prevRO === undefined) delete globalThis.ResizeObserver;
      else globalThis.ResizeObserver = prevRO;
    }
  }

  // ---- C14: fitZoom honors the ruler band ----
  {
    const r = new BeadRenderer(new MockCanvas(), {});
    r._vw = 800; r._vh = 600;
    r.setData(new Int32Array(20 * 20).fill(0), 20, 20);
    r.showRuler = true;
    r.fitZoom(); flush();
    const gw = 20 * r.cellPx(), RULER = 22;
    const band = 800 - RULER;
    const destX = RULER - r.panX;
    assert.ok(Math.abs(destX - (RULER + (band - gw) / 2)) <= 1.5,
      `fitted content centered in [ruler, vp] (destX=${destX.toFixed(1)}, band center ${RULER + (band - gw) / 2})`);
    assert.ok(destX >= RULER - 1, 'content starts right of the ruler strip');
    // ruler off: exactly the old full-viewport centering
    r.showRuler = false;
    r.fitZoom(); flush();
    const destX2 = -r.panX;
    assert.ok(Math.abs(destX2 - (800 - gw) / 2) <= 1.5, 'no ruler: full-viewport centering preserved');
  }

  // ---- C15: dynamic zoom floor — max-size patterns stay fully zoomable-out ----
  // 手机端 128px 珠 × 96 列 ≈ 12k px 内容，旧的固定 .15 地板让内容始终 4-5× 于
  // 视口——pinch/滚轮/按钮、连「适应」自己都缩不出去（现场 bug）。地板改为
  // min(.15, fit×.9)：大图可缩到全貌，小图保持旧行为。
  {
    const r = new BeadRenderer(new MockCanvas(), {});
    r._vw = 390; r._vh = 700;                     // 手机竖屏视口
    r.setData(new Int32Array(96 * 96).fill(0), 96, 96);
    r.setCellSize(128);                            // 尺寸滑条最大档
    assert.ok(r.minZoom() < .15, `huge pattern floor drops below .15 (got ${r.minZoom().toFixed(4)})`);
    // 地板必须恰好容下整幅图（留 10% 余量）：全宽/全高都在带内
    const floor = r.minZoom(), cellz = 128 * floor;
    assert.ok(96 * cellz <= 390 - 24 + 1e-6, 'floor keeps full width inside the viewport band');
    assert.ok(96 * cellz <= 700 - 24 + 1e-6, 'floor keeps full height inside the viewport band');
    // zoom-out 一路打到地板（旧代码这里被 .15 卡死）
    r.setZoom(1);
    for (let i = 0; i < 40; i++) r.setZoom(r.zoom / 1.2);
    assert.ok(r.zoom <= floor * 1.01, `sustained zoom-out reaches the dynamic floor (zoom=${r.zoom.toFixed(4)}, floor=${floor.toFixed(4)})`);
    assert.ok(96 * r.cellPx() <= 390 + 1e-6, 'content fully on-screen at the floor');
    // fitZoom 现在真的能 fit 大图（旧代码 z>.15?z:.15 把 fit 也钳死）
    r.setZoom(1); r.fitZoom(); flush();
    assert.ok(96 * r.cellPx() <= 390 - 24 + 1.5, 'fitZoom brings the whole pattern into the band');
    // 小图（20×20@14px）地板保持旧的 .15
    const r2 = new BeadRenderer(new MockCanvas(), {});
    r2._vw = 390; r2._vh = 700;
    r2.setData(new Int32Array(20 * 20).fill(0), 20, 20);
    assert.ok(Math.abs(r2.minZoom() - .15) < 1e-9, `small pattern keeps the .15 floor (got ${r2.minZoom()})`);
  }

  // ---- C16: downloadBlob attaches the anchor before clicking ----
  {
    const clicks = [];
    const anchors = [];
    const prevCreate = globalThis.document.createElement;
    const prevObjURL = globalThis.URL.createObjectURL, prevRevoke = globalThis.URL.revokeObjectURL;
    // downloadBlob defers the revoke with a REAL 10s setTimeout — armed, it
    // holds this test process open long after the suite is done (stock-ui
    // captures timers for the same reason). Capture instead of arm.
    const prevTO = globalThis.setTimeout;
    const timers = [];
    globalThis.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length };
    globalThis.document.createElement = tag => {
      if (tag !== 'a') return prevCreate(tag);
      const a = { tag, click() { clicks.push({ attached: !!a._attached }) } };
      Object.defineProperty(a, 'parentNode', { get() { return a._attached ? bodyStub : null } });
      anchors.push(a); return a;
    };
    let revoked = 0;
    globalThis.URL.createObjectURL = () => 'blob:x';
    globalThis.URL.revokeObjectURL = () => { revoked++ };
    try {
      U.downloadBlob('f.png', { size: 1 });
      assert.strictEqual(clicks.length, 1, 'anchor clicked');
      assert.strictEqual(clicks[0].attached, true, 'anchor was IN the document at click time');
      assert.strictEqual(anchors[0].parentNode, null, 'anchor removed after the click');
      assert.strictEqual(revoked, 0, 'blob URL not revoked synchronously (deferred for staged downloads)');
      assert.strictEqual(timers.length, 1, 'the deferred revoke was CAPTURED, not armed (suite exits promptly)');
      assert.strictEqual(timers[0].ms, 10000, 'revoke deferred by the full 10s staging window');
    } finally {
      globalThis.document.createElement = prevCreate;
      globalThis.URL.createObjectURL = prevObjURL;
      globalThis.URL.revokeObjectURL = prevRevoke;
      globalThis.setTimeout = prevTO;
    }
  }

  // ---- C5 + C6: service worker install/fetch behavior (script shim) ----
  {
    const fetches = new Map(); // url -> count
    const cacheEntries = new Map();
    const fakeCache = {
      put: async (u,r) => { if (cacheEntries._rejectNext) { cacheEntries._rejectNext=false; throw new Error('quota') } cacheEntries.set(String(u),r); },
      match: async u => cacheEntries.get(typeof u==='string'?u:u.url),
    };
    const caches = { open: async () => fakeCache, match: async () => undefined };
    const listeners = {};
    const self = {
      addEventListener: (t, fn) => { listeners[t] = fn },
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
      location: { origin: 'http://x' },
    };
    const fs=require('node:fs'),path=require('node:path'),publicDir=path.join(__dirname,'../public');
    const fetchLike = async url => {
      const u=typeof url==='string'?url:url.url;
      fetches.set(u, (fetches.get(u) || 0) + 1);
      const route=new URL(u,'http://x/').pathname;
      return new globalThis.Response(fs.readFileSync(path.join(publicDir,route==='/'?'index.html':route.slice(1))));
    };
    const prevSelf = globalThis.self, prevCaches = globalThis.caches, prevFetchSW = globalThis.fetch;
    const prevRej = [];
    const onRej = e => prevRej.push(e);
    process.on('unhandledRejection', onRej);
    globalThis.self = self; globalThis.caches = caches; globalThis.fetch = fetchLike;
    try {
      require('../public/sw.js');
      assert.ok(listeners.install && listeners.fetch && listeners.activate, 'SW registers its listeners');
      const ev = { waitUntil: p => { ev._p = p } };
      listeners.install(ev);
      await ev._p;

      // C6: each URL fetched exactly once across discovery + precache
      assert.strictEqual(fetches.get('./index.html'), 1, 'shell fetched exactly once (was twice)');
      const appFetches = [...fetches.keys()].filter(k => k.includes('app.js?v=')).map(k => fetches.get(k));
      assert.strictEqual(appFetches.length, 1, 'versioned entry discovered');
      assert.strictEqual(appFetches[0], 1, 'versioned entry fetched exactly once (was twice)');
      // WORKER_ASSET is 'js/worker.js' pre-bump and 'js/worker.js?v=<hash>'
      // after tools/bump-version.js rewrites it — assert against the source
      const swSrcNow = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'public', 'sw.js'), 'utf8');
      const waNow = /const WORKER_ASSET = '([^']+)'/.exec(swSrcNow);
      assert.ok(waNow, 'sw.js declares its WORKER_ASSET literal');
      assert.ok(cacheEntries.has(waNow[1]), `worker precached via the WORKER_ASSET literal (${waNow[1]})`);
      const cachedWorkers=[...cacheEntries.keys()].filter(k=>/(?:^|\/)[^/]*worker\.js(?:\?|$)/.test(k)).sort();
      assert.deepStrictEqual(cachedWorkers,[waNow[1],'./js/silhouette-worker.js','./js/photo-prep-worker.js','./js/guarded-beads-worker.js','./js/advisor-sample-worker.js','./js/paper-export-worker.js','./js/contour-stencil-worker.js'].sort(),
        'only explicit workers are precached; no regex-mined worker URL');

      // C5: a failing background cache.put must not become an unhandled rejection
      cacheEntries._rejectNext = true;
      const freq = { method: 'GET', url: 'http://x/assets/favicon.svg', mode: 'no-cors' };
      let responded = null;
      const fev = { request: freq, respondWith: p => { responded = p } };
      listeners.fetch(fev);
      const resp = await responded;
      assert.strictEqual(resp.status, 200, 'response served despite the cache-write failure');
      for (let i = 0; i < 20; i++) await Promise.resolve();
      await new Promise(r => setTimeout(r, 10));
      assert.strictEqual(cacheEntries._rejectNext,false,'the response exercised the failing background cache write');
      assert.strictEqual(prevRej.length, 0, 'failed background put produced NO unhandled rejection');
    } finally {
      process.off('unhandledRejection', onRej);
      globalThis.self = prevSelf; globalThis.caches = prevCaches; globalThis.fetch = prevFetchSW;
    }
  }

  console.log('   p3 render: zoom-clamp + hover latest/leave + destroy + ruler fit + attached download + sw single-flight/put-catch');
})().catch(e => { console.error(e); process.exit(1); }).finally(() => {
  globalThis.document = prevDoc; globalThis.window = prevWin;
  globalThis.requestAnimationFrame = prevRAF; globalThis.cancelAnimationFrame = prevCAF;
});
