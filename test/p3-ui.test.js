'use strict';
/* P3 round · UI-mixin regressions over the REAL merged App (smoke-style shims,
   Object.create(App) contexts, restore-everything in finally — shared process):
   - A1 save/local-save/export entries refuse to encode the PREVIOUS grid while
     a generate is in flight (_pendingJob guards)
   - A2 mix mode: compare brand select never paints blank; the full tab resolves
     a REAL brand instead of the ~1200-entry union palette
   - A3 closeCompare cancels the chunked fill (+ the deferred open timer)
   - A7 crop 1:1 checkbox resets together with the constraint
   - B2 simplify chains resolve transitively (A→B→C lands everything on C)
   - A10 restoreState builds a bounded thumbnail (no full-res encode)
   - A11 undo with a dialog open refreshes result-derived overlays
   - A5 assembly progress map is timestamped + LRU-capped
   - A6 assembly chips are buttons; Enter/Space on a focused button no longer
     advances a row
   - A4 stock saves merge per-brand across tabs; the storage event refreshes
   - A8 all four stock close paths share the regen follow-through — driven
     through the BOUND handlers (完成/X/backdrop/Esc), not just closeStock's
     body: a binding regression used to leave a path dead while the method
     kept passing
   - A14 an all-skipped stock import reports failure styling
   - A9 exportShoppingImage failures surface as a toast, not a dead button
   - A10 assertion matches its declaration: the full-res source canvas is
     NEVER encoded (per-canvas encoding counters), not merely "the encoded
     one happened to be small" */
const assert = require('node:assert');

const prevDoc = globalThis.document, prevNav = globalThis.navigator, prevLS = globalThis.localStorage,
  prevWin = globalThis.window, prevAddEL = globalThis.addEventListener, prevRAF = globalThis.requestAnimationFrame;
const stubEl = () => ({
  // multi-slot listener store: one element can carry SEVERAL handlers for the
  // same event (the stock overlay binds backdrop-close AND bulk-buttons on
  // 'click') — the old single-slot store silently kept only the last one
  addEventListener(ev, fn) { (this._h = this._h || {})[ev] = (this._h[ev] || []).concat(fn); },
  classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
  querySelectorAll() { return []; }, querySelector() { return null; }, style: {}, dataset: {},
  value: '', textContent: '', checked: false, hidden: true, disabled: false, innerHTML: '', appendChild(c) { return c; },
  setAttribute(k, v) { (this._attrs = this._attrs || {})[k] = v; },
  getAttribute(k) { return this._attrs?.[k] ?? null; },
  removeAttribute(k) { if (this._attrs) delete this._attrs[k]; },
  focus() {},
});
// fire every handler bound for `ev` (path tests: the binding, not the body)
const fire = (node, ev, e) => ((node._h && node._h[ev]) || []).forEach(fn => fn(e));
// canvas-capture createElement: every created canvas is tagged with its width
// AND its own encoding counter, so tests can prove WHICH canvas produced a
// data URL and that no other canvas was ever encoded (A10)
const created = [];
globalThis.document = {
  addEventListener() {}, getElementById: () => stubEl(),
  createElement(tag) {
    if (tag === 'canvas') {
      const c = { tag, width: 0, height: 0, style: {}, enc: 0,
        getContext: () => ({ drawImage() {}, fillRect() {}, createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }), putImageData() {}, imageSmoothingEnabled: true, imageSmoothingQuality: '' }),
        toDataURL() { this.enc++; return 'data:image/png;base64,w' + this.width; } };
      created.push(c); return c;
    }
    const el = stubEl(); el.tag = tag; created.push(el); return el;
  },
  body: { appendChild(c) { return c; }, classList: { add() {}, remove() {} } },
};
if (!prevNav) globalThis.navigator = {};
globalThis.localStorage = (() => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), _m: m }; })();
globalThis.window = globalThis;
if (!prevAddEL) globalThis.addEventListener = () => {};
globalThis.requestAnimationFrame = fn => { fn(); return 1; };

