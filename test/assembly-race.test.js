'use strict';
/* assembly/shopping stale-result race (P2): both overlays render FROM
   state.result, but the generate loader only covers the canvas area — the
   sidebar buttons stay clickable mid-generate. Opening during a regen used
   to build boards for the OLD grid and then stride the NEW result with the
   old gridW (sheared pattern + progress saved under the new size's key),
   and an overlay opened BEFORE the regen kept showing the previous
   pattern's boards / buy list after the new result landed.
   Guards: open is blocked while a job is pending; applyResult refreshes
   open overlays (assembly AND shopping AND the replace/compare branches:
   an open replace dialog is closed + its stale from-index dropped, a
   used-tab compare re-renders, a full-tab compare only bumps its render
   token); renderAssembly rebuilds defensively when the board geometry no
   longer matches the result.
   rAF mock: a multi-slot QUEUE (the single-slot `rafCb=` store silently
   dropped every registration but the last, so any double-rAF dispatch
   semantics — generate()'s loader-paint arm among them — was untestable
   here). Same-process hygiene: every replaced global restored in finally. */
const assert = require('node:assert');

const prevDoc = globalThis.document, prevNav = globalThis.navigator, prevLS = globalThis.localStorage,
  prevWin = globalThis.window, prevAddEL = globalThis.addEventListener, prevRAF = globalThis.requestAnimationFrame;
const stubEl = () => ({
  addEventListener() {}, classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
  querySelectorAll() { return []; }, querySelector() { return null; }, style: {}, dataset: {},
  value: '', textContent: '', checked: false, hidden: true, disabled: false, innerHTML: '',
  appendChild(c) { return c; }, setAttribute() {},
});
const ctx2d = () => ({
  fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '', globalAlpha: 1,
  setTransform() {}, fillRect() {}, beginPath() {}, arc() {}, fill() {}, stroke() {},
  moveTo() {}, lineTo() {}, fillText() {}, drawImage() {},
  measureText(s) {
    const width=String(s).length*6;
    return {width,actualBoundingBoxLeft:width/2,actualBoundingBoxRight:width/2,
      actualBoundingBoxAscent:6,actualBoundingBoxDescent:2};
  },
});
globalThis.document = {
  addEventListener() {}, getElementById: () => stubEl(), createElement: () => stubEl(),
  body: { appendChild() {}, classList: { add() {}, remove() {} } },
};
if (!prevNav) globalThis.navigator = {};
globalThis.localStorage = (() => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), _m: m }; })();
globalThis.window = globalThis;
if (!prevAddEL) globalThis.addEventListener = () => {};
// multi-slot rAF queue: callbacks run in registration order on flushRAF()
const rafQ = [];
globalThis.requestAnimationFrame = fn => { rafQ.push(fn); return rafQ.length; };
const flushRAF = () => { const q = rafQ.splice(0, rafQ.length); for (const fn of q) fn(); };

const PAL = [{ hex: '#aabbcc', code: 'A1', name: '色1' }, { hex: '#112233', code: 'B2', name: '色2' }];

