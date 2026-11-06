'use strict';
/* Gallery tab race: switching tabs quickly starts overlapping async loads —
   a slow cloud reply used to clobber the active LOCAL tab's list (and the
   pagination cursor) after the switch. Every load now carries the tab
   generation it started under; superseded replies are dropped. Same shim
   style as galhint.test.js (require(esm) pulls cloud/localdb/brands/…).
   Global hygiene: restore every replaced global in the finally — run.js runs
   each suite in its own child process, so this is repo-wide convention (and
   keeps a leaked parking stub from hanging this process's own async tails),
   not a cross-suite concern. */
const assert = require('node:assert');

// ---- environment shims (saved for restore) ----
const prevFetch = globalThis.fetch, prevLS = globalThis.localStorage;
const prevDoc = globalThis.document, prevLoc = globalThis.location, prevIDB = globalThis.indexedDB;
const prevHist = globalThis.history;
const saved = {};
globalThis.localStorage = {
  getItem: k => (k in saved ? saved[k] : null),
  setItem: (k, v) => { saved[k] = String(v); },
  removeItem: k => { delete saved[k]; },
};
const el = () => ({
  innerHTML: '', className: '', tabIndex: 0, hidden: false, disabled: false, textContent: '',
  children: [], _h: {},
  classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
  setAttribute() {}, addEventListener(ev, fn) { this._h[ev] = fn; }, appendChild(c) { this.children.push(c); return c; },
  querySelector() { return el(); },
});
globalThis.document = { createElement: () => el() };
globalThis.location = { origin: 'http://t', pathname: '/' };
globalThis.indexedDB = undefined; // force LocalDB onto its localStorage fallback
// controllable cloud replies: every fetch parks here until the test releases it
const parked = [];
globalThis.fetch = () => new Promise(res => parked.push(res));

const { cloudMixin } = require('../public/js/app-cloud.js');
const { LocalDB } = require('../public/js/localdb.js');

function makeApp() {
  return Object.assign(Object.create(cloudMixin), {
    el: {
      galleryOverlay: el(), galTabCloud: el(), galTabLocal: el(),
      galleryGrid: el(), galleryMore: el(),
    },
    toasts: [],
    toast(msg) { this.toasts.push(msg); },
    esc: s => String(s),
    // error copy goes through the real cloudErrMsg; keep it trivial here
    cloudErrMsg(e, fallback) { return fallback; },
  });
}

const flush = () => new Promise(r => setTimeout(r, 10));
const cloudReply = body => ({ ok: true, headers: { get: () => 'application/json' }, json: async () => body });