module.exports = (async () => {
  require('../public/js/app.js');
  const App = globalThis.window.BeadifyApp;
  const { byId, LIST, BYID } = require('../public/js/brands.js');
  const MARD = byId('mard');
  const PAL = MARD.buildPalette(96, true);
  const boardsFor = (w, h) => Math.ceil(w / 29) * Math.ceil(h / 29);
  const ctx2d = () => ({ fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', setTransform() {}, fillRect() {}, clearRect() {}, strokeRect() {}, beginPath() {}, arc() {}, fill() {}, stroke() {}, drawImage() {}, fillText() {},
    measureText(s) { const width=String(s).length*6;return {width,actualBoundingBoxLeft:width/2,actualBoundingBoxRight:width/2,
      actualBoundingBoxAscent:6,actualBoundingBoxDescent:2}; } });

  const makeCtx = () => Object.assign(Object.create(App), {
    state: { brand: 'mard', tier: 96, nospec: true, mode: 'perfect', conv: '', srcName: 't', useStock: false, stockStep: 1, stockStrict: false, stockOnlyUnentered: false, asmSort: 'order' },
    undoStack: [], redoStack: [],
    toasts: [], toast(m) { this.toasts.push(m); },
    hideLoader() {}, saveSettings() {},
    pal: () => PAL, stockData: {},
    renderer: { setCellSize() {}, setGrid() {}, setRuler() {}, setBoard() {}, setData() {}, setHeatmap() {}, setHighlight() {}, boardCount: () => 1 },
    pushSnapshot() {}, pushPattern() {}, fitZoom() {}, invalidateCounts() {},
    updatePalette() {}, updatePills() {}, updateStockHint() {}, renderStockGrid() {},
  });
  const el = (over) => Object.assign(stubEl(), over || {});

  try {
    // ---- A1: mid-generate guards on every result-encoding entry ----
    {
      const c = makeCtx();
      c._pendingJob = {};
      c.state.result = new Int32Array(4); c.state.gridW = 2; c.state.gridH = 2;
      c.el = { saveModal: el({ hidden: true }), saveName: el(), savePreviewMeta: el(), colorPill: el({ textContent: '2 色' }), beadPill: el({ textContent: '4 豆' }) };
      App.openSaveModal.call(c);
      assert.ok(c.el.saveModal.hidden, 'save modal stays closed mid-generate');
      assert.ok(c.toasts.some(t => t.includes('请稍候')), 'save open explains the wait');
      await App.saveLocal.call(c); // must not touch LocalDB
      assert.ok(c.toasts.filter(t => t.includes('请稍候')).length >= 2, 'saveLocal refused too');
      // export entries: _exportBlocked via the shared guard
      c.el.exportPngBtn = el(); c.el.printBtn = el();
      assert.strictEqual(App._exportBlocked.call(c), true, 'export blocked mid-generate');
      App.exportPng.call(c);
      assert.ok(c.toasts.some(t => t.includes('请稍候')), 'exportPng refuses mid-generate');
      App.exportPrint.call(c);
      assert.ok(c.toasts.some(t => t.includes('请稍候')), 'exportPrint refuses mid-generate');
      // and passes when no job is pending
      const busyBefore = c.toasts.filter(t => t.includes('请稍候')).length;
      c._pendingJob = null;
      assert.strictEqual(App._exportBlocked.call(c), false, 'not blocked without a pending job');
      await App.exportPng.call(c); // proceeds past the guard (any later failure is its own toast)
      assert.strictEqual(c.toasts.filter(t => t.includes('请稍候')).length, busyBefore, 'no NEW busy toast without a pending job');
      assert.strictEqual(c.el.exportPngBtn.getAttribute('aria-busy'), null, 'failed export removes transient attributes');
      assert.strictEqual(c.el.exportPngBtn.getAttribute('aria-disabled'), null);
      assert.strictEqual(c.el.exportPngBtn.disabled, false, 'temporary preparation never owns native chart availability');
    }

    // ---- A2: mix mode compare ----
    {
      const c = makeCtx();
      c.state.brand = 'mix'; // union palette active
      c._compareBrand = 'mix'; // stale value that must NOT survive the guard
      // poison the environment the way any mixed-palette session does: byId
      // ('mix') REGISTERS the union pseudo-brand into BYID, so a BYID
      // membership guard would still let 'mix' through (suite-order flake
      // found in the full run — LIST membership is the only stable truth)
      byId('mix');
      assert.ok(BYID['mix'], 'precondition: union brand registered in BYID');
      const opts = [];
      c.el = { compareBrand: el({ appendChild(o) { opts.push(o); } }) };
      App.buildCompareBrandOptions.call(c);
      assert.ok(LIST.some(b => b.id === c._compareBrand), 'compare brand is a REAL brand id (not mix, not a BYID pseudo-brand)');
      assert.ok(opts.every(o => LIST.some(b => b.id === o.value)), 'options built from real brands only');
      // used tab: renderCompare must not force 'mix' back into the select
      let rowsSrc = null;
      c._compareRows = (src, used) => { rowsSrc = src; return [{ entry: MARD.FULL[0], cnt: 3 }] };
      c._compareTab = 'used';
      c.state.result = new Int32Array(4).fill(0); c.state.gridW = 2; c.state.gridH = 2;
      c.getColorCounts = () => [[0, 4]];
      c.el.compareWrap = el({ querySelector: () => ({ insertAdjacentHTML() {} }) }); c.el.compareTabs = el({ querySelectorAll: () => [] });
      App.renderCompare.call(c);
      assert.strictEqual(c.el.compareBrand.value, c._compareBrand, 'used tab keeps the last real brand selected');
      assert.ok(!c.el.compareBrand.value.includes('mix'), 'select never shows mix (blank)');
      // full tab: source resolves a real brand even from a mix-mode default
      c._compareTab = 'full';
      c._compareRows = (src) => { rowsSrc = src; return [] };
      App.renderCompare.call(c);
      assert.ok(rowsSrc && rowsSrc.id !== 'mix' && BYID[rowsSrc.id], 'full tab resolves a real brand source');
      c._compareBrand = 'youken';
      App.renderCompare.call(c);
      assert.strictEqual(rowsSrc.id, 'youken', 'full tab honors the selected brand');
    }

    // ---- A3: closeCompare cancels the chunked fill (deterministic) ----
    {
      const c = makeCtx();
      c._compareTab = 'full'; c._compareBrand = 'mard';
      let inserts = 0;
      c.el = {
        compareWrap: el({ querySelector: () => ({ insertAdjacentHTML() { inserts++; } }) }),
        compareOverlay: el({ hidden: false }),
        compareBrand: el(),
      };
      const big = Array.from({ length: 600 }, (_, i) => ({ entry: MARD.FULL[i % 2], cnt: 1 }));
      c._compareRows = () => big;
      // capture every timer renderCompare schedules instead of sleeping past
      // it: a fixed 40ms window can false-pass on a slow machine (the orphan
      // simply hadn't fired yet when the assert ran). Firing the captured
      // continuation by hand makes the cancellation check causal.
      const realSetTO = globalThis.setTimeout, realClearTO = globalThis.clearTimeout;
      const scheduled = new Map(); const clearedIds = []; let timerSeq = 0;
      globalThis.setTimeout = fn => { const id = ++timerSeq; scheduled.set(id, fn); return id; };
      globalThis.clearTimeout = id => { clearedIds.push(id); scheduled.delete(id); };
      try {
        App.renderCompare.call(c); // chunk 1 fills synchronously, chunk 2+ scheduled
        assert.strictEqual(scheduled.size, 1, 'the remaining chunks are scheduled as one continuation');
        const orphan = scheduled.get([...scheduled.keys()][0]);
        const before = inserts;
        assert.ok(before > 0, 'fill streams chunks');
        App.closeCompare.call(c);
        assert.strictEqual(c.el.compareOverlay.hidden, true, 'dialog closed');
        const tokAfterClose = c._cmpRenderT;
        orphan(); // the orphaned continuation fires AFTER close — must bail on the token
        assert.strictEqual(inserts, before, 'no rows inserted after close (fill cancelled)');
        assert.ok(tokAfterClose >= 1, 'close bumped the render token');
        // fast close inside the deferred-open window cancels the render entirely
        inserts = 0;
        c.el.compareOverlay.hidden = false;
        c._cmpOpenT = globalThis.setTimeout(() => App.renderCompare.call(c)); // captured
        const openT = c._cmpOpenT;
        App.closeCompare.call(c);
        assert.ok(clearedIds.includes(openT), 'deferred open timer cleared by close (exact id — deterministic, no time window)');
        for (const fn of scheduled.values()) fn(); // fire anything that survived
        assert.strictEqual(inserts, 0, 'no captured timer renders after close');
      } finally {
        globalThis.setTimeout = realSetTO; globalThis.clearTimeout = realClearTO;
      }
    }

    // ---- A7: crop checkbox reset ----
    {
      const c = makeCtx();
      c.state.src = { width: 120, height: 80 };
      c.el = { cropOverlay: el({ hidden: false }), cropSquare: el({ checked: true }), cropStage: el({ clientWidth: 400 }), cropCanvas: el({ getContext: () => ctx2d(), style: {}, width: 0, height: 0 }), cropInfo: el() };
      c._cropSquare = true; // stale from a canceled session
      App.openCrop.call(c);
      assert.strictEqual(c._cropSquare, false, 'constraint reset');
      assert.strictEqual(c.el.cropSquare.checked, false, 'checkbox synced with the constraint');
      const preview=c._cropBackdrop,createdCount=created.length;
      App._cropRender.call(c);
      assert.strictEqual(c._cropBackdrop,preview,'moving the crop cursor reuses the one bounded raster');
      assert.strictEqual(created.length,createdCount,'no additional raster during crop moving');
      App.closeCrop.call(c,false);
      assert.strictEqual(c._cropBackdrop,null,'closing the crop frees the in-dialog raster');
    }

    // ---- B2: simplify transitive closure ----
    {
      // near-identical trio: A(#ffffff)~B(#fefffe)~C(#fdfdfd), counts 2/3/400
      const pal3 = [{ hex: '#ffffff', code: 'A', name: 'a' }, { hex: '#fefffe', code: 'B', name: 'b' }, { hex: '#fdfdfd', code: 'C', name: 'c' }];
      const c = makeCtx();
      c.pal = () => pal3;
      c.state.result = new Int32Array([0, 0, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2]);
      c.getColorCounts = () => [[0, 2], [1, 3], [2, 400]];
      const sug = App.computeSimplify.call(c);
      assert.ok(sug.length >= 2, 'both low colors suggested');
      const toOf = from => { const s = sug.find(x => x.from === from); return s && s.to };
      assert.strictEqual(toOf(1), 2, 'B merges into C');
      assert.strictEqual(toOf(0), 2, 'A chains THROUGH B to C (transitive closure)');
      // apply: the grid must not keep any A or B beads
      c._simpList = sug;
      c.el = { undoBtn: el() };
      App.applySimplify.call(c);
      const present = new Set(Array.from(c.state.result));
      assert.ok(!present.has(0) && !present.has(1), 'merged-away colors leave the grid entirely (one-pass remap used to strand A-cells on B)');
    }

    // ---- A10: bounded restore thumbnail ----
    {
      const c = makeCtx();
      const gw = 400, gh = 300;
      c.el = {
        undoBtn: el(), imgPreview: el({ hidden: true }), imgName: el(), imgDims: el(), imgThumb: el({ src: '' }),
        modeGrid: el({ querySelectorAll: () => [] }),
        canvasWrap: el({ hidden: true }), emptyState: el({ style: {} }), cellSize: el({ value: '10' }),
        toggleGrid: el({ classList: { contains: () => false } }), toggleRuler: el({ classList: { contains: () => false } }),
        toggleBoard: el({ classList: { contains: () => false } }),
        exportPngBtn: el(), exportCsvBtn: el(), saveCloudBtn: el(), printBtn: el(), saveLocalBtn: el(),
        assemblyBtn: el(), boardsPdfBtn: el(), generateBtn: el(),
        colorPill: el({ textContent: '' }), beadPill: el({ textContent: '' }), gridPill: el(), boardPill: el(),
        statScore: el(), qualityHint: el(), statColors: el(), statBeads: el(), paletteList: el({ innerHTML: '' }), simplifyBox: el({ hidden: true }),
      };
      c.updateQuality = () => {}; c.renderSimplify = () => {};
      // P1-3/P1-5 fixtures: a pending job + a live palette token the restore
      // must supersede (and re-stamp for the export gate)
      c._palTok = 'mard|96|1';
      c.jobId = 11; c._pendingJob = { stale: true };
      const seqBefore = c._genSeq || 0;
      const createdBefore = created.length;
      App.restoreState.call(c, new Int32Array(gw * gh).fill(0), { gridW: gw, gridH: gh, mode: 'perfect', name: 'x', undo: [], redo: [] });
      const m = /w(\d+)$/.exec(c.el.imgThumb.src);
      assert.ok(m, 'thumbnail src set from a created canvas');
      assert.ok(+m[1] <= 320, `thumbnail bounded (w=${m[1]} <= 320; the ${gw}px source canvas itself was never encoded)`);
      // the declaration, made literal: "no full-res encode" means NO canvas
      // wider than the 320 bound ever reached toDataURL — the old assertion
      // only proved the encoded one was small, not that the full-res source
      // stayed un-encoded (per-canvas enc counters make it checkable)
      const newCanvases = created.slice(createdBefore).filter(x => x.tag === 'canvas');
      assert.ok(newCanvases.length >= 2, 'restore created the source + thumbnail canvases');
      assert.ok(newCanvases.every(cv => cv.width <= 320 || cv.enc === 0),
        `no full-resolution canvas was ever encoded (widths: ${newCanvases.map(cv => cv.width).join(',')})`);
      const encoded = newCanvases.filter(cv => cv.enc > 0);
      assert.strictEqual(encoded.length, 1, 'exactly one canvas encoded (the thumbnail)');
      assert.strictEqual(+m[1], encoded[0].width, 'the encoded canvas IS the one the thumb src came from');
      assert.ok(newCanvases.some(cv => cv.width === gw && cv.enc === 0), 'the full-res source canvas exists and was never encoded');
      assert.strictEqual(c._resultPalTok, 'mard|96|1', 'restored state stamps the palette token (exports of loaded patterns are not falsely blocked)');
      assert.strictEqual(c._pendingJob, null, 'in-flight job dropped by the restore');
      assert.strictEqual((c._genSeq || 0), seqBefore + 1, 'generate dispatch window cancelled by the restore');
    }

    // ---- A11: undo with a dialog open refreshes overlays ----
    {
      const c = makeCtx();
      c.state.result = new Int32Array(100 * 100); c.state.gridW = 100; c.state.gridH = 100;
      c.el = Object.assign(c.el || {}, {
        assemblyOverlay: el({ hidden: false }), shoppingOverlay: el({ hidden: true }), compareOverlay: el({ hidden: false }),
        asmStage: el({ clientWidth: 400, clientHeight: 300 }), asmCanvas: el({ getContext: () => ctx2d(), style: {}, width: 0, height: 0 }),
        asmShowGrid: el({ checked: false }), asmColors: el({ innerHTML: '', appendChild(x) { return x; } }),
        asmBoardLabel: el(), asmRowLabel: el(), asmProgressFill: el({ style: {} }), asmHint: el(),
        asmSortBtn: el(), asmFocusBtn: el(), assemblyPanel: el(),
        undoBtn: el(),
      });
      c.renderShopping = null;
      App.openAssembly.call(c);
      assert.strictEqual(c.asmBoards.length, boardsFor(100, 100), 'boards for the current grid');
      const tokBefore = c._cmpRenderT || 0;
      App._applySnapshot.call(c, { data: new Int32Array(60 * 60).fill(0), gridW: 60, gridH: 60, tok: null });
      assert.strictEqual(c.asmBoards.length, boardsFor(60, 60), 'open assembly rebuilt for the restored grid');
      assert.deepStrictEqual(c._asmDims, { w: 60, h: 60 }, 'geometry re-stamped');
      assert.strictEqual(c._cmpRenderT, tokBefore + 1, 'in-flight compare fill killed (token bumped)');
    }

    // ---- A5: assembly progress LRU ----
    {
      const c = makeCtx();
      c.el = Object.assign(c.el || {}, { assemblyOverlay: el({ hidden: true }) });
      c.state.result = new Int32Array(64 * 64); c.asm = { board: 0, row: 0 };
      for (let i = 1; i <= 40; i++) {
        c.state.gridW = i; c.state.gridH = i;
        c.asmBoards = App.asmBuildBoards.call(c);
        App.asmSave.call(c, App.asmLiveRows.call(c));
      }
      const all = JSON.parse(globalThis.localStorage.getItem('beadify:assembly:v1'));
      const keys = Object.keys(all);
      // asmKey is "<w>x<h>-<content fingerprint>" (app-assembly.js) — match by
      // size prefix instead of the exact old bare key
      const sizeKey = n => keys.find(k => k.startsWith(n + 'x' + n + '-'));
      assert.ok(keys.length <= 32, `progress map capped (${keys.length} <= 32; unbounded before)`);
      assert.ok(sizeKey(40), 'newest size survives');
      assert.ok(!sizeKey(1), 'oldest size evicted');
      assert.ok(typeof all[sizeKey(40)].ts === 'number', 'entries carry recency timestamps');
    }

    // ---- A6: assembly chips are buttons + Enter/Space exemption ----
    {
      const c = makeCtx();
      c.state.result = new Int32Array(2 * 1); c.state.gridW = 2; c.state.gridH = 1;
      c.asmBoards = [{ br: 0, bc: 0, rowStart: 0, colStart: 0, rows: 1, cols: 2 }];
      c.asm = { board: 0, row: 0 }; c.asmHighlightColor = null;
      const chips = [];
      c.el = { asmColors: el({ innerHTML: '', appendChild(x) { chips.push(x); return x; } }) };
      App.renderAsmColors.call(c);
      assert.ok(chips.length, 'chips rendered');
      assert.strictEqual(chips[0].tag, 'button', 'chip is a <button> (was a click-only span)');
      assert.strictEqual(chips[0]._attrs['aria-pressed'], 'false', 'aria-pressed exposed');
      assert.ok(chips[0]._attrs['aria-label'], 'chip carries an accessible name');
      assert.ok(chips[0]._h && chips[0]._h.click, 'click handler attached');

      // onKey: Enter on a focused BUTTON must not advance the row
      const k = makeCtx();
      k.el = { assemblyOverlay: el({ hidden: false }) };
      let advanced = 0, prevented = 0;
      k.asmNext = () => { advanced++ };
      App.onKey.call(k, { key: 'Enter', target: { closest: sel => sel.includes('button'), matches: () => false }, preventDefault() { prevented++ } });
      assert.strictEqual(advanced, 0, 'Enter activates the button, not asmNext');
      assert.strictEqual(prevented, 0, 'native activation not prevented');
      App.onKey.call(k, { key: ' ', target: { closest: () => null, matches: () => false }, preventDefault() { prevented++ } });
      assert.strictEqual(advanced, 1, 'Space on a non-button target still advances');
    }

    // ---- A4: per-brand stock merge + storage refresh ----
    {
      let storageHandler = null;
      const realAddEL = globalThis.addEventListener;
      globalThis.addEventListener = (ev, fn) => { if (ev === 'storage') storageHandler = fn };
      const c = makeCtx();
      c.el = Object.assign(c.el || {}, {
        stockOverlay: el({ hidden: true }), stockGrid: el(), stockFilter: el(), stockOnlyUnentered: el(),
        stockStrictBtn: el(), stockStep: el({ querySelectorAll: () => [] }), stockProfileSel: el(),
        stockBrandName: el(), stockSummary: el(), stockImportText: el(), stockImportResult: el(),
        stockImportOverlay: el(), stockImportBrand: el(), stockImportBtn: el(), stockImportClose: el(),
        stockImportCancel: el(), stockImportApply: el(), stockExportBtn: el(), stockProfileSave: el(), stockProfileDel: el(),
        toggleUseStock: el(), stockToggleRow: el(), stockHint: el(), stockOpenBtn: el(), stockClose: el(), stockDone: el(),
        stockOnlyUnenteredChk: el(),
      });
      try {
        App.bindStock.call(c); // registers the storage listener + element bindings
        assert.ok(storageHandler, 'storage listener registered');
        // tab B (another tab) saved a youken entry; this tab holds a stale snapshot
        globalThis.localStorage.setItem('beadify:stock:v1', JSON.stringify({ youken: { C01: 7 }, mard: { OLD: 1 } }));
        App.loadStockData.call(c);
        // this tab edits ONLY mard
        c.stockData.mard = { A1: 5 };
        c._stockDirtyBrands = new Set(['mard']);
        App.saveStockData.call(c);
        const stored = JSON.parse(globalThis.localStorage.getItem('beadify:stock:v1'));
        assert.strictEqual(stored.youken.C01, 7, 'the other tab\'s brand survived (no whole-object clobber)');
        assert.strictEqual(stored.mard.A1, 5, 'this tab\'s edit landed');
        assert.strictEqual(stored.mard.OLD, undefined, 'the edited brand is replaced wholesale (per-brand semantics)');
        // a full replace (loadStockProfile) still writes everything: empty dirty set
        c.stockData = { mard: { A1: 1 }, coco: { B2: 2 } };
        c._stockDirtyBrands = new Set();
        App.saveStockData.call(c);
        const stored2 = JSON.parse(globalThis.localStorage.getItem('beadify:stock:v1'));
        assert.deepStrictEqual(stored2, { mard: { A1: 1 }, coco: { B2: 2 } }, 'profile load = intentional full overwrite');
        // the storage event refreshes a closed overlay's snapshot
        globalThis.localStorage.setItem('beadify:stock:v1', JSON.stringify({ mard: { A1: 9 } }));
        storageHandler({ key: 'beadify:stock:v1' });
        assert.strictEqual(c.stockData.mard.A1, 9, 'storage event refreshed the in-memory snapshot');
        storageHandler({ key: 'something-else' });
        assert.strictEqual(c.stockData.mard.A1, 9, 'foreign keys ignored');
      } finally {
        globalThis.addEventListener = realAddEL;
      }
    }

    // ---- A8: closeStock follow-through ----
    {
      const mk = (useStock, pending) => {
        const c = makeCtx();
        c.state.src = useStock ? {} : {}; c.state.useStock = useStock;
        c._pendingJob = pending ? {} : null;
        c.el = { stockOverlay: el({ hidden: false }), stockGrid: el(), stockFilter: el(), stockOnlyUnentered: el(), stockStrictBtn: el(), stockStep: el({ querySelectorAll: () => [] }), stockProfileSel: el() };
        c.generates = 0; c.generate = function() { this.generates++ };
        return c;
      };
      let c = mk(true, false);
      App.closeStock.call(c);
      assert.strictEqual(c.el.stockOverlay.hidden, true, 'overlay closed');
      assert.strictEqual(c.generates, 1, 'stock-consuming pattern regenerated on close');
      c = mk(false, false);
      App.closeStock.call(c);
      assert.strictEqual(c.generates, 0, 'no regen when stock matching is off');
      c = mk(true, true);
      App.closeStock.call(c);
      assert.strictEqual(c.generates, 0, 'no double dispatch while a generate is pending');
    }

    // ---- A8b: the four close PATHS (完成 / X / backdrop / Esc) drive the
    // shared follow-through through their BOUND handlers — A8 above proves
    // closeStock's body; this proves each binding actually reaches it (the
    // backdrop listener shares 'click' with the bulk-buttons handler, so the
    // listener store must be multi-slot to fire both faithfully) ----
    {
      const mkBound = () => {
        const c = makeCtx();
        c.state.src = {}; c.state.useStock = true;
        c.el = {
          stockOverlay: el({ id: "stockOverlay", hidden: false, closest: () => null }), stockClose: el(), stockDone: el(),
          stockGrid: el(), stockFilter: el(), stockOnlyUnentered: el(), stockStrictBtn: el(),
          stockStep: el({ querySelectorAll: () => [] }), stockProfileSel: el(), stockBrandName: el(),
          stockSummary: el(), stockImportOverlay: el({ closest: () => null }), stockImportBrand: el(),
          stockImportText: el(), stockImportResult: el(), stockImportBtn: el(), stockImportClose: el(),
          stockImportCancel: el(), stockImportApply: el(), stockExportBtn: el(), stockProfileSave: el(),
          stockProfileDel: el(), toggleUseStock: el(), stockToggleRow: el(), stockHint: el(),
          stockOpenBtn: el(), stockOnlyUnenteredChk: el(),
          // Escape cascade surfaces (onKey walks them before the stock overlay)
          convOverlay: el(), shell: { classList: { contains: () => false } },
          scanOverlay: el(), saveModal: el(), galleryOverlay: el(), compareOverlay: el(),
          shoppingOverlay: el(), replaceOverlay: el(), cropOverlay: el(), assemblyOverlay: el(),
        };
        c.generates = 0; c.generate = function () { this.generates++; };
        App.bindStock.call(c);
        return c;
      };
      const paths = [
        ['完成 button', c => fire(c.el.stockDone, 'click')],
        ['X button', c => fire(c.el.stockClose, 'click')],
        ['backdrop click', c => { c.el.stockOverlay.hidden = false; fire(c.el.stockOverlay, 'click', { target: c.el.stockOverlay }); }],
        ['Escape key', c => { c.el.stockOverlay.hidden = false; App.onKey.call(c, { key: 'Escape', target: { matches: () => false, closest: () => null }, preventDefault() {} }); }],
      ];
      for (const [name, drive] of paths) {
        const c = mkBound();
        drive(c);
        assert.strictEqual(c.el.stockOverlay.hidden, true, `${name}: overlay closed through the binding`);
        assert.strictEqual(c.generates, 1, `${name}: shared regen follow-through ran`);
      }
      // the backdrop's sibling click handler (bulk buttons) survives the
      // multi-slot store: a bulk button click must NOT close via the backdrop
      // branch (target is not the overlay) and must not be swallowed
      const c = mkBound();
      c.stockBulkSet = function () { this.bulkCalled = true; };
      fire(c.el.stockOverlay, 'click', { target: { closest: sel => (/stock-bulk/.test(sel) ? { dataset: { v: 'all' } } : null) } });
      assert.ok(c.bulkCalled, 'bulk-button handler still bound alongside the backdrop closer');
      assert.strictEqual(c.el.stockOverlay.hidden, false, 'bulk click does not close the overlay');
    }

    // ---- A14: all-skipped import is not a success ----
    {
      const c = makeCtx();
      c.el = { stockImportText: el({ value: 'XXX 12\nZZZ 9' }), stockImportResult: el() };
      const toggles = [];
      c.el.stockImportResult.classList = { toggle(k, v) { toggles.push([k, v]); } };
      c.renderStockGrid = () => {}; c.updateStockHint = () => {};
      c.saveStockData = () => { assert.fail('an all-skipped import must not write'); };
      App.applyStockImport.call(c);
      const okT = toggles.find(t => t[0] === 'ok');
      assert.strictEqual(okT[1], false, 'all-skipped import styled as failure');
      assert.ok(c.el.stockImportResult.textContent.includes('跳过'), 'message explains the skips');
      // a partially-good import stays a success
      const c2 = makeCtx();
      c2.el = { stockImportText: el({ value: MARD.FULL[0].code + ' 12\nZZZ 9' }), stockImportResult: el() };
      const t2 = [];
      c2.el.stockImportResult.classList = { toggle(k, v) { t2.push([k, v]); } };
      c2.renderStockGrid = () => {}; c2.updateStockHint = () => {};
      App.applyStockImport.call(c2);
      assert.strictEqual(t2.find(t => t[0] === 'ok')[1], true, 'partially applied import still ok');
    }

    // ---- A9: exportShoppingImage failures toast instead of rejecting ----
    {
      let rejections = 0;
      const onRej = () => { rejections++ };
      process.on('unhandledRejection', onRej);
      const c = makeCtx();
      c._shopBrand = 'mard';
      c.state.result = new Int32Array(4); // the entry guard requires a result on the canvas
      c.getColorCounts = () => [[99999, 5]]; // stale index -> shoppingRows throws
      c.el = { shoppingExportImg: el() };
      try {
        await App.exportShoppingImage.call(c);
        for (let i = 0; i < 6; i++) await Promise.resolve();
        // locked to the single copy emitted by app-shopping.js
        // exportShoppingImage's catch — the old 导出失败||图片导出失败 two-way
        // match would silently survive a wording drift in either branch
        const SHOP_IMG_FAIL_TOAST = '图片导出失败';
        assert.ok(c.toasts.some(t => t.startsWith(SHOP_IMG_FAIL_TOAST)), 'failure surfaced as a toast (exact wording from app-shopping.js)');
        assert.strictEqual(c.el.shoppingExportImg.disabled, false, 'button re-enabled');
        assert.strictEqual(rejections, 0, 'no unhandled rejection escaped');
      } finally {
        process.off('unhandledRejection', onRej);
      }
    }

    // ---- P2-7: corrupted localStorage must not poison state ----
    // a hand-edited/broken store (beadSize:"abc"/1e9, mode:"garbage") used to
    // flow into computeDims -> NaN grids -> new ImageData threw inside
    // generate() with no loader and no toast
    {
      const KEY = 'beadify:settings:v3';
      try {
        globalThis.localStorage.setItem(KEY, JSON.stringify({ mode: 'garbage', beadSize: 'abc', metric: 'nope' }));
        const c = makeCtx();
        c.state.beadSize = 48; c.state.metric = 'de2000';
        c.el = { beadSize: el({ min: '12', max: '128', value: '' }) };
        App.loadSettings.call(c);
        assert.strictEqual(c.state.mode, 'perfect', 'mode whitelist holds on garbage');
        assert.strictEqual(c.state.metric, 'de2000', 'metric whitelist holds');
        assert.ok(Number.isFinite(c.state.beadSize) && c.state.beadSize >= 12 && c.state.beadSize <= 128,
          `beadSize stays a finite in-range slider value (got ${c.state.beadSize})`);
        // a finite but out-of-range value clamps to the slider bounds
        globalThis.localStorage.setItem(KEY, JSON.stringify({ beadSize: 1e9 }));
        App.loadSettings.call(c);
        assert.strictEqual(c.state.beadSize, 128, 'beadSize clamps to the slider max');
      } finally {
        globalThis.localStorage.removeItem(KEY);
      }
    }

    console.log('   p3 ui: mid-generate guards + mix compare + close-cancel (deterministic) + simplify closure + stock merge/close (all 4 bound paths) + a11y chips + literal thumbnail bound + corrupted-settings');
  } finally {
    globalThis.document = prevDoc; globalThis.localStorage = prevLS; globalThis.window = prevWin;
    globalThis.requestAnimationFrame = prevRAF;
    if (prevNav === undefined) { try { delete globalThis.navigator; } catch (e) { /* getter-only */ } }
    if (prevAddEL === undefined) { try { delete globalThis.addEventListener; } catch (e) { /* n/a */ } }
  }
})().catch(e => { console.error(e); process.exit(1); });