module.exports = (async () => {
  require('../public/js/app.js');
  const App = globalThis.window.BeadifyApp;
  const { BeadRenderer } = require('../public/js/renderer.js');
  const B = BeadRenderer.BOARD_SIZE;
  const boardsFor = (w, h) => Math.ceil(w / B) * Math.ceil(h / B);

  const makeCtx = () => Object.assign(Object.create(App), {
    state: { result: new Int32Array(100 * 100).fill(0), gridW: 100, gridH: 100, brand: 'mard', tier: 96, nospec: true, asmSort: 'order' },
    undoStack: [], redoStack: [],
    el: {
      assemblyOverlay: { hidden: true }, shoppingOverlay: { hidden: true },
      asmStage: { clientWidth: 400, clientHeight: 300 },
      asmCanvas: { getContext: () => ctx2d(), style: {}, width: 0, height: 0 },
      asmShowGrid: { checked: false }, asmColors: { innerHTML: '', appendChild(c) { return c; } },
      asmBoardLabel: { textContent: '' }, asmRowLabel: { textContent: '' },
      asmProgressFill: { style: {} }, asmHint: { textContent: '' },
      asmSortBtn: { textContent: '', classList: { toggle() {} }, setAttribute() {} },
      asmFocusBtn: { classList: { toggle() {} }, setAttribute() {} }, assemblyPanel: { classList: { toggle() {} } },
      shoppingBrand: { innerHTML: '', value: '', appendChild() {} },
      // applyResult surface
      canvasWrap: { hidden: false }, emptyState: { style: {} }, cellSize: { value: '10' },
      toggleGrid: { classList: { contains: () => false } }, toggleRuler: { classList: { contains: () => false } },
      toggleBoard: { classList: { contains: () => false } },
      exportPngBtn: stubEl(), exportCsvBtn: stubEl(), saveCloudBtn: stubEl(), printBtn: stubEl(),
      saveLocalBtn: stubEl(), assemblyBtn: stubEl(), boardsPdfBtn: stubEl(), undoBtn: { disabled: false },
      paletteList: stubEl(),
    },
    renderer: { setCellSize() {}, setGrid() {}, setRuler() {}, setBoard() {}, boardCount: () => 1 },
    toasts: [], toast(msg) { this.toasts.push(msg); },
    pal: () => PAL, stockData: {},
    saveSettings() {},
    pushPattern() {}, fitZoom() {}, updatePalette() {}, updatePills() {}, hideLoader() {},
    renderShopping: null, // per-scenario spy
  });

  try {
    // ---- 1. open guards: a pending generate refuses to build from stale state ----
    let ctx = makeCtx();
    ctx._pendingJob = {};
    App.openAssembly.call(ctx);
    assert.ok(ctx.toasts.some(t => t.includes('请稍候')), 'assembly open explains the wait');
    assert.strictEqual(ctx.el.assemblyOverlay.hidden, true, 'assembly overlay stays closed');
    assert.strictEqual(ctx.asmBoards, undefined, 'no boards built from the stale grid');
    App.openShopping.call(ctx);
    assert.ok(ctx.toasts.some(t => t.includes('请稍候')), 'shopping open explains the wait');
    assert.strictEqual(ctx.el.shoppingOverlay.hidden, true, 'shopping overlay stays closed');

    // ---- 1b. stale-palette arm (P1-1): a brand/tier switch landed after the
    // result was adopted — indices would recolor through the NEW palette, so
    // both overlays must refuse with the palette-switch toast. Covers the
    // double-rAF dispatch window too, where _pendingJob is still null
    ctx = makeCtx();
    ctx._pendingJob = null;
    ctx._resultPalTok = 'mard|96|1'; ctx._palTok = 'youken|408|1';
    App.openAssembly.call(ctx);
    assert.ok(ctx.toasts.some(t => t.includes('调色板已切换')), 'assembly open refuses a switched palette');
    assert.strictEqual(ctx.el.assemblyOverlay.hidden, true, 'assembly overlay stays closed (stale palette)');
    assert.strictEqual(ctx.asmBoards, undefined, 'no boards built from recolorable indices');
    App.openShopping.call(ctx);
    assert.ok(ctx.toasts.some(t => t.includes('调色板已切换')), 'shopping open refuses a switched palette');
    assert.strictEqual(ctx.el.shoppingOverlay.hidden, true, 'shopping overlay stays closed (stale palette)');

    // ---- 2. open -> regen lands: applyResult refreshes the open overlay ----
    ctx = makeCtx();
    App.openAssembly.call(ctx);
    assert.strictEqual(ctx.el.assemblyOverlay.hidden, false, 'overlay opened (no pending job)');
    assert.strictEqual(ctx.asmBoards.length, boardsFor(100, 100), 'boards built for the current grid');
    flushRAF(); // paint
    // the regen result: a different size
    const m = { result: new Int32Array(60 * 60).fill(1), gridW: 60, gridH: 60 };
    App.applyResult.call(ctx, m);
    assert.strictEqual(ctx.asmBoards.length, boardsFor(60, 60), 'open overlay rebuilt for the new grid');
    assert.deepStrictEqual(ctx._asmDims, { w: 60, h: 60 }, 'board geometry re-stamped');

    // ---- 3. shopping overlay refresh on the same hook ----
    let shopCalls = 0;
    ctx.renderShopping = () => { shopCalls++; };
    ctx.el.shoppingOverlay.hidden = false;
    App.applyResult.call(ctx, m);
    assert.strictEqual(shopCalls, 1, 'open shopping list re-rendered with the new result');
    ctx.el.shoppingOverlay.hidden = true;
    App.applyResult.call(ctx, m);
    assert.strictEqual(shopCalls, 1, 'closed shopping list is left alone');

    // ---- 3b. replace branch of the same refresh hook: an open replace
    // dialog holds from/picker indices into the palette the OLD result was
    // built against — a new result lands mid-dialog, the indices are stale,
    // the dialog closes and the remembered from-index drops (committing it
    // would remap through the wrong palette) ----
    ctx = makeCtx();
    ctx.el.replaceOverlay = { hidden: false };
    ctx._replaceFrom = 3;
    App.applyResult.call(ctx, m);
    assert.strictEqual(ctx.el.replaceOverlay.hidden, true, 'open replace dialog closed by the result refresh');
    assert.strictEqual(ctx._replaceFrom, null, 'stale replace source dropped with it');
    // a closed dialog is left alone (no state to protect)
    ctx.el.replaceOverlay.hidden = true;
    ctx._replaceFrom = 5; // a fresh, legitimate replace session after the refresh
    App.applyResult.call(ctx, m);
    assert.strictEqual(ctx._replaceFrom, 5, 'a replace session opened AFTER the refresh survives the next one');

    // ---- 3c. compare branch: the used tab renders FROM the result (rebuilt
    // on refresh); the full-card tab reads only the brand table (token bump
    // only — enough to kill any streaming fill, never a full re-render) ----
    ctx = makeCtx();
    ctx.el.compareOverlay = { hidden: false };
    ctx._compareTab = 'used';
    let cmpRenders = 0;
    ctx.renderCompare = () => { cmpRenders++; };
    App.applyResult.call(ctx, m);
    assert.strictEqual(cmpRenders, 1, 'open used-tab compare re-rendered from the new result');
    ctx._compareTab = 'full';
    ctx.el.compareOverlay.hidden = false;
    const tokBefore = ctx._cmpRenderT || 0;
    App.applyResult.call(ctx, m);
    assert.strictEqual(cmpRenders, 1, 'full-card tab NOT re-rendered (it ignores the result)');
    assert.strictEqual(ctx._cmpRenderT, tokBefore + 1, 'full-card tab still bumps the render token (kills in-flight fills)');
    // closed compare: neither branch touches anything
    ctx.el.compareOverlay.hidden = true;
    ctx._compareTab = 'used';
    const tokClosed = ctx._cmpRenderT;
    App.applyResult.call(ctx, m);
    assert.strictEqual(cmpRenders, 1, 'closed compare is left alone');
    assert.strictEqual(ctx._cmpRenderT, tokClosed, 'closed compare: no token bump either');

    // ---- 4. dims defense: stale boards can never stride a new grid ----
    ctx = makeCtx();
    App.openAssembly.call(ctx); // boards for 100x100
    assert.strictEqual(ctx._asmDims.w, 100);
    // result swapped underneath WITHOUT the refresh hook (defense in depth)
    ctx.state.result = new Int32Array(30 * 30).fill(0);
    ctx.state.gridW = 30; ctx.state.gridH = 30;
    App.renderAssembly.call(ctx);
    assert.strictEqual(ctx.asmBoards.length, boardsFor(30, 30), 'renderAssembly rebuilt mismatched boards');
    assert.strictEqual(ctx._asmDims.w, 30, 'geometry re-stamped by the defense path');

    // ---- 5. resumed progress is clamped into the new geometry ----
    // progress keys carry the pattern fingerprint: <W>x<H>-<fnv1a(result)>
    const k30 = App.asmKey.call(ctx);
    assert.ok(/^30x30-[0-9a-f]+$/.test(k30), `key format is size + content fingerprint (${k30})`);
    globalThis.localStorage.setItem('beadify:assembly:v1', JSON.stringify({ [k30]: { board: 50, row: 50 } }));
    ctx.state.gridW = 30; ctx.state.gridH = 30;
    App._refreshAssembly.call(ctx); // rebuild + asmRestore under the saved progress
    assert.ok(ctx.asm.board < ctx.asmBoards.length, 'board index clamped');
    const b0 = ctx.asmBoards[ctx.asm.board];
    assert.ok(ctx.asm.row < b0.rows, 'row index clamped');
    assert.strictEqual(ctx.asm.board, ctx.asmBoards.length - 1, 'out-of-range board clamps to the LAST board');
    assert.strictEqual(ctx.asm.row, b0.rows - 1, 'out-of-range row clamps to the last row');

    // ---- 6. same size, different chart: no cross-chart progress inheritance ----
    // the size-only key used to let a new chart resume the previous chart's
    // row cursor; the fingerprint must tell them apart (geometry is IDENTICAL
    // here, only the pattern content differs)
    ctx = makeCtx();
    const patA = ctx.state.result; // 100x100, all zeros
    App.openAssembly.call(ctx);
    App.asmMoveTo.call(ctx, { board: 2, row: 7 }); // browse within chart A
    const keyA = App.asmKey.call(ctx);
    assert.ok(/^100x100-[0-9a-f]+$/.test(keyA), `key carries the pattern fingerprint (${keyA})`);
    ctx.state.result = new Int32Array(100 * 100).fill(1); // chart B, same size
    assert.notStrictEqual(App.asmKey.call(ctx), keyA, 'different content -> different key');
    App.asmRestore.call(ctx);
    assert.strictEqual(ctx.asm.board, 0, 'chart B restarts at board 0');
    assert.strictEqual(ctx.asm.row, 0, 'chart B restarts at row 0');
    // back on chart A: the saved cursor is intact under its own key
    ctx.state.result = patA;
    App.asmRestore.call(ctx);
    assert.strictEqual(ctx.asm.board, 2, 'chart A resumes its saved board');
    assert.strictEqual(ctx.asm.row, 7, 'chart A resumes its saved row');

    // guard-free open once the pending job is gone
    ctx = makeCtx();
    ctx._pendingJob = null;
    let opened = 0;
    ctx.renderShopping = () => { opened++; };
    App.openShopping.call(ctx);
    assert.strictEqual(ctx.el.shoppingOverlay.hidden, false, 'shopping opens without a pending job');
    assert.strictEqual(opened, 1, 'list rendered on open');

    // ---- 7. the rAF mock is a multi-slot queue (contract of the harness
    // itself): the old single-slot store (`rafCb = fn`) silently dropped
    // every registration but the last, so a double-rAF dispatch — e.g.
    // generate()'s loader-paint arm, or an assembly paint queued while a
    // renderer frame was still pending — could never be simulated here ----
    {
      // scenarios above left 2 unflushed paint callbacks queued (openAssembly
      // in #4 and #6) — the old single-slot mock silently DISCARDED these;
      // the queue keeps them until flushed
      flushRAF();
      assert.strictEqual(rafQ.length, 0, 'queue drains completely (nothing dropped)');
      let order = '';
      const raf = globalThis.requestAnimationFrame; // globalThis. keeps no-undef honest
      raf(() => { order += 'a'; });
      raf(() => { order += 'b'; });
      assert.strictEqual(rafQ.length, 2, 'both callbacks queued (the single-slot mock kept only the last)');
      raf(() => { order += 'c'; });
      flushRAF();
      assert.strictEqual(order, 'abc', 'all callbacks ran, in registration order');
      assert.strictEqual(rafQ.length, 0, 'flush drains the queue');
      // interleaving: a callback that registers ANOTHER callback defers it to
      // the next flush (the double-rAF shape: outer frame queues the inner)
      let inner = 0;
      raf(() => raf(() => { inner++; }));
      flushRAF();
      assert.strictEqual(inner, 0, 'inner rAF scheduled by the outer callback does not fire in the same flush');
      flushRAF();
      assert.strictEqual(inner, 1, 'inner rAF fires on the next flush (double-rAF semantics testable)');
    }

    console.log('   assembly/shopping stale-result race: open guards + applyResult refresh (assembly/shopping/replace/compare) + dims defense + clamp + per-chart fingerprint progress key + multi-slot rAF mock');
  } finally {
    globalThis.document = prevDoc; globalThis.localStorage = prevLS; globalThis.window = prevWin;
    globalThis.requestAnimationFrame = prevRAF;
    if (prevNav === undefined) { try { delete globalThis.navigator; } catch (e) { /* getter-only */ } }
    // else: navigator was never replaced (its getter returned the real one)
    if (prevAddEL === undefined) { try { delete globalThis.addEventListener; } catch (e) { /* n/a */ } }
    // else: never replaced
  }
})();