module.exports = (async () => {
  // the header's CRITICAL discipline: clearAll() INSIDE the try — it used to
  // sit before it, so a throw here leaked every parked fetch stub and skipped
  // the finally's global restoration entirely (exactly the failure mode this
  // suite exists to describe for the app)
  try {
  // earlier suites share localdb's module-level fallback cache — start clean
  // so the local tab deterministically renders its empty state here
  await LocalDB.clearAll();
    // ---- stale cloud reply must not overwrite the local tab ----
    const app = makeApp();
    app._setGalTab('cloud'); // generation 1: fetch parked, unanswered
    app._setGalTab('local'); // generation 2: local (empty library) renders now
    await flush();           // local list resolves from the localStorage fallback
    assert.ok(app.el.galleryGrid.innerHTML.includes('本地还没有'), 'local tab rendered its empty state');
    const localDom = app.el.galleryGrid.innerHTML;

    // the slow cloud reply finally lands — for a SUPERSEDED generation
    parked.shift()(cloudReply({
      patterns: [{ id: 'p1', name: '云端图纸', thumb: null, grid_w: 4, grid_h: 4, created_at: '2026-01-01T00:00:00Z' }],
      next: 'cursor-stale',
    }));
    await flush();
    assert.strictEqual(app.el.galleryGrid.innerHTML, localDom, 'stale cloud reply did NOT clobber the local tab');
    assert.strictEqual(app._galCursor, null, 'stale reply did not arm a pagination cursor');
    assert.strictEqual(app.el.galleryMore.hidden, true, 'more button stays hidden (local tab, no pagination)');

    // ---- current-generation reply still renders normally ----
    const app2 = makeApp();
    app2._setGalTab('cloud'); // generation 1, still current
    parked.shift()(cloudReply({
      patterns: [{ id: 'p2', name: '正常图纸', thumb: null, grid_w: 2, grid_h: 2, created_at: '2026-01-02T00:00:00Z' }],
      next: 'cursor-live',
    }));
    await flush();
    assert.strictEqual(app2.el.galleryGrid.children.length, 1, 'current-generation cloud reply rendered its card');
    assert.strictEqual(app2._galCursor, 'cursor-live', 'cursor armed for the live generation');

    // ---- pagination reply after a tab switch is dropped too ----
    app2._loadGalleryMore();  // in-flight page-2 fetch (cursor-live)
    app2._setGalTab('local'); // switch away while it is unanswered
    parked.shift()(cloudReply({ patterns: [{ id: 'p3', name: '迟到页', thumb: null, grid_w: 2, grid_h: 2, created_at: '2026-01-03T00:00:00Z' }], next: null }));
    await flush();
    assert.ok(app2.el.galleryGrid.innerHTML.includes('本地还没有'), 'late pagination reply dropped after the switch');
    assert.strictEqual(app2._galCursor, 'cursor-live', 'late reply left the cursor untouched');

    // ---- gallery card link: the id is URL-encoded like Cloud.load ----
    // a raw '?p='+id paste would silently truncate the query string the
    // moment an id carries & / # / space
    {
      const histUrls = [];
      globalThis.history = { replaceState(s, t, url) { histUrls.push(url); } };
      const app3 = makeApp();
      let loaded = null;
      app3.loadShared = id => { loaded = id; };
      app3._setGalTab('cloud');
      parked.shift()(cloudReply({
        patterns: [{ id: 'a&b=c d', name: '编码图纸', thumb: null, grid_w: 2, grid_h: 2, created_at: '2026-01-04T00:00:00Z' }],
        next: null,
      }));
      await flush();
      const card = app3.el.galleryGrid.children[0];
      assert.ok(card && card._h && card._h.click, 'cloud card rendered with a click handler');
      card._h.click();
      assert.strictEqual(loaded, 'a&b=c d', 'card loads the raw id');
      assert.strictEqual(histUrls[0], '?p=' + encodeURIComponent('a&b=c d'), 'history URL encodes the id');
    }

    // ---- deleted-id tombstones (P2-D): a pagination reply fetched before a
    // DELETE committed still carries the dead id — re-appending it minted a
    // ghost card whose load click 404s. _renderGalleryPage must filter ----
    {
      const app4 = makeApp();
      app4._galDeleted = new Set(['dead-1']); // normally armed by _setGalTab
      app4._galCursor = 'c1'; // pagination mode: cards APPEND (fresh page is c0)
      app4._renderGalleryPage({
        patterns: [
          { id: 'live-2', thumb: null, grid_w: 2, grid_h: 2, created_at: '2026-01-07T00:00:00Z' },
          { id: 'dead-1', thumb: null, grid_w: 2, grid_h: 2, created_at: '2026-01-06T00:00:00Z' },
        ],
        next: null,
      });
      assert.strictEqual(app4.el.galleryGrid.children.length, 1, 'tombstoned id filtered out of the late page');
      // and the same page WITHOUT a tombstone renders both (the filter is the only difference)
      const app5 = makeApp();
      app5._galDeleted = new Set();
      app5._galCursor = 'c1';
      app5._renderGalleryPage({
        patterns: [
          { id: 'live-2', thumb: null, grid_w: 2, grid_h: 2, created_at: '2026-01-07T00:00:00Z' },
          { id: 'dead-1', thumb: null, grid_w: 2, grid_h: 2, created_at: '2026-01-06T00:00:00Z' },
        ],
        next: null,
      });
      assert.strictEqual(app5.el.galleryGrid.children.length, 2, 'no tombstone -> both cards render');
    }

    // ---- loadShared sequence token (P2-D): URL auto-load and a user click
    // interleave — a SLOW earlier reply must not overwrite the state a later
    // load already installed ----
    {
      const stub = Object.assign(Object.create(cloudMixin), {
        showLoader() {}, hideLoader() { this._hid = true; },
        toasts: [], toast(m) { this.toasts.push(m); },
        _setBrand() {}, applyPalette() {}, buildBrands() {}, buildTiers() {}, buildMaxColors() {},
        updateSpecToggle() {}, updateConvOptions() {}, state: {},
        restoreState(indices, o) { this._restored = o.name; },
        cloudErrMsg(e, f) { return f; },
      });
      const first = stub.loadShared('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
      const second = stub.loadShared('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb'); // supersedes mid-flight
      parked.pop()(cloudReply({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb', name: '第二个', gridW: 2, gridH: 2, data: 'AAAAAA==', brand: 'mard', tier: 96, nospec: true, maxColors: 0, created_at: '2026-01-08T00:00:00Z' }));
      await flush();
      assert.strictEqual(stub._restored, '第二个', 'the CURRENT load applies its pattern');
      parked.pop()(cloudReply({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: '第一个', gridW: 2, gridH: 2, data: 'AAAAAA==', brand: 'mard', tier: 96, nospec: true, maxColors: 0, created_at: '2026-01-09T00:00:00Z' }));
      await flush();
      assert.strictEqual(stub._restored, '第二个', 'the SUPERSEDED reply is dropped wholesale');
      assert.ok(stub._hid, 'loader hidden by the winning load');
      await Promise.allSettled([first, second]);
    }

    // =========================================================================
    // P3 round: load/delete FAILURE paths (audit: 加载失败路径零覆盖) and the
    // failure-half regressions of the cloud fixes (tombstone rollback,
    // pagination preservation, decode-before-apply, metadata-only gallery)
    // =========================================================================
    const prevConfirm = globalThis.confirm; // delete paths ask before deleting
    globalThis.confirm = () => true;
    try {
      // ---- first cloud page FAILS: the error empty state renders, more stays hidden
      const fapp = makeApp();
      fapp._setGalTab('cloud'); // fetch parked, unanswered
      parked.shift()({ ok: true, headers: { get: () => 'application/json' }, json: () => Promise.reject(new Error('net down')) });
      await flush();
      assert.ok(fapp.el.galleryGrid.innerHTML.includes('加载失败'), 'first-page failure renders the error empty state');
      assert.strictEqual(fapp.el.galleryMore.hidden, true, 'more button hidden after a dead first page');

      // ---- pagination (page N) FAILS: the cards already on screen SURVIVE
      // (audit item: 分页失败清空已加载卡片) — the error is a toast, the
      // button comes back for a retry
      const papp = makeApp();
      papp._setGalTab('cloud');
      parked.shift()(cloudReply({
        patterns: [{ id: 'k1', name: '已加载卡', thumb: null, grid_w: 2, grid_h: 2, created_at: '2026-01-05T00:00:00Z' }],
        next: 'c9',
      }));
      await flush();
      assert.strictEqual(papp.el.galleryGrid.children.length, 1, 'first page rendered one card');
      const keptDom = papp.el.galleryGrid.innerHTML;
      papp._loadGalleryMore();
      parked.shift()({ ok: true, headers: { get: () => 'application/json' }, json: () => Promise.reject(new Error('net down')) });
      await flush();
      assert.strictEqual(papp.el.galleryGrid.innerHTML, keptDom, 'failed pagination does NOT wipe the loaded cards');
      assert.strictEqual(papp.el.galleryGrid.children.length, 1, 'the loaded card is still on screen');
      assert.ok(papp.toasts.some(t => String(t).includes('加载更多失败')), 'the failure surfaces as a toast');
      assert.strictEqual(papp.el.galleryMore.textContent, '加载更多', 'the button label is restored');
      assert.strictEqual(papp.el.galleryMore.disabled, false, 'the button re-enables for a retry');
      assert.strictEqual(papp._galCursor, 'c9', 'the cursor stays at the last good page');

      // ---- local tab read FAILS: 本地存档读取失败, never a silent empty
      // gallery. (In the localStorage fallback fbState() absorbs storage
      // throws, so the reachable rejection is the IDB path: every open
      // errors — exactly the broken-IndexedDB the availability probe guards)
      const lapp = makeApp();
      const prevIDB2 = globalThis.indexedDB;
      LocalDB._reset(); // drop the cached handle so the next listPatterns re-opens
      globalThis.indexedDB = {
        open() {
          const rq = { onerror: null };
          Promise.resolve().then(() => { rq.error = new Error('idb dead'); if (rq.onerror) rq.onerror({ target: rq }); });
          return rq;
        },
      };
      try {
        lapp._setGalTab('local');
        await flush();
        assert.ok(lapp.el.galleryGrid.innerHTML.includes('本地存档读取失败'), 'local read failure renders its error state');
      } finally {
        globalThis.indexedDB = prevIDB2;
      }

      // ---- delete FAILURE rolls the tombstone back (audit: 删除失败不回滚
      // 墓碑 — the NOT-deleted pattern vanished from every later page) ----
      const dapp = makeApp();
      dapp._galDeleted = new Set(['live-x']);
      const delBtn = el(); delBtn.disabled = false;
      let cardRemoved = false;
      const deadCard = el();
      deadCard.querySelector = () => delBtn;
      deadCard.remove = () => { cardRemoved = true };
      // fire the delete WITHOUT awaiting it first — its fetch parks, and the
      // parked resolver only exists once the call has run its sync prefix
      const delP = dapp.deleteFromGallery('live-x', deadCard);
      await flush(); // let the DELETE's fetch park
      parked.shift()({ ok: true, headers: { get: () => 'application/json' }, json: () => Promise.reject(new Error('server boom')) });
      await delP;
      await flush();
      assert.strictEqual(delBtn.disabled, false, 'the ✕ re-enables for a retry');
      assert.ok(!dapp._galDeleted.has('live-x'), 'the tombstone is rolled back — a failed DELETE must not vanish the pattern');
      assert.ok(dapp.toasts.some(t => String(t).includes('删除失败')), 'failure surfaces the 删除失败 toast');
      assert.strictEqual(cardRemoved, false, 'the card itself was never removed');

      // ---- restoreFromRecord: decode BEFORE any state mutation (audit:
      // 半失败状态漂移) — a corrupt record throws with the app untouched ----
      const mkRestoreApp = () => Object.assign(Object.create(cloudMixin), {
        state: { brand: 'mard', tier: 96, nospec: true, maxColors: 0 },
        toasts: [], toast(m) { this.toasts.push(m); },
        _aligned: 0,
        _alignPalette() { this._aligned++ },
        _paletteToken() { return 'tok-1' },
        restoreState(indices, opt) { this._restoredName = opt.name },
        el: { esRestore: { hidden: false } },
      });
      const rapp = mkRestoreApp();
      let cerr = null;
      try { await rapp.restoreFromRecord({ data: '!!!not-base64!!!', gridW: 2, gridH: 2 }) } catch (e) { cerr = e }
      assert.ok(cerr, 'a corrupt record rejects');
      assert.strictEqual(rapp._aligned, 0, 'palette never aligned — nothing half-applied');
      assert.strictEqual(rapp._restoredName, undefined, 'restoreState never ran');
      // a VALID record applies end-to-end
      await rapp.restoreFromRecord({ data: 'AAAAAA==', gridW: 2, gridH: 2, mode: 'perfect', name: '完好', undo: [{ d: 'AAAAAA==', w: 2, h: 2 }], redo: [] });
      assert.strictEqual(rapp._aligned, 1, 'the valid record aligns the palette exactly once');
      assert.strictEqual(rapp._restoredName, '完好', 'restoreState installs the decoded document');

      // ---- local gallery rows are METADATA-only; payloads lazy-load through
      // getPattern on restore (audit: 本地画廊全量物化完整载荷) ----
      await LocalDB.clearAll();
      const snap = (name, ts) => ({
        v: 3, gridW: 2, gridH: 2, mode: 'perfect', tier: 96, brand: 'mard',
        nospec: true, maxColors: 0, name, data: 'AAAAAA==', undo: [], redo: [], ts,
      });
      await LocalDB.addPattern(snap('较早', 100));
      await LocalDB.addPattern(snap('最新', 200));
      const libRows = await LocalDB.listPatterns();
      assert.strictEqual(libRows.length, 2, 'both library records listed');
      assert.ok(libRows.every(r => !('data' in r)), 'list rows carry no payload — the gallery never materializes the grids');
      // the local tab renders its cards straight from those metadata rows
      const gapp = makeApp();
      gapp._setGalTab('local');
      await flush();
      assert.strictEqual(gapp.el.galleryGrid.children.length, 2, 'both local cards render from metadata rows');
      // a card click restores by ID — the payload loads lazily at that point
      let restoredId = null;
      gapp.restoreLocal = async id => { restoredId = id };
      gapp.el.galleryGrid.children[0]._h.click();
      assert.strictEqual(restoredId, libRows[0].id, 'card click restores the clicked record id');
      // the boot path (no id) resolves the NEWEST id from the summary list,
      // then pulls the FULL record via getPattern
      const rapp2 = mkRestoreApp();
      await rapp2.restoreLocal();
      assert.strictEqual(rapp2._restoredName, '最新', 'boot restore loads the newest record (metadata list + lazy getPattern)');
      assert.strictEqual(rapp2.el.esRestore.hidden, true, 'the boot banner dismisses on restore');
    } finally {
      if (prevConfirm === undefined) delete globalThis.confirm; else globalThis.confirm = prevConfirm;
    }

    console.log('   gallery tab generation guard + card link URL-encoding + delete tombstones(+rollback) + loadShared seq + load/delete failure paths + decode-before-apply + metadata-only local gallery');
  } finally {
    // restore every replaced global (see header note)
    globalThis.fetch = prevFetch; globalThis.localStorage = prevLS;
    globalThis.document = prevDoc; globalThis.location = prevLoc; globalThis.indexedDB = prevIDB;
    globalThis.history = prevHist;
  }
})();
