'use strict';
/* P2-13 · devicePixelRatio refresh across SAME-CSS-SIZE monitors.
   The renderer used to refresh _dpr only from the ResizeObserver: two
   monitors with identical CSS size but different scale factors (1080p@100%
   vs 4K@200%, both maximized to 1920 CSS px) never trigger the RO, so _dpr
   stayed stale and rendering stayed blurry forever. attachScroll now also
   subscribes a value-specific '(resolution: <dpr>dpx)' matchMedia query and
   re-syncs (re-subscribe at the new value + _resizeView) on every change.
   These tests drive a fake matchMedia whose change listeners we fire by
   hand — the RO stays silent, exactly the field scenario — and confirm the
   feature-absent environment (no window.matchMedia, i.e. the plain stubs
   every other suite runs on) still constructs/attaches/renders/destroys. */
const assert = require('node:assert');

const prevDoc = globalThis.document, prevWin = globalThis.window,
  prevRAF = globalThis.requestAnimationFrame, prevCAF = globalThis.cancelAnimationFrame,
  prevRO = globalThis.ResizeObserver;
// no-op observer: these tests fire the matchMedia path, never the RO path
globalThis.ResizeObserver = class { observe() {} disconnect() {} };

class Mock2D {
  constructor() { this.ops = 0 }
  setTransform() {} fillRect() { this.ops++ } drawImage() {} beginPath() {} arc() {} fill() {} stroke() {}
  fillText() {} moveTo() {} lineTo() {} measureText() { return { width: 10 } }
}
class MockCanvas {
  constructor() { this.width = 300; this.height = 150; this.style = {}; this._ctx = new Mock2D() }
  getContext() { return this._ctx }
  addEventListener() {} getBoundingClientRect() { return { left: 0, top: 0 } }
  toBlob(cb) { cb(null) } toDataURL() { return 'data:' }
}
const rafQ = []; // {id, fn} — cancelAnimationFrame must actually remove entries
let rafSeq = 0;
globalThis.document = { createElement: () => new MockCanvas() };
globalThis.requestAnimationFrame = fn => { const id = ++rafSeq; rafQ.push({ id, fn }); return id };
globalThis.cancelAnimationFrame = id => { const i = rafQ.findIndex(e => e.id === id); if (i >= 0) rafQ.splice(i, 1) };

module.exports = (async () => {
  const { BeadRenderer } = require('../public/js/renderer.js');
  const { setPalette } = require('../public/js/colorscience.js');
  const { byId } = require('../public/js/brands.js');

  const flush = () => { while (rafQ.length) rafQ.shift().fn(); };
  setPalette(byId('mard').buildPalette(96, true));

  // fake matchMedia recording every issued query; `modern` selects the
  // addEventListener API or the legacy addListener one (Safari < 14)
  const makeMM = modern => {
    const mqls = [];
    const mm = q => {
      const mql = { media: q, matches: false, _ls: [] };
      const add = cb => mql._ls.push(cb);
      const del = cb => { const i = mql._ls.indexOf(cb); if (i >= 0) mql._ls.splice(i, 1) };
      if (modern) {
        mql.addEventListener = (t, cb) => { if (t === 'change') add(cb) };
        mql.removeEventListener = (t, cb) => { if (t === 'change') del(cb) };
      } else { mql.addListener = add; mql.removeListener = del }
      mql.fire = () => { for (const cb of [...mql._ls]) cb({ matches: true, media: q }) };
      mql.count = () => mql._ls.length;
      mqls.push(mql);
      return mql;
    };
    mm.mqls = mqls;
    return mm;
  };

  // both listener APIs must behave identically
  for (const [modern, label] of [[true, 'addEventListener'], [false, 'addListener (legacy Safari)']]) {
    const mm = makeMM(modern);
    globalThis.window = { devicePixelRatio: 1, matchMedia: mm };
    const r = new BeadRenderer(new MockCanvas(), {});
    r.attachScroll({ clientWidth: 800, clientHeight: 600 });
    r.setData(new Int32Array(20 * 20).fill(0), 20, 20); // 20*14 = 280px backing
    flush();
    assert.strictEqual(mm.mqls.length, 1, `${label}: subscribed exactly once`);
    assert.strictEqual(mm.mqls[0].media, '(resolution: 1dpx)', `${label}: query pins the current dpr`);
    assert.strictEqual(r._back.width, 280, `${label}: backing rasterized at dpr 1`);
    assert.strictEqual(r.canvas.width, 800, `${label}: viewport bitmap at dpr 1`);

    // drag the window to the 200% monitor: SAME CSS size, so the RO stays
    // silent — only the resolution query fires
    globalThis.window.devicePixelRatio = 2;
    mm.mqls[0].fire();
    assert.strictEqual(r._dpr, 2, `${label}: _dpr re-evaluated after the monitor switch`);
    assert.strictEqual(mm.mqls.length, 2, `${label}: re-subscribed (query string is value-specific)`);
    assert.strictEqual(mm.mqls[1].media, '(resolution: 2dpx)', `${label}: new query pins the NEW dpr`);
    assert.strictEqual(mm.mqls[0].count(), 0, `${label}: old query's listener detached`);
    assert.ok(r._backDirty, `${label}: backing marked dirty for re-rasterization`);
    flush();
    assert.strictEqual(r._back.width, 560, `${label}: backing rebuilt at dpr 2`);
    assert.strictEqual(r.canvas.width, 1600, `${label}: viewport repainted at dpr 2`);

    r.destroy();
    assert.strictEqual(mm.mqls[1].count(), 0, `${label}: destroy() detaches the live query`);
  }

  // feature-absent environment (test stubs / jsdom-like shims): no matchMedia
  // at all — construct, attach, render and destroy must all keep working
  {
    globalThis.window = { devicePixelRatio: 1 };
    const r = new BeadRenderer(new MockCanvas(), {});
    r.attachScroll({ clientWidth: 800, clientHeight: 600 });
    r.setData(new Int32Array(4 * 4).fill(0), 4, 4);
    flush();
    assert.strictEqual(r._dpr, 1, 'no matchMedia: renderer still tracks devicePixelRatio');
    assert.strictEqual(r.canvas.width, 800, 'no matchMedia: rendering unaffected');
    r.destroy();
  }

  console.log('   renderer dpr: resolution matchMedia re-sync on same-CSS-size monitor switch (both listener APIs) + feature-absent skip');
})().catch(e => { console.error(e); process.exit(1); }).finally(() => {
  globalThis.document = prevDoc; globalThis.window = prevWin;
  globalThis.requestAnimationFrame = prevRAF; globalThis.cancelAnimationFrame = prevCAF;
  if (prevRO === undefined) delete globalThis.ResizeObserver; else globalThis.ResizeObserver = prevRO;
});
