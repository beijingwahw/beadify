'use strict';
/* P2 overflow suite · app.js main-controller units over the REAL merged App
   (smoke-style shims, Object.create(App) contexts, restore-everything in
   finally — same process discipline as p3-ui):
   - _capSourcePixels: identity under the cap, capped shape/max-edge, exact
     linear-light area average (P2-9 memory cap for large sources)
   - dirty flag contract: markClean() / _savedClean cleared by applyResult,
     stamped _resultPalTok === live palette token (P2-14 + export gate)
   - updatePills placeholders when no result + canvasSummary live region
     (P2-1 + canvas digest contract)
   - selectMode radio semantics: aria-checked true/false, never aria-pressed
     (mode-card role=radio migration)
   - updatePresetActive / buildTiers chips carry aria-pressed (a11y contract)
   - onProcessDone quiet mode: operation-triggered regens skip the generic
     "图纸已生成" toast (P2-15d)
   - qualityScore delegates to Advisor.scoreOf (P2-16 dead-ternary removal)
   - generate() dispatch: hidden tabs fall back to a short setTimeout (rAF
     callbacks never fire while invisible — kick parked forever, loader stuck
     on 正在生成, watchdog unarmed); foreground keeps the double-rAF
     loader-paint arm (P2-11)
   - palette-switch discard stays quiet while a switch-triggered regen is
     queued in the dispatch window (the queued job repaints anyway); nothing
     queued keeps the toast + loader cleanup (P2-12)
   - onKey canvas/empty-focus gate: unmodified single-key shortcuts (Space
     included) stay inert while any interactive control (native or ARIA
     widget role — mode cards are role=radio) holds focus, live on body and
     on the canvas (role=application); fixes the Space/arrow dual-trigger
     family and lands the WCAG 2.1.4 character-key-shortcut gating
   - _resetResultState: the shared result-half teardown resets _genQuiet with
     the dead flight (a leaked flag silenced the next image's done-toast)
   - generate watchdog queue exemption: while scan work provably occupies the
     worker queue (_scanAhead), the window borrows the scan watchdog's 12s
     budget instead of the idle-worker 6s; drain signals (process progress /
     scanDone / a fresh worker) restore the normal budget
   - sync Pareto scan: palette-switch discard gate (same predicate/wording as
     the worker path) + a .catch that surfaces a throw from the completion
     chain instead of stranding the panel on 正在扫描
   - hoverTip mousemove: wrap rect + tip width are cached behind cheap
     counters (scroll/viewport/bead text) — repeated moves do no layout reads
     and identical positions do no writes
   - PHYS report panel (_renderPhysReport/_physBias): hides without a
     phys-built result, renders preset/geometry/bias/pairs from _lastPhys +
     the live palette ctx, survives a malformed report by hiding, memoizes
     the palette bias per (token, digest), and _resetResultState drops it */
const assert = require('node:assert');

const prevDoc = globalThis.document, prevNav = globalThis.navigator, prevLS = globalThis.localStorage,
  prevWin = globalThis.window, prevAddEL = globalThis.addEventListener, prevRAF = globalThis.requestAnimationFrame;
const stubEl = () => ({
  addEventListener() {}, classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
  querySelectorAll() { return []; }, querySelector() { return null; }, style: {}, dataset: {},
  value: '', textContent: '', checked: false, hidden: true, disabled: false, innerHTML: '', appendChild(c) { return c; }, append() {}, replaceChildren() {},
  setAttribute(k, v) { (this._attrs = this._attrs || {})[k] = v; }, focus() {},
});
globalThis.document = { addEventListener() {}, getElementById: () => stubEl(), createElement: () => stubEl(), body: { appendChild(c) { return c; } } };
if (!prevNav) globalThis.navigator = {};
globalThis.localStorage = (() => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), _m: m }; })();
globalThis.window = globalThis;
if (!prevAddEL) globalThis.addEventListener = () => {};
globalThis.requestAnimationFrame = fn => { fn(); return 1; };

// stateful fake chip/card: classList.toggle(cls, force) actually sticks so
// contains() reflects the selected state the way a real element would
const chip = (dataset) => {
  const c = { dataset: Object.assign({}, dataset), attrs: {}, setAttribute(k, v) { c.attrs[k] = v; } };
  let on = false;
  c.classList = { toggle(_cls, force) { on = force === undefined ? !on : !!force; }, contains() { return on; } };
  return c;
};

module.exports = (async () => {
  require('../public/js/app.js');
  const App = globalThis.window.BeadifyApp;
  const { byId } = require('../public/js/brands.js');
  const MARD = byId('mard');
  const PAL = MARD.buildPalette(96, true);

  const makeCtx = () => Object.assign(Object.create(App), {
    state: { src: null, srcName: '', mode: 'perfect', beadSize: 48, tier: 96, brand: 'mard', nospec: true, conv: '', maxColors: 0, metric: 'de2000', result: null },
    undoStack: [], redoStack: [], toasts: [],
    toast(m) { this.toasts.push(m); },
    hideLoader() {}, saveSettings() {},
    pal: () => PAL,
    renderer: { setCellSize() {}, setGrid() {}, setRuler() {}, setBoard() {}, setData() {}, setHeatmap() {}, setHighlight() {}, boardCount: () => 2 },
    pushSnapshot() {}, pushPattern() {}, fitZoom() {}, invalidateCounts() {},
    updatePalette() {}, updatePills() {}, updateQuality() {}, pushHeat() {}, setResultEnabled() {}, _refreshResultOverlays() {},
  });
  // full-enough el map for the REAL applyResult / onProcessDone
  const resultEl = () => ({
    cellSize: stubEl(), toggleGrid: stubEl(), toggleRuler: stubEl(), toggleBoard: stubEl(),
    canvasWrap: stubEl(), emptyState: { style: {} },
    exportPngBtn: stubEl(), exportCsvBtn: stubEl(), saveCloudBtn: stubEl(), printBtn: stubEl(),
    saveLocalBtn: stubEl(), assemblyBtn: stubEl(), boardsPdfBtn: stubEl(), undoBtn: stubEl(),
    generateBtn: stubEl(),
  });

  try {
    // Compare display state changes no project or drawing state. The browser
    // test independently exercises measured canvas geometry and actual paper.
    {
      const c = makeCtx(), buttons = {};
      const figure = name => {
        const container = { hidden: false };
        return { name, get parent() { return container; }, closest: () => container };
      };
      const photo = figure('photo'), chart = figure('chart'), doc = globalThis.document;
      const scroller = { scrollTop: 50 };
      const proposed = new Int32Array([0, 2, 1]);
      const controls = { contains: el => [buttons.open, buttons.chart, buttons.photo].includes(el) };
      let moves = 0;
      const pair = { dataset: {}, parentElement: scroller,
        get previousElementSibling() { return order[order.indexOf(this) - 1] ?? null; },
        get nextElementSibling() { return order[order.indexOf(this) + 1] ?? null; },
        before(node) { assert.equal(node, controls); order.splice(0, 2, controls, pair); moves++; },
        after(node) { assert.equal(node, controls); order.splice(0, 2, pair, controls); moves++; } };
      const order = [pair, controls];
      c.state.gridW = 51; c.state.gridH = 37; c.state.result = proposed;
      c.el = { sourceComparePair: pair, sourceCompareOverlay: { hidden: false },
        sourceCompareImage: photo, sourceComparePattern: chart, sourceViewChoices: stubEl(), sourceViewControls: controls };
      for (const [name, id] of [['open', 'sourceViewOpen'], ['chart', 'sourceViewChart'], ['photo', 'sourceViewPhoto'], ['close', 'sourceCompareClose']]) {
        buttons[name] = c.el[id] = { ...stubEl(), focus(opts) { assert.equal(opts.preventScroll, true); doc.activeElement = this; },
          closest() { return this.hidden || c.el.sourceViewChoices.hidden && name !== 'open' ? this : null; } };
      }
      doc.activeElement = buttons.open;
      c._sourceProofNarrow = { matches: true };
      c.setSourceProofView('chart', true);
      assert.equal(c.el.sourceComparePair.dataset.view, 'chart');
      assert.deepEqual(order, [controls, pair], 'detail choices lead the actual reading order');
      assert.deepEqual([photo.parent.hidden, chart.parent.hidden], [true, false]);
      assert.equal(buttons.chart._attrs['aria-pressed'], 'true');
      assert.equal(doc.activeElement, buttons.chart); assert.equal(scroller.scrollTop, 0);
      c.setSourceProofView('photo');
      assert.deepEqual([photo.parent.hidden, chart.parent.hidden], [false, true]);
      assert.equal(buttons.photo._attrs['aria-pressed'], 'true');
      assert.equal(moves, 1, 'switching photos never reparents the focused chooser');
      c.setSourceProofView('', true);
      assert.deepEqual(order, [pair, controls], 'return puts images first, with no duplicate chooser');
      assert.equal(doc.activeElement, buttons.open);
      assert.deepEqual([photo.parent.hidden, chart.parent.hidden], [false, false]);
      c.setSourceProofView('chart', true);
      c._sourceProofNarrow.matches = false;
      c.setSourceProofView();
      assert.equal(doc.activeElement, buttons.close);
      assert.equal(c.el.sourceViewControls.hidden, true);
      assert.deepEqual(order, [pair, controls]);
      assert.deepEqual(c.el.sourceComparePair.dataset, {});
      c._sourceProofNarrow.matches = true;
      c.state.gridH = 102;
      c.setSourceProofView('photo');
      assert.equal(c.el.sourceViewControls.hidden, true, 'portrait remains paired');
      assert.strictEqual(c.state.result, proposed); assert.deepEqual([...proposed], [0, 2, 1]);
      assert.deepEqual(c.undoStack, []);
      delete doc.activeElement;
    }

    // ---- P2-9: _capSourcePixels pure function ----
    {
      // identity: at/below the cap the buffer passes through untouched
      const small = new Uint8ClampedArray(16 * 16 * 4);
      const ident = App._capSourcePixels(small, 16, 16, 2048);
      assert.strictEqual(ident.data, small, '≤cap returns the SAME buffer (no copy, no resample)');
      assert.strictEqual(ident.w, 16); assert.strictEqual(ident.h, 16);

      // 3000×2000 capped at 2048: shape + max edge
      const W = 3000, H = 2000, CAP = 2048;
      const big = new Uint8ClampedArray(W * H * 4);
      for (let i = 0; i < W * H; i++) { big[i * 4] = 200; big[i * 4 + 1] = 90; big[i * 4 + 2] = 30; big[i * 4 + 3] = 255; }
      const out = App._capSourcePixels(big, W, H, CAP);
      assert.strictEqual(out.w, 2048, 'long edge lands exactly on the cap');
      assert.strictEqual(out.h, Math.round(H * CAP / W), 'short edge keeps the aspect (area-average grid)');
      assert.strictEqual(out.data.length, out.w * out.h * 4, 'output is a full RGBA plane');
      assert.ok(Math.max(out.w, out.h) <= CAP, 'max edge ≤ cap');
      // area average of a CONSTANT image is the constant (±1 sRGB quantization)
      let ok = true;
      for (let i = 0; i < out.w * out.h; i++) {
        if (Math.abs(out.data[i * 4] - 200) > 1 || Math.abs(out.data[i * 4 + 1] - 90) > 1 ||
          Math.abs(out.data[i * 4 + 2] - 30) > 1 || out.data[i * 4 + 3] !== 255) { ok = false; break; }
      }
      assert.ok(ok, 'constant-color source averages to itself');

      // 2×1 black/white pair → 1×1 cell: the LINEAR midpoint (≈188 in sRGB),
      // not the gamma-encoded 128 a naive byte average would give
      const two = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]);
      const o2 = App._capSourcePixels(two, 2, 1, 1);
      assert.strictEqual(o2.w, 1); assert.strictEqual(o2.h, 1);
      assert.ok(Math.abs(o2.data[0] - 187.5) <= 1.5, `linear-light average (got ${o2.data[0]}, expected ~188 not 128)`);
      assert.strictEqual(o2.data[3], 255, 'opaque cells stay opaque');
    }

    // ---- contract 1+2: dirty flag & palette-token stamp on result adoption ----
    {
      const c = makeCtx();
      c.el = resultEl();
      c._palTok = 'mard|96|1';
      App.applyResult.call(c, { result: new Int32Array(4).fill(0), gridW: 2, gridH: 2 });
      assert.strictEqual(c._savedClean, false, 'adopting a result clears the clean flag (beforeunload re-arms)');
      assert.strictEqual(c._resultPalTok, 'mard|96|1', 'result stamped with the palette token it indexes');
      App.markClean.call(c);
      assert.strictEqual(c._savedClean, true, 'markClean() re-arms the clean flag (save paths call this)');
      // a fresh adoption dirties again
      App.applyResult.call(c, { result: new Int32Array(4).fill(0), gridW: 2, gridH: 2 });
      assert.strictEqual(c._savedClean, false, 're-adoption dirties again');
    }

    // ---- P1-2: applyResult re-enables the FULL result set incl. generateBtn ----
    // generate() disables via setResultEnabled(false); applyResult's manual
    // re-enable list used to name only the seven result-encoding buttons, so
    // the FIRST successful generate left the main button disabled forever
    // (mobile mbGenerate mirrored it dead via the MutationObserver)
    {
      const c = makeCtx();
      delete c.setResultEnabled; // makeCtx stubs it out — drive the REAL merged helper
      c.el = resultEl();
      const ALL = ['exportPngBtn', 'exportCsvBtn', 'saveCloudBtn', 'printBtn', 'saveLocalBtn', 'assemblyBtn', 'boardsPdfBtn', 'generateBtn'];
      for (const k of ALL) c.el[k].disabled = true; // the state generate() left behind
      c._palTok = 'mard|96|1';
      App.applyResult.call(c, { result: new Int32Array(4).fill(0), gridW: 2, gridH: 2 });
      for (const k of ALL) assert.strictEqual(c.el[k].disabled, false, `applyResult re-enables ${k} (setResultEnabled symmetry)`);
    }

    // ---- P1-1: palette-token staleness gate (counts refuse, cache is stamped) ----
    {
      // counts refuse to interpret a result whose palette was switched out:
      // MARD(221)→优肯(408) leaves every old index IN RANGE of the new palette
      // — the old v>=palLen skip never filtered that, so compare/shopping/CSV
      // read recolored entries
      const c = makeCtx();
      c.state.result = new Int32Array([0, 1, 1, 0]);
      c._palTok = 'mard|96|1'; c._resultPalTok = 'mard|96|1';
      assert.strictEqual(App.getColorCounts.call(c).length, 2, 'matching tokens: counts served');
      c._palTok = 'youken|408|1'; // the switch landed (applyPalette), result still old
      assert.deepStrictEqual(App.getColorCounts.call(c), [], 'switched palette: counts refuse instead of recoloring');
      c._palTok = 'mard|96|1';
      assert.strictEqual(App.getColorCounts.call(c).length, 2, 'fresh counts under the restored token');

      // the counts cache is palette-stamped: applyPalette does NOT call
      // invalidateCounts, so the stamp is what blocks a cross-token serve
      const c2 = makeCtx();
      c2.state.result = new Int32Array([0, 1, 1, 0]);
      c2._palTok = 'mard|96|1'; // no _resultPalTok: legacy context, gate skipped
      const first = App.getColorCounts.call(c2);
      assert.strictEqual(c2._countsTok, 'mard|96|1', 'cache stamped with the token it was computed under');
      c2._palTok = 'mard|208|1'; // tier switch swaps the palette, no invalidation
      const second = App.getColorCounts.call(c2);
      assert.notStrictEqual(second, first, 'a token change recomputes even without invalidateCounts (token-keyed cache)');

      // _exportBlocked sinks the token check: the stale arm toasts, the
      // matching arm passes (the inline checks used to live in exportPng/
      // exportPrint only, leaving six entry paths unguarded)
      const c3 = makeCtx();
      c3._pendingJob = null; c3._resultPalTok = 'mard|96|1'; c3._palTok = 'youken|408|1';
      assert.strictEqual(App._exportBlocked.call(c3), true, 'stale palette blocks every result-derived export');
      assert.ok(c3.toasts.some(t => t.includes('调色板已切换')), 'the block explains the palette switch');
      c3._palTok = 'mard|96|1';
      assert.strictEqual(App._exportBlocked.call(c3), false, 'matching tokens pass');

      // openShopping / openCompare(used tab) refuse on the same predicate
      const c4 = makeCtx();
      c4.state.result = new Int32Array([0]);
      c4._pendingJob = null; c4._resultPalTok = 'mard|96|1'; c4._palTok = 'youken|408|1';
      c4.el = { shoppingOverlay: { hidden: true } };
      App.openShopping.call(c4);
      assert.strictEqual(c4.el.shoppingOverlay.hidden, true, 'stale palette keeps the buy list closed');
      assert.ok(c4.toasts.some(t => t.includes('调色板已切换')), 'openShopping explains the palette switch');
      const c5 = makeCtx();
      c5._compareTab = 'used';
      c5._pendingJob = null; c5._resultPalTok = 'mard|96|1'; c5._palTok = 'youken|408|1';
      c5.el = { compareOverlay: { hidden: true } };
      App.openCompare.call(c5);
      assert.strictEqual(c5.el.compareOverlay.hidden, true, 'used tab blocked on a stale palette');
      assert.ok(c5.toasts.some(t => t.includes('重新生成')), 'openCompare tells the user to regenerate');
      // the full-card tab reads only the brand table — stays openable
      const c6 = makeCtx();
      c6._compareTab = 'full';
      c6._resultPalTok = 'mard|96|1'; c6._palTok = 'youken|408|1'; // stale, irrelevant here
      c6.el = {
        compareOverlay: { hidden: true }, compareWrap: { innerHTML: '' },
        compareTabs: { querySelectorAll: () => [] }, compareBrand: { innerHTML: '', value: '', appendChild() {} },
      };
      App.openCompare.call(c6);
      clearTimeout(c6._cmpOpenT); // the deferred render is not under test — don't leak it
      assert.strictEqual(c6.el.compareOverlay.hidden, false, 'full-card tab opens regardless of result staleness');
    }

    // ---- P2-1 + canvas digest: updatePills without a result ----
    {
      const c = makeCtx();
      c.el = {
        gridPill: stubEl(), colorPill: stubEl(), beadPill: stubEl(),
        boardPill: stubEl(), canvasSummary: stubEl(),
      };
      App.updatePills.call(c);
      assert.strictEqual(c.el.gridPill.textContent, '— × —', 'grid pill placeholder (was "undefined × undefined")');
      assert.strictEqual(c.el.colorPill.textContent, '0 色');
      assert.strictEqual(c.el.beadPill.textContent, '0 豆');
      assert.strictEqual(c.el.boardPill.hidden, true, 'board pill hidden without a result');
      assert.strictEqual(c.el.canvasSummary.textContent, '尚未生成图纸', 'live region digests the empty state');

      // with a result: counts basis matches getColorCounts (stale idx −1 excluded)
      c.state.result = new Int32Array([0, 1, 1, -1]); // 3 beads, 2 colors, 1 transparent
      c.state.gridW = 2; c.state.gridH = 2;
      App.updatePills.call(c);
      assert.strictEqual(c.el.gridPill.textContent, '2 × 2');
      assert.strictEqual(c.el.colorPill.textContent, '2 色');
      assert.strictEqual(c.el.beadPill.textContent, '3 豆', 'bead total sums getColorCounts (excludes v<0)');
      assert.strictEqual(c.el.canvasSummary.textContent, '图纸 2×2，3 豆，2 色', 'live region digest follows the result');
      assert.strictEqual(c.el.boardPill.hidden, false, 'board pill returns with a result');
      // canvasSummary absent (older index.html): must not throw AND the rest
      // of the pill pass still lands — the old assert.ok(true) here was
      // decorative (it could not fail: it only proved execution REACHED the
      // line, never that the digest-less path kept computing). A changed
      // result makes the pill values distinguishable from the stale ones the
      // previous call left behind, so a throw now fails the assertion.
      delete c.el.canvasSummary;
      c.state.result = new Int32Array([0, 0, 0, 0]); // 4 beads / 1 color
      App.invalidateCounts.call(c); // every real result change invalidates the counts cache
      App.updatePills.call(c);
      assert.strictEqual(c.el.beadPill.textContent, '4 豆', 'pills still computed without canvasSummary (path runs to the end)');
      assert.strictEqual(c.el.colorPill.textContent, '1 色', 'digest-less pass keeps counting colors');
    }

    // ---- contract 3: selectMode is radio semantics (aria-checked, not pressed) ----
    {
      const c = makeCtx();
      const cards = [chip({ mode: 'perfect' }), chip({ mode: 'medium' }), chip({ mode: 'basic' })];
      c.el = { modeGrid: { querySelectorAll: () => cards } };
      App.selectMode.call(c, 'medium');
      assert.strictEqual(c.state.mode, 'medium');
      assert.strictEqual(cards[1].attrs['aria-checked'], 'true', 'selected card checks');
      assert.strictEqual(cards[0].attrs['aria-checked'], 'false', 'other cards uncheck');
      assert.strictEqual(cards[2].attrs['aria-checked'], 'false');
      assert.ok(!('aria-pressed' in cards[1].attrs), 'mode cards never express aria-pressed anymore');
      assert.ok(c.toasts.length === 0, 'no generate toast without a source');
      // roving tabindex (P2-E): exactly the checked radio is tabbable — Tab
      // lands on the active mode, arrows (bound in bind()) move inside
      assert.strictEqual(cards[1].tabIndex, 0, 'checked radio keeps tabindex=0');
      assert.strictEqual(cards[0].tabIndex, -1, 'unchecked radio drops out of the tab order');
      assert.strictEqual(cards[2].tabIndex, -1, 'third radio also tabindex=-1');
    }

    // ---- closeCrop releases the working copy (P2-D5): rotate builds a fresh
    // 4096² canvas under _cropSrc — every dismiss path must drop it ----
    {
      const c = makeCtx();
      c.el = { cropOverlay: stubEl() };
      c.el.cropOverlay.hidden = false;
      c._cropSrc = { SENTINEL: true };
      c._cropRect = { x: 1, y: 2, w: 3, h: 4 };
      App.closeCrop.call(c);
      assert.strictEqual(c.el.cropOverlay.hidden, true, 'overlay hidden');
      assert.strictEqual(c._cropSrc, null, 'the working-copy canvas is released');
      assert.strictEqual(c._cropRect, null, 'the rect dropped with it');
    }

    // ---- contract 3: preset buttons + tier chips carry aria-pressed ----
    {
      const c = makeCtx();
      c.state.beadSize = 48;
      const presets = [chip({ val: '29' }), chip({ val: '48' }), chip({ val: '96' })];
      c.el = { beadPresets: { querySelectorAll: () => presets } };
      App.updatePresetActive.call(c);
      assert.strictEqual(presets[1].attrs['aria-pressed'], 'true', 'active preset pressed');
      assert.strictEqual(presets[0].attrs['aria-pressed'], 'false');
      assert.strictEqual(presets[2].attrs['aria-pressed'], 'false');
      assert.ok(presets[1].classList.contains(), '.active class retained for styling');

      // tier grid rebuild: buttons + group role land together
      const tierBtns = [];
      const g = { attrs: {}, setAttribute(k, v) { g.attrs[k] = v; }, innerHTML: '', appendChild(b) { tierBtns.push(b); return b; } };
      const c2 = makeCtx();
      c2.el = { tierGrid: g, tierLabel: stubEl() };
      App.buildTiers.call(c2);
      assert.strictEqual(g.attrs.role, 'group', 'tier grid exposes group semantics');
      const activeBtn = tierBtns.find(b => b._attrs['aria-pressed'] === 'true');
      assert.ok(activeBtn, 'exactly the active tier carries aria-pressed=true');
      assert.ok(String(activeBtn.dataset.tier) === String(c2.state.tier), 'active tier matches state');
      assert.ok(tierBtns.every(b => typeof b._attrs['aria-pressed'] === 'string'), 'every tier chip exposes its state');
    }

    // ---- P2-15d: quiet mode suppresses the generic generate toast ----
    {
      const c = makeCtx();
      c.el = resultEl();
      c._palTok = 'mard|96|1';
      const m = { result: new Int32Array(4).fill(0), gridW: 2, gridH: 2 };
      c._genQuiet = true; // set by selectMode/selectTier/… before regenerating
      App.onProcessDone.call(c, m);
      assert.ok(!c.toasts.some(t => t.includes('图纸已生成')), 'quiet regen does not toast 图纸已生成');
      assert.strictEqual(c._genQuiet, false, 'quiet flag consumed');
      App.onProcessDone.call(c, m); // a manual generate toasts as before
      assert.ok(c.toasts.some(t => t.includes('图纸已生成')), 'manual generate still toasts');
    }

    // ---- P2-16: qualityScore delegates to the shared advisor mapping ----
    {
      assert.strictEqual(App.qualityScore(0), 100, 'perfect fidelity scores 100');
      assert.strictEqual(App.qualityScore(10), 30, 'meanΔE 10 → 100-7·10');
      assert.strictEqual(App.qualityScore(50), 0, 'clamped at 0');
    }

    // ---- P1-3: clearImage invalidates any in-flight generation ----
    {
      const c = makeCtx();
      c.el = Object.assign(resultEl(), {
        generateBtn: stubEl(),
        imgPreview: stubEl(), imgThumb: stubEl(), heatBtn: stubEl(), canvasWrap: stubEl(),
        emptyState: { style: {} }, gridPill: stubEl(), colorPill: stubEl(), beadPill: stubEl(),
        boardPill: stubEl(), paletteList: stubEl(), simplifyBox: stubEl(), statScore: stubEl(),
        qualityHint: stubEl(), statColors: stubEl(), statBeads: stubEl(), fileInput: stubEl(),
        sizeHint: stubEl(),
      });
      c.renderer = Object.assign(c.renderer, { data: null });
      c.state.src = { any: 'src' };
      c.jobId = 7;
      c._pendingJob = { imgData: { data: new Uint8ClampedArray(16) } };
      c._genQuiet = true; // a mode-switch regen was mid-flight when the user cleared
      let watchdogFired = false;
      c._genTimer = setTimeout(() => { watchdogFired = true; }, 20);
      const seqBefore = c._genSeq || 0;
      App.clearImage.call(c);
      assert.strictEqual(c.jobId, 8, 'jobId bumped: a late worker done (echoing 7) no longer passes the gate');
      assert.strictEqual(c._pendingJob, null, 'pending job dropped: watchdog/respawn paths have nothing to re-dispatch');
      assert.strictEqual((c._genSeq || 0), seqBefore + 1, 'generate dispatch window cancelled (seq bumped)');
      assert.strictEqual(c._genQuiet, false, 'quiet flag died with the dead flight (a leak silenced the next image\'s done-toast)');
      assert.strictEqual(c.state.src, null, 'source cleared');
      await new Promise(r => setTimeout(r, 35)); // would have fired at 20ms if still armed
      assert.strictEqual(watchdogFired, false, 'watchdog timer disarmed by clearImage');
    }

    // ---- P1-5: _applySnapshot stamps the export-gate token ----
    {
      const c = makeCtx();
      c.el = resultEl();
      c._palTok = 'mard|96|1';
      c._alignPalette = () => false; // no realign needed for this snapshot
      App._applySnapshot.call(c, { data: new Int32Array(4).fill(0), gridW: 2, gridH: 2, tok: 'mard|96|1' });
      assert.strictEqual(c._resultPalTok, 'mard|96|1',
        'undo-restored result stamps the palette it indexes — exports of a restored state are not blocked by a stale token');
    }

    // ---- P1-8: replace dialog survives stale palette indices ----
    {
      const c = makeCtx();
      const ro = stubEl(); // hidden:true by default
      c.el = { replaceFrom: stubEl(), replaceSearch: stubEl(), replaceStatus: stubEl(), colorPicker: stubEl(), replaceOverlay: ro, undoBtn: stubEl() };
      c.state.result = new Int32Array([0, 1, 1, 2]);
      c.state.gridW = 2; c.state.gridH = 2;
      App.openReplace.call(c, 1);
      assert.strictEqual(ro.hidden, false, 'valid index opens the replace dialog');
      assert.strictEqual(c._replaceFrom, 1);
      assert.match(c.el.replaceFrom.textContent, /2 颗/);
      App.openReplace.call(c, PAL.length + 50);
      assert.strictEqual(ro.hidden, true, 'out-of-range fromIdx closes the dialog');
      assert.strictEqual(c._replaceFrom, null, 'stale from dropped');
      c._replaceFrom = PAL.length + 50;
      App.doReplace.call(c, 0);
      assert.deepStrictEqual(Array.from(c.state.result), [0, 1, 1, 2], 'no cells remapped from a stale index');
      assert.strictEqual(ro.hidden, true, 'dialog closed on the stale commit');
      assert.ok(c.toasts.some(t => t.includes('调色板已切换')), 'stale commit explains itself');
      App.openReplace.call(c, 1);
      c.state.tier = 72; // indexes still exist but no longer name the same palette
      App.doReplace.call(c, 2);
      assert.deepStrictEqual(Array.from(c.state.result), [0, 1, 1, 2], 'same-range indices in a changed palette cannot remap');
      c.state.tier = 96;
      App.openReplace.call(c, 1);
      c.state.result = new Int32Array([1, 0, 2, 1]);
      App.doReplace.call(c, 2);
      assert.deepStrictEqual(Array.from(c.state.result), [1, 0, 2, 1], 'an unrelated chart result under the same palette cannot remap');
      c.state.result = new Int32Array([0, 1, 1, 2]);
      App.openReplace.call(c, 1);
      App.doReplace.call(c, 2);
      assert.deepStrictEqual(Array.from(c.state.result), [0, 2, 2, 2], 'valid commit remaps');
    }

    // ---- P2-11: hidden-tab generate() dispatches on a timer, not dead rAF ----
    // rAF callbacks never fire while document.hidden: the double-rAF would
    // park the kick forever — loader stuck on 正在生成, watchdog unarmed (it
    // only arms inside _dispatchGenerate). Foreground keeps the double-rAF
    // (its purpose is to let the loader paint before the sync downsample).
    {
      const prevRAF2 = globalThis.requestAnimationFrame, prevST = globalThis.setTimeout,
        prevImageData = globalThis.ImageData;
      const hadHidden = Object.prototype.hasOwnProperty.call(globalThis.document, 'hidden');
      const rafQ = [], timers = [];
      globalThis.requestAnimationFrame = fn => { rafQ.push(fn); return rafQ.length; }; // captured, NEVER fires
      globalThis.setTimeout = (fn, ms) => { timers.push([fn, ms]); return timers.length; }; // captured, not scheduled
      globalThis.ImageData = class { constructor(d, w, h) { this.data = d; this.width = w; this.height = h; } };
      try {
        const c = makeCtx();
        c.closeDrawers = () => {};
        let shown = 0; c.showLoader = () => { shown++; };
        c.jobId = 1;
        c.state.src = { width: 8, height: 8, getContext: () => ({ getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }) }) };
        c.worker = { postMessage() {} };
        c.el = resultEl();

        // background tab: hidden=true → timer dispatch, rAF untouched
        globalThis.document.hidden = true;
        App.generate.call(c);
        assert.strictEqual(shown, 1, 'generate() itself still shows the loader');
        assert.strictEqual(rafQ.length, 0, 'hidden tab arms NO rAF (it would never fire)');
        assert.strictEqual(timers.length, 1, 'hidden tab arms a timer dispatch');
        assert.ok(timers[0][1] >= 0 && timers[0][1] <= 16, 'short timer delay (~one frame)');
        assert.ok(!c._pendingJob, 'nothing dispatched before the timer fires');
        timers[0][0](); // flush: the kick runs with rAF never having fired
        assert.ok(c._pendingJob, 'timer kick reached _dispatchGenerate (_pendingJob set)');
        assert.ok(c._genTimer, 'watchdog armed inside _dispatchGenerate (it was never armed while parked)');
        assert.strictEqual(c._genQueued, false, 'kick closed the dispatch window');
        clearTimeout(c._genTimer); // spy id — belt and braces, nothing was really scheduled

        // foreground tab: hidden cleared → the double-rAF arm is kept
        if (!hadHidden) delete globalThis.document.hidden;
        const jobIdBefore = c.jobId, timersBefore = timers.length;
        App.generate.call(c);
        assert.strictEqual(rafQ.length, 1, 'foreground arms the outer rAF');
        assert.strictEqual(timers.length, timersBefore, 'foreground uses no timer dispatch');
        assert.strictEqual(c.jobId, jobIdBefore, 'dispatch waits for the committed loader frame');
        rafQ.pop()(); // outer frame fires → queues the inner one
        assert.strictEqual(rafQ.length, 1, 'inner rAF queued by the outer callback');
        assert.strictEqual(c.jobId, jobIdBefore, 'still waiting on the second frame');
        rafQ.pop()(); // inner frame = kick
        assert.strictEqual(c.jobId, jobIdBefore + 1, 'double-rAF kick dispatched the job');
        assert.strictEqual(c._genQueued, false, 'window closed after the rAF kick too');
        clearTimeout(c._genTimer);
      } finally {
        globalThis.requestAnimationFrame = prevRAF2; globalThis.setTimeout = prevST;
        if (prevImageData === undefined) { try { delete globalThis.ImageData; } catch (e) { /* n/a */ } }
        else globalThis.ImageData = prevImageData;
        if (!hadHidden) { try { delete globalThis.document.hidden; } catch (e) { /* n/a */ } }
      }
    }

    // ---- P2-12: palette-switch discard stays quiet while a regen is queued ----
    // A switch (tier/brand/nospec) calls generate() the same tick it swaps the
    // palette; the OLD flight's done then lands inside the dispatch window and
    // is discarded on the token gate. It used to toast 请重新生成 (a redundant
    // THIRD generation — the queued one repaints in a moment) and hideLoader
    // (flickering off the loader the queued flight still needs). With nothing
    // queued (undo-realign mid-flight) the toast + loader cleanup must survive
    // or the loader would stay up forever.
    {
      const prevWorker = globalThis.Worker, prevRAF3 = globalThis.requestAnimationFrame;
      const rafQ = [];
      globalThis.Worker = class { postMessage() {} terminate() {} };
      globalThis.requestAnimationFrame = fn => { rafQ.push(fn); return rafQ.length; }; // captured, never fires
      // ctx with the REAL initWorker done-handler installed on a fake worker
      const mk = () => {
        const c = makeCtx();
        c.el = Object.assign(resultEl(), { scanProgress: stubEl(), loaderText: stubEl(), loaderBar: stubEl() });
        c.hideCount = 0; c.hideLoader = function () { this.hideCount++; };
        App.initWorker.call(c);
        c.jobId = 1;
        return c;
      };
      try {
        // the race: old-palette done arrives while the switch's regen sits
        // queued in the rAF window (generate() run, kick not yet fired)
        const c = mk(), wk = c.worker, OLD = c._palTok;
        c._palTok = 'youken|408|1'; // the switch landed (applyPalette)
        c._pendingJob = { imgData: { data: new Uint8ClampedArray(16) } }; // old flight still in the air
        c._genQuiet = true; // the switch handler set this for its queued regen
        c.closeDrawers = () => {}; c.showLoader = () => {};
        c.state.src = { width: 4, height: 4, getContext: () => ({ getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }) }) };
        App.generate.call(c); // queues the kick behind a never-firing rAF
        assert.strictEqual(c._genQueued, true, 'dispatch window open (regen queued)');
        wk.onmessage({ data: { type: 'done', jobId: 1, tok: OLD, result: new Int32Array(4), gridW: 2, gridH: 2 } });
        assert.ok(!c.toasts.some(t => t.includes('重新生成')), 'queued regen: NO redundant 请重新生成 toast');
        assert.strictEqual(c.hideCount, 0, 'queued regen: loader untouched (it already shows the truth)');
        assert.strictEqual(c._pendingJob, null, 'the finished old job still drops');
        assert.strictEqual(c._genQuiet, true, 'the queued regen keeps its quiet flag (this is not a dead flight)');

        // undo-realign shape: old flight pending, NOTHING queued → toast and
        // loader cleanup are still required (no regen is coming)
        const c2 = mk(), wk2 = c2.worker;
        c2._palTok = 'youken|408|1';
        c2._pendingJob = { imgData: { data: new Uint8ClampedArray(16) } };
        wk2.onmessage({ data: { type: 'done', jobId: 1, tok: 'mard|96|1' } });
        assert.ok(c2.toasts.some(t => t.includes('重新生成')), 'nothing queued: the regenerate toast still explains the discard');
        assert.strictEqual(c2.hideCount, 1, 'nothing queued: loader hidden — no flight left to wait for');

        // no pending job at all (plain stale done): same legacy cleanup
        const c3 = mk(), wk3 = c3.worker;
        c3._palTok = 'youken|408|1';
        wk3.onmessage({ data: { type: 'done', jobId: 1, tok: 'mard|96|1' } });
        assert.ok(c3.toasts.some(t => t.includes('重新生成')), 'no pending job: toast behavior preserved');
        assert.strictEqual(c3.hideCount, 1, 'no pending job: hideLoader behavior preserved');
      } finally {
        if (prevWorker === undefined) { try { delete globalThis.Worker; } catch (e) { /* n/a */ } }
        else globalThis.Worker = prevWorker;
        globalThis.requestAnimationFrame = prevRAF3;
      }
    }

    // ---- single-key shortcut gate: canvas/empty-focus only (WCAG 2.1.4) ----
    // The unmodified bindings (g/r/b/t, +/-/0, arrows, Space) must stay live
    // exactly on their own surface: body-focus and the canvas. Any focused
    // interactive control (native or ARIA widget role) keeps its own key
    // semantics without the global layer double-firing behind it. The old
    // Space guard only matched button/[role=button] — a focused mode card
    // (role=radio) ran its OWN Space activation AND kicked a generate, and
    // arrows on it switched modes AND panned the canvas.
    {
      const keyCtx = () => {
        const c = makeCtx();
        c.generates = 0; c.generate = function () { this.generates++; };
        c.el = { assemblyOverlay: stubEl(), toggleGrid: stubEl(), toggleRuler: stubEl(), toggleBoard: stubEl(), zoomIn: stubEl(), zoomOut: stubEl() };
        for (const k of ['toggleGrid', 'toggleRuler', 'toggleBoard', 'zoomIn', 'zoomOut']) {
          c.el[k].clicks = 0; c.el[k].click = function () { this.clicks++; };
        }
        c.pans = []; c.renderer.panBy = (dx, dy) => { c.pans.push([dx, dy]); };
        return c;
      };
      const KEVT = (key, target) => ({ key, target, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, preventDefault() { (this.prevented = (this.prevented || 0) + 1); } });
      // focus targets: a mode card (role=radio), a brand card (role=button),
      // the body (no focus), and the canvas region (role=application — the
      // app deliberately treats it as the shortcut surface, NOT a widget)
      const radioCard = { matches: () => false, closest: sel => (/[role=radio]/.test(sel) ? radioCard : null) };
      const brandCard = { matches: () => false, closest: sel => (/[role=button]/.test(sel) ? brandCard : null) };
      const bodyFocus = { matches: () => false, closest: () => null };
      const canvasFocus = { matches: () => false, closest: sel => (/[role=application]/.test(sel) ? null : null) }; // role=application is not interactive — gate passes

      // Space on a focused role=radio card: NO native-activation steal, NO generate
      let c = keyCtx(); c.state.src = { any: 'src' };
      let ev = KEVT(' ', radioCard); App.onKey.call(c, ev);
      assert.strictEqual(c.generates, 0, 'Space on a role=radio card does not also kick a generate (dual trigger dead)');
      assert.strictEqual(ev.prevented || 0, 0, 'native Space activation on the radio card is not preventDefault-ed');

      // Arrows on the same card: the radio group keeps its arrows, the canvas does not pan
      ev = KEVT('ArrowDown', radioCard); App.onKey.call(c, ev);
      assert.strictEqual(c.pans.length, 0, 'ArrowDown on a focused radio card no longer pans behind it');
      assert.strictEqual(ev.prevented || 0, 0, 'native radio arrow handling is not hijacked');

      // 'g' on a focused brand card (role=button): the letter shortcut stays inert
      ev = KEVT('g', brandCard); App.onKey.call(c, ev);
      assert.strictEqual(c.el.toggleGrid.clicks, 0, 'letter shortcut inert while a role=button card holds focus (WCAG 2.1.4 active-only-on-canvas)');
      assert.strictEqual(ev.prevented || 0, 0, 'no preventDefault on a focused widget either');

      // body focus: the full shortcut set stays live
      ev = KEVT('g', bodyFocus); App.onKey.call(c, ev);
      assert.strictEqual(c.el.toggleGrid.clicks, 1, "'g' toggles the grid from body focus");
      App.onKey.call(c, KEVT(' ', bodyFocus));
      assert.strictEqual(c.generates, 1, 'Space generates from body focus');
      App.onKey.call(c, KEVT('ArrowLeft', bodyFocus));
      assert.deepStrictEqual(c.pans, [[-60, 0]], 'arrows pan from body focus');

      // canvas focus (role=application): the shortcuts stay live — the gate
      // must NOT swallow the app's own shortcut surface
      App.onKey.call(c, KEVT(' ', canvasFocus));
      assert.strictEqual(c.generates, 2, 'Space still generates with the canvas focused (role=application is the shortcut surface)');
      App.onKey.call(c, KEVT('b', canvasFocus));
      assert.strictEqual(c.el.toggleBoard.clicks, 1, "'b' still toggles the board with the canvas focused");

      // no source: Space does nothing but still prevents page scroll (legacy contract)
      const c2 = keyCtx();
      ev = KEVT(' ', bodyFocus); App.onKey.call(c2, ev);
      assert.strictEqual(c2.generates, 0, 'no generate without a source');
      assert.strictEqual(ev.prevented, 1, 'page-scroll preventDefault kept');
    }

    // ---- _resetResultState: shared result-half teardown ----
    {
      const c = makeCtx();
      c.el = Object.assign(resultEl(), {
        heatBtn: stubEl(), canvasWrap: stubEl(), emptyState: { style: {} },
        gridPill: stubEl(), colorPill: stubEl(), beadPill: stubEl(), boardPill: stubEl(),
        paletteList: stubEl(), simplifyBox: stubEl(), statScore: stubEl(), qualityHint: stubEl(),
        statColors: stubEl(), statBeads: stubEl(),
      });
      c.renderer = Object.assign(c.renderer, { data: { stale: true } });
      c.state.result = new Int32Array([0, 1]); c.state.gridW = 2; c.state.gridH = 1;
      c.undoStack = [{}]; c.redoStack = [{}];
      c.jobId = 5; c._pendingJob = { imgData: { data: new Uint8ClampedArray(16) } }; c._genQuiet = true;
      const seqBefore = c._genSeq || 0;
      App._resetResultState.call(c);
      assert.strictEqual(c.jobId, 6, 'jobId bumped (late done results die at the gate)');
      assert.strictEqual(c._pendingJob, null, 'pending job dropped');
      assert.strictEqual((c._genSeq || 0), seqBefore + 1, 'dispatch window cancelled');
      assert.strictEqual(c._genQuiet, false, 'quiet flag died with the dead flight');
      assert.strictEqual(c.state.result, null, 'result dropped');
      assert.strictEqual(c._srcGrid, null, 'grid-resolution source copy dropped');
      assert.strictEqual(c.renderer.data, null, 'renderer data dropped');
      assert.deepStrictEqual(c.undoStack, [], 'undo history dropped');
      assert.strictEqual(c.el.undoBtn.disabled, true, 'undo button disabled');
      assert.strictEqual(c.el.statColors.textContent, '0', 'stat counters zeroed (loadFile used to leave the previous image\'s counts)');
      assert.strictEqual(c.el.statBeads.textContent, '0', 'bead counter zeroed');
      assert.strictEqual(c.el.heatBtn._attrs['aria-pressed'], 'false', 'heat button state reset');
      assert.strictEqual(c.el.emptyState.style.display, '', 'empty state reshown');
      assert.strictEqual(c.el.generateBtn.disabled, false, 'generateBtn deliberately untouched by the shared reset (call sites own it)');
    }

    // ---- generate watchdog: queue-depth exemption while scan work is ahead ----
    // A generate dispatched behind an in-flight Pareto scan used to arm the
    // 6s window at post time; the queue wait plus one silent scan config blew
    // past it and terminated a HEALTHY worker mid-scan. While scan work
    // provably occupies the worker queue, the window borrows the scan
    // watchdog's own 12s liveness budget; drain signals restore 6s.
    {
      const prevWorker = globalThis.Worker;
      const realSetTO = globalThis.setTimeout, realClearTO = globalThis.clearTimeout;
      globalThis.Worker = class { postMessage() {} terminate() {} };
      const armed = []; let timerSeq = 0;
      globalThis.setTimeout = (fn, ms) => { armed.push(ms); return ++timerSeq; };
      globalThis.clearTimeout = () => {};
      try {
        const c = makeCtx();
        c.el = Object.assign(resultEl(), { scanProgress: stubEl(), loaderText: stubEl(), loaderBar: stubEl() });
        App.initWorker.call(c);
        const wk = c.worker;
        c.jobId = 1; c._scanSeq = 1;
        // a stale-seq scanProgress still proves scan work occupies the queue
        // (a cancelled scan grinds its current config to the end) — and must
        // not touch the scan watchdog (seq mismatch)
        wk.onmessage({ data: { type: 'scanProgress', done: 3, total: 15, seq: 99 } });
        assert.strictEqual(c._scanAhead, true, 'any scan reply marks scan work ahead of a pending generate');
        assert.deepStrictEqual(armed, [], 'nothing armed yet (no pending job)');
        // the generate lands behind the scan
        c._pendingJob = { imgData: { data: new Uint8ClampedArray(16) }, gridW: 2, gridH: 2, mode: 'basic', maxColors: 0, metric: 'de2000', stock: null };
        wk.onmessage({ data: { type: 'alive', phase: 'dither', seq: 99 } });
        assert.deepStrictEqual(armed, [12000], 'queued behind the scan: the 12s scan-liveness budget, not the idle-worker 6s');
        // the worker reaches OUR process job (a process reply proves the scan
        // queue drained — FIFO): back to the normal budget
        wk.onmessage({ data: { type: 'progress', p: 0.5, jobId: 1 } });
        assert.strictEqual(c._scanAhead, false, 'process progress proves the queue ahead drained');
        assert.deepStrictEqual(armed, [12000, 6000], 'normal 6s budget restored once the worker runs our kind of work');
        // scan work reported again (another scan beat): back to the exempt budget
        wk.onmessage({ data: { type: 'scanProgress', done: 4, total: 15, seq: 99 } });
        assert.deepStrictEqual(armed, [12000, 6000, 12000], 'scan work ahead again -> exempt budget again');
        // the watched scan completes: drain point re-arms the normal budget
        // for the still-pending generate
        wk.onmessage({ data: { type: 'scanDone', seq: 1 } });
        assert.strictEqual(c._scanAhead, false, 'scanDone drains the scan queue');
        assert.strictEqual(armed[armed.length - 1], 6000, 'drain point arms the normal 6s window for the queued generate');
        // a fresh worker starts with an empty queue
        App.initWorker.call(c);
        assert.strictEqual(c._scanAhead, false, 'respawned worker: queue-depth flag reset');
      } finally {
        if (prevWorker === undefined) { try { delete globalThis.Worker; } catch (e) { /* n/a */ } }
        else globalThis.Worker = prevWorker;
        globalThis.setTimeout = realSetTO; globalThis.clearTimeout = realClearTO;
      }
    }

    // ---- sync Pareto scan: palette-switch discard + completion-chain catch ----
    {
      const elScan = () => ({
        scanProgress: stubEl(), scanLegend: stubEl(), scanRec: stubEl(), scanApply: stubEl(),
        scanChart: { width: 0, height: 0, style: {}, getContext: () => ({ fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', setTransform() {}, fillRect() {}, strokeRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, arc() {}, fill() {}, stroke() {}, fillText() {} }) },
      });
      const tinyJobs = () => [{ src: { data: new Uint8ClampedArray(4) }, gridW: 1, gridH: 1, mode: 'basic', maxColors: 0, metric: 'oklab' }];
      const settle = () => new Promise(r => setTimeout(r, 40)); // real timers: one chunk turn per config

      // palette switch mid-scan: the sync path now runs the SAME discard gate
      // as the worker path (same predicate, same wording)
      {
        const c = makeCtx();
        c.worker = null; c._scanSeq = 1; c._palTok = 'mard|96|1';
        c.el = elScan();
        // _runScan captures the token at start; the switch lands while the
        // chunked run is still yielding between configs
        c._buildScanJobs = async () => { await Promise.resolve(); c._palTok = 'youken|408|1'; return tinyJobs(); };
        await App._runScan.call(c, 1);
        await settle();
        assert.strictEqual(c.el.scanProgress.textContent, '色板已切换，扫描结果已忽略，请重新扫描',
          'sync scan crossed a palette switch: discarded with the worker path\'s exact wording');
      }

      // a throw inside the completion chain surfaces on the panel instead of
      // stranding it on 正在扫描 with an unhandled rejection
      {
        let rejections = 0; const onRej = () => { rejections++; };
        process.on('unhandledRejection', onRej);
        const c = makeCtx();
        c.worker = null; c._scanSeq = 1; c._palTok = 'mard|96|1';
        c.el = elScan();
        c.el.scanChart.getContext = undefined; // poison: renderScanChart throws inside .then
        c._buildScanJobs = async () => tinyJobs();
        try {
          await App._runScan.call(c, 1);
          await settle();
          assert.ok(String(c.el.scanProgress.textContent).startsWith('扫描失败'),
            `completion-chain throw surfaced on the panel (got "${c.el.scanProgress.textContent}")`);
          assert.strictEqual(rejections, 0, 'no unhandled rejection escaped (the chain is caught)');
        } finally {
          process.off('unhandledRejection', onRej);
        }
      }

      // happy sync path still completes (the gate must not eat normal scans)
      {
        const c = makeCtx();
        c.worker = null; c._scanSeq = 1; c._palTok = 'mard|96|1';
        c.el = elScan();
        c._buildScanJobs = async () => tinyJobs();
        await App._runScan.call(c, 1);
        await settle();
        assert.ok(String(c.el.scanProgress.textContent).includes('扫描完成'), `sync scan completes (got "${c.el.scanProgress.textContent}")`);
      }
    }

    // ---- hoverTip mousemove: cached rect/width, coordinate dirty check ----
    // The old handler re-read getBoundingClientRect + offsetWidth on EVERY
    // move and wrote left/top afterwards — the writes dirty layout, so the
    // next move's reads forced a synchronous reflow at pointer frequency.
    {
      const prevScrollX = globalThis.scrollX;
      const wrapHandlers = {};
      let gbr = 0;
      const wrap = {
        addEventListener(ev, fn) { wrapHandlers[ev] = fn; },
        getBoundingClientRect() { gbr++; return { left: 10, top: 20, width: 800, height: 600 }; },
        classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      };
      const writes = { n: 0 };
      const tip = {
        hidden: false, offsetWidth: 120,
        style: {
          set left(v) { writes.n++; this._l = v; }, set top(v) { writes.n++; this._t = v; },
          get left() { return this._l; }, get top() { return this._t; },
        },
      };
      const c = makeCtx();
      c.el = { canvasWrap: wrap, hoverTip: tip, htName: { textContent: '色1' }, htCode: { textContent: 'A1' } };
      App.bindCanvasInteraction.call(c);
      const move = wrapHandlers.mousemove;
      try {
        assert.strictEqual(typeof move, 'function', 'mousemove handler bound');

        move({ clientX: 100, clientY: 100 });
        move({ clientX: 150, clientY: 120 });
        move({ clientX: 160, clientY: 130 });
        assert.strictEqual(gbr, 1, 'three moves, ONE layout read (rect+width cached; was 6 reads before)');
        assert.strictEqual(tip.style.left, '164px', 'position still tracks the pointer (min-clamped against the wrap edge)');
        assert.strictEqual(tip.style.top, '76px', 'top keeps the above-cursor offset');

        const writesBefore = writes.n;
        move({ clientX: 160, clientY: 130 }); // identical coordinates
        assert.strictEqual(writes.n, writesBefore, 'identical position: no style write at all');

        // page scroll moves the wrap's viewport-relative rect: cache invalidates
        globalThis.scrollX = 40;
        move({ clientX: 160, clientY: 130 });
        assert.strictEqual(gbr, 2, 'scroll counter change re-reads the rect (fresh clamping bounds)');

        // a different hovered bead changes the tip's content-sized width: the
        // text counters invalidate the width cache too
        c.el.htCode.textContent = 'B2';
        move({ clientX: 160, clientY: 130 });
        assert.strictEqual(gbr, 3, 'bead-text change re-reads (tip width is content-sized)');
      } finally {
        if (prevScrollX === undefined) { try { delete globalThis.scrollX; } catch (e) { /* n/a */ } }
        else globalThis.scrollX = prevScrollX;
      }
    }

    // ---- PHYS report panel: _renderPhysReport / _physBias / reset wiring ----
    // The forward-model report of the CURRENT result, surfaced in the
    // 物理正向模型 panel group: hides without a phys-built result, renders
    // preset/geometry/bias from _lastPhys + the live palette ctx (module
    // colorscience.setPalette installs it), survives a malformed report by
    // hiding (display layer only), memoizes the palette bias, and the shared
    // result-half teardown drops it with everything else.
    {
      const { setPalette } = require('../public/js/colorscience.js');
      const CMm = require('../public/js/colormath.js');
      const PHm = require('../public/js/physical.js');
      const ENTRIES = PAL.map(e => ({ hex: e.hex }));
      setPalette(ENTRIES); // the module-level ctx() _renderPhysReport reads
      const REP = { preset: 'ironed', bead: 0.98, hole: 0.34, holeK: 0.42, plate: '#8a8078', kc: 0.7016, kp: 0.2457 };

      // null report → hidden + cleared (a flat re-gen must not keep stale numbers)
      const c = makeCtx();
      c.el = { physReport: stubEl() };
      c.el.physReport.hidden = false; c.el.physReport.innerHTML = 'stale';
      c._lastPhys = null;
      App._renderPhysReport.call(c);
      assert.strictEqual(c.el.physReport.hidden, true, 'no phys report → panel hidden');
      assert.strictEqual(c.el.physReport.innerHTML, '', 'stale content cleared');

      // real report → visible, preset label + geometry + bias + pairs
      c._lastPhys = Object.assign({}, REP);
      App._renderPhysReport.call(c);
      assert.strictEqual(c.el.physReport.hidden, false, 'phys-built result → panel visible');
      const html = c.el.physReport.innerHTML;
      assert.ok(html.includes('熨烫成品'), 'preset label rendered');
      assert.ok(html.includes('kc 0.702'), 'kc from the report geometry (fractions re-derived, not trusted)');
      assert.ok(html.includes('ΔE2000'), 'medium-bias line rendered');
      assert.ok((html.match(/pr-pair/g) || []).length >= 3, 'catalog→effective swatch pairs rendered');
      // the bias number is PH.biasOf of the installed palette — one truth
      // shared with bench-physical (not a re-implementation in the UI)
      const bias = PHm.biasOf(CMm.buildPaletteCtx(ENTRIES), PHm.params(REP));
      assert.ok(html.includes(bias.de.toFixed(2)), `panel bias equals PH.biasOf (${bias.de.toFixed(2)})`);
      assert.ok(html.includes(String(ENTRIES.length)), 'palette size in the bias line');

      // malformed report → hidden, no throw (adoption of the grid is never
      // hostage to the display layer)
      c._lastPhys = { preset: 'bogus' };
      App._renderPhysReport.call(c);
      assert.strictEqual(c.el.physReport.hidden, true, 'malformed report hides the panel instead of throwing');

      // _physBias memoization: same (palette token, digest) serves the cached
      // object; a token change recomputes
      const c2 = makeCtx();
      c2._palTok = 'mard|96|1';
      const pp = PHm.params({});
      const a = App._physBias.call(c2, pp);
      assert.strictEqual(App._physBias.call(c2, pp), a, 'bias memoized per (token, digest)');
      c2._palTok = 'mard|208|1';
      const d = App._physBias.call(c2, pp);
      assert.notStrictEqual(d, a, 'palette change recomputes the bias');
      assert.strictEqual(d.n, a.n, 'same installed palette → same size (fresh numbers, same shape)');

      // _resetResultState drops the report with the rest of the result half
      const c3 = makeCtx();
      c3.el = Object.assign(resultEl(), {
        heatBtn: stubEl(), canvasWrap: stubEl(), emptyState: { style: {} },
        gridPill: stubEl(), colorPill: stubEl(), beadPill: stubEl(), boardPill: stubEl(),
        paletteList: stubEl(), simplifyBox: stubEl(), statScore: stubEl(), qualityHint: stubEl(),
        statColors: stubEl(), statBeads: stubEl(), physReport: stubEl(),
      });
      c3._lastPhys = Object.assign({}, REP);
      App._resetResultState.call(c3);
      assert.strictEqual(c3._lastPhys, null, 'reset drops _lastPhys');
      assert.strictEqual(c3.el.physReport.hidden, true, 'reset hides the report panel');

      // applyResult wiring: a phys result shows the panel, a flat re-gen hides it
      const c4 = makeCtx();
      c4.el = Object.assign(resultEl(), { physReport: stubEl() });
      c4._palTok = 'mard|96|1';
      App.applyResult.call(c4, { result: new Int32Array(4).fill(0), gridW: 2, gridH: 2, phys: Object.assign({}, REP) });
      assert.strictEqual(c4.el.physReport.hidden, false, 'applyResult renders the landing phys report');
      assert.ok(c4.el.physReport.innerHTML.includes('成品空间报告'), 'panel content built on adoption');
      App.applyResult.call(c4, { result: new Int32Array(4).fill(0), gridW: 2, gridH: 2 });
      assert.strictEqual(c4.el.physReport.hidden, true, 'a non-phys re-gen hides it');
    }

    // ---- CAL: photometric calibration wiring (round 29) ----
    // _physOpt upgrades the boolean toggle to the measured pair, the advisor
    // palette follows, the report panel renders the MEASURED branch (fit
    // residuals only while the live calibration matches the report), the
    // calibration card walks its fit→apply→active states, and a full
    // synthetic photo lands end-to-end (photo → fit → state.calib).
    {
      const { setPalette } = require('../public/js/colorscience.js');
      const CMm = require('../public/js/colormath.js');
      const PHm = require('../public/js/physical.js');
      const CALm = require('../public/js/calibrate.js');
      const ENTRIES = PAL.map(e => ({ hex: e.hex }));
      setPalette(ENTRIES);
      const KC = 0.62, ADD = '#52514f';

      // _physOpt / _physParams: the single dispatch truth
      const d = makeCtx();
      d.state.phys = false;
      assert.strictEqual(App._physOpt.call(d), undefined, 'phys off → no phys option');
      d.state.phys = true;
      assert.strictEqual(App._physOpt.call(d), true, 'phys on, no calibration → boolean (default preset)');
      d.state.calib = { kc: KC, add: ADD };
      assert.deepStrictEqual(App._physOpt.call(d), { measured: { kc: KC, add: ADD } }, 'calibration upgrades the option to the measured pair');
      assert.strictEqual(PHm.digest(App._physParams.call(d)), 'measured:' + KC + ',' + ADD, '_physParams carries the measured pair');
      d.state.calib = null;
      assert.ok(PHm.digest(App._physParams.call(d)).startsWith('ironed:'), '_physParams falls back to the nominal preset');

      // _advPal: judged in the CALIBRATED artwork space (generator and scorer
      // must never disagree about which space is live)
      const a = makeCtx();
      a.state.phys = true; a.state.calib = { kc: KC, add: ADD }; a._palTok = 'mard|96|1';
      const adv = App._advPal.call(a);
      const want = PHm.effectiveCtx(CMm.buildPaletteCtx(ENTRIES), PHm.params({ measured: { kc: KC, add: ADD } }));
      assert.deepStrictEqual(Array.from(adv.LAB), Array.from(want.LAB), 'advisor palette = effectiveCtx(measured)');
      assert.strictEqual(App._advPal.call(a), adv, 'memoized per (token, digest) — calibrated included');

      // report panel: measured branch
      const r = makeCtx();
      r.el = { physReport: stubEl() };
      r._palTok = 'mard|96|1';
      r._lastPhys = { preset: 'ironed', bead: 0.98, hole: 0.34, holeK: 0.42, plate: '#8a8078', kc: 0.7, kp: 0.25, measured: { kc: KC, add: ADD } };
      r.state.calib = { kc: KC, add: ADD, meta: { residDE: 0.31, nullDE: 8.9, r2: 0.999, n: 16, R: 0.85, at: 1 } };
      App._renderPhysReport.call(r);
      assert.strictEqual(r.el.physReport.hidden, false, 'measured report renders');
      assert.ok(r.el.physReport.innerHTML.includes('已标定（实测）'), 'measured badge');
      assert.ok(r.el.physReport.innerHTML.includes('0.31') && r.el.physReport.innerHTML.includes('8.9'), 'fit + flat residuals surfaced while the live calibration matches');
      r.state.calib = null;
      App._renderPhysReport.call(r);
      assert.ok(r.el.physReport.innerHTML.includes('已标定（实测）'), 'badge survives without local meta');
      assert.ok(!r.el.physReport.innerHTML.includes('r²'), 'no stale residual line without matching meta');
      r._lastPhys.measured = { kc: 0.9, add: 'nothex' };
      App._renderPhysReport.call(r);
      assert.strictEqual(r.el.physReport.hidden, true, 'malformed measured pair hides the panel');

      // calibration card: fit → apply → active → clear state machine
      const k = makeCtx();
      const kEl = { calibBox: stubEl(), calibOut: stubEl(), calibApplyRow: stubEl(), calibActiveRow: stubEl(), calibRef: { value: '0.85' } };
      k.el = kEl; k.state.phys = true;
      App._renderCalibOut.call(k);
      assert.strictEqual(kEl.calibBox.hidden, false, 'card visible while phys is on');
      assert.strictEqual(kEl.calibOut.hidden, true, 'nothing to show yet');
      assert.strictEqual(kEl.calibApplyRow.hidden, true, 'no fit → no apply row');
      k.state.phys = false;
      App._renderCalibOut.call(k);
      assert.strictEqual(kEl.calibBox.hidden, true, 'card hidden while phys is off');
      k.state.phys = true;
      k._calibFit = { kc: KC, addHex: ADD, add: [0.08, 0.08, 0.075], residDE: 0.4, nullDE: 9.1, r2: 0.999, n: 16, rot: 1, R: 0.85, at: 1 };
      App._renderCalibOut.call(k);
      assert.strictEqual(kEl.calibOut.hidden, false, 'fit readout shown');
      assert.ok(kEl.calibOut.innerHTML.includes('kc ' + KC.toFixed(3)), 'kc in readout');
      assert.ok(kEl.calibOut.innerHTML.includes('9.1') && kEl.calibOut.innerHTML.includes('旋转 90°'), 'flat residual + rotation surfaced');
      assert.strictEqual(kEl.calibApplyRow.hidden, false, 'apply row visible with a fit');
      assert.strictEqual(kEl.calibActiveRow.hidden, true, 'not yet active');
      let saved = 0; k.saveSettings = () => { saved++; };
      App._applyCalib.call(k);
      assert.strictEqual(k.state.calib.kc, KC, 'apply stores the measured kc');
      assert.strictEqual(k.state.calib.add, ADD, 'apply stores the additive hex');
      assert.strictEqual(k.state.calib.meta.residDE, 0.4, 'fit diagnostics travel into the state');
      assert.strictEqual(saved, 1, 'apply persists');
      assert.strictEqual(k._calibFit, null, 'fit consumed');
      assert.strictEqual(kEl.calibActiveRow.hidden, false, 'active row visible after apply');
      App._clearCalib.call(k);
      assert.strictEqual(k.state.calib, null, 'clear drops the calibration');
      assert.strictEqual(kEl.calibActiveRow.hidden, true, 'active row hidden after clear');
      assert.strictEqual(saved, 2, 'clear persists');

      // swatch generation: emitted through applyResult (export/print/BOM all
      // serve it), border ring = darkest, palette token stamped for the photo fit
      const g = makeCtx();
      let adopted = null;
      g.applyResult = m => { adopted = m; };
      g.el = kEl; g.state.phys = true; g._palTok = 'mard|96|1';
      App._genCalibSwatch.call(g);
      assert.ok(adopted && adopted.result instanceof Int32Array, 'swatch adopted as a result');
      assert.strictEqual(adopted.gridW, adopted.gridH, 'square swatch');
      assert.strictEqual(adopted.phys, null, 'the swatch itself is NOT a phys-built result');
      assert.strictEqual(g._calibSwatch.tok, 'mard|96|1', 'swatch bound to the palette token');
      const size = g._calibSwatch.size, full = g._calibSwatch.full;
      for (let rr = 0; rr < full; rr++) for (let cc = 0; cc < full; cc++) {
        const border = rr === 0 || cc === 0 || rr === full - 1 || cc === full - 1;
        const lab = adopted.result[rr * full + cc];
        if (border) assert.strictEqual(lab, g._calibSwatch.ring, 'border cell is the ring color');
        else assert.strictEqual(lab, g._calibSwatch.labels[(rr - 1) * size + (cc - 1)], 'inner cell matches the stored label order');
      }

      // end-to-end photo fit on the REAL module: synthetic swatch photo →
      // _runCalibFit → _calibFit recovered → apply → state.calib
      const sw = CALm.swatchLabels(CMm.buildPaletteCtx(ENTRIES));
      const cell = 12, margin = 8, Wpx = margin * 2 + sw.full * cell, Hpx = Wpx;
      const photo = new Uint8ClampedArray(Wpx * Hpx * 4);
      const Wb = [1.08, 1, 0.9], R = 0.85;
      const q = v => Math.max(0, Math.min(255, Math.round(CMm.linearToSrgb255(v))));
      const put = (x, y, lin) => { const i = (y * Wpx + x) * 4; photo[i] = q(lin[0]); photo[i + 1] = q(lin[1]); photo[i + 2] = q(lin[2]); photo[i + 3] = 255; };
      const palLin = CMm.buildPaletteCtx(ENTRIES).LIN;
      for (let y = 0; y < Hpx; y++) for (let x = 0; x < Wpx; x++) put(x, y, [Wb[0] * R, Wb[1] * R, Wb[2] * R]);
      for (let rr = 0; rr < sw.full; rr++) for (let cc = 0; cc < sw.full; cc++) {
        const lab = rr === 0 || cc === 0 || rr === sw.full - 1 || cc === sw.full - 1 ? sw.ring : sw.labels[(rr - 1) * sw.size + (cc - 1)];
        const lin = palLin[lab];
        for (let y = margin + rr * cell; y < margin + (rr + 1) * cell; y++) for (let x = margin + cc * cell; x < margin + (cc + 1) * cell; x++)
          put(x, y, [Wb[0] * (KC * lin[0] + 0.08), Wb[1] * (KC * lin[1] + 0.078), Wb[2] * (KC * lin[2] + 0.074)]);
      }
      const e = makeCtx();
      e.el = kEl; e.state.phys = true; e._palTok = 'mard|96|1';
      e._calibSwatch = { labels: Array.from(sw.labels), size: sw.size, ring: sw.ring, full: sw.full, tok: 'mard|96|1' };
      App._runCalibFit.call(e, photo, Wpx, Hpx);
      assert.ok(e._calibFit, 'photo fit landed');
      assert.ok(Math.abs(e._calibFit.kc - KC) < 0.02, 'recovered kc ≈ truth, got ' + (e._calibFit && e._calibFit.kc));
      assert.ok(e._calibFit.nullDE > 5, 'flat residual reported (the medium bias the calibration removes)');
      // stale swatch guard: a palette switch between ① and ④ rejects loudly
      e._palTok = 'youken|408|1';
      App._runCalibFit.call(e, photo, Wpx, Hpx);
      assert.ok(e.toasts.some(t => String(t).includes('失效')), 'palette switch invalidates the swatch loudly');

      // ---- round 30: PROFILE mode wiring ----
      // _physOpt/_physParams carry the per table in 'per' mode; the stale-tok
      // guard falls back to the nominal preset LOUDLY (a per table is
      // index-aligned and cannot survive a palette switch)
      const PER = [];
      for (let i = 0; i < 96; i++) for (let c = 0; c < 3; c++) PER.push(Math.round((KC * CMm.buildPaletteCtx(ENTRIES).LIN[i][c] + 0.05) * 1e4) / 1e4);
      const pv = makeCtx();
      pv.state.phys = true; pv._palTok = 'mard|96|1';
      pv.state.calib = { mode: 'per', kc: KC, add: ADD, per: PER, meta: { residDE: 0.3, nullDE: 8.5, r2: 0.999, n: 100, R: 0.85, at: 1, gamma: 1.01, fieldOk: true, fieldRange: 0.12, perMeanDE: 1.9, perMaxDE: 3.3, perN: 96, tok: 'mard|96|1' } };
      const optPer = App._physOpt.call(pv);
      assert.strictEqual(optPer.measured.per.length, 288, '_physOpt carries the per table');
      assert.strictEqual(optPer.measured.kc, KC, 'affine null travels alongside');
      assert.ok(PHm.digest(App._physParams.call(pv)).startsWith('measured-per:'), 'per-mode params digest');
      // affine mode: NO per key (round-29 shape preserved exactly)
      pv.state.calib = { mode: 'affine', kc: KC, add: ADD, meta: { tok: 'mard|96|1' } };
      assert.deepStrictEqual(App._physOpt.call(pv), { measured: { kc: KC, add: ADD } }, 'affine calibration keeps the round-29 option shape');
      // stale token: per table must NOT be applied after a palette switch
      pv.state.calib = { mode: 'per', kc: KC, add: ADD, per: PER, meta: { tok: 'mard|96|0' } };
      assert.strictEqual(App._physOpt.call(pv), true, 'stale calibration falls back to the nominal preset');
      assert.ok(pv.toasts.some(t => String(t).includes('回退标称')), 'the fallback is announced, not silent');
      assert.ok(PHm.digest(App._physParams.call(pv)).startsWith('ironed:'), 'scorer and generator agree on the fallback');
      let warns = pv.toasts.length;
      App._physOpt.call(pv);
      assert.strictEqual(pv.toasts.length, warns, 'stale warning fires once, not per dispatch');
      // token match: no fallback
      pv.state.calib.meta.tok = 'mard|96|1';
      assert.ok(App._physOpt.call(pv).measured, 'matching token keeps the measured mode');

      // _advPal in per mode: bit-exact vs effectiveCtx(measured-with-per)
      const a2 = makeCtx();
      a2.state.phys = true; a2._palTok = 'mard|96|1';
      a2.state.calib = { mode: 'per', kc: KC, add: ADD, per: PER, meta: { tok: 'mard|96|1' } };
      const adv2 = App._advPal.call(a2);
      const want2 = PHm.effectiveCtx(CMm.buildPaletteCtx(ENTRIES), PHm.params({ measured: { kc: KC, add: ADD, per: PER } }));
      assert.deepStrictEqual(Array.from(adv2.LAB), Array.from(want2.LAB), 'advisor palette = effectiveCtx(per)');
      for (let i = 0; i < 96; i++)
        assert.ok(adv2.LIN[i][0] === PER[i * 3] && adv2.LIN[i][1] === PER[i * 3 + 1] && adv2.LIN[i][2] === PER[i * 3 + 2],
          'advisor LIN[i] is the measured triple verbatim at ' + i);

      // report panel: per branch with a live matching calibration
      const rp = makeCtx();
      rp.el = { physReport: stubEl() };
      rp._palTok = 'mard|96|1';
      rp._lastPhys = { preset: 'ironed', bead: 0.98, hole: 0.34, holeK: 0.42, plate: '#8a8078', kc: 0.7, kp: 0.25,
        measured: { kc: KC, add: ADD, mode: 'per', perN: 96 } };
      rp.state.calib = { mode: 'per', kc: KC, add: ADD, per: PER, meta: { residDE: 0.3, nullDE: 8.5, r2: 0.999, n: 100, R: 0.85, at: 1, gamma: 1.012, fieldOk: true, fieldRange: 0.12, perMeanDE: 1.9, perMaxDE: 3.3, perN: 96, tok: 'mard|96|1' } };
      App._renderPhysReport.call(rp);
      assert.strictEqual(rp.el.physReport.hidden, false, 'per report renders');
      assert.ok(rp.el.physReport.innerHTML.includes('全色实测（逐色 96 色）'), 'per badge with perN');
      assert.ok(rp.el.physReport.innerHTML.includes('逐色实测表'), 'per model line');
      assert.ok(rp.el.physReport.innerHTML.includes('1.9') && rp.el.physReport.innerHTML.includes('3.3'), 'per-vs-affine spread surfaced');
      assert.ok(rp.el.physReport.innerHTML.includes('γ̂ 1.012'), 'tone response surfaced');
      // a per report WITHOUT the live table (stale/cleared) degrades to the
      // affine-null view, never crashes
      rp.state.calib = null;
      App._renderPhysReport.call(rp);
      assert.strictEqual(rp.el.physReport.hidden, false, 'per report without live table still renders');
      assert.ok(!rp.el.physReport.innerHTML.includes('逐色实测表'), 'per-specific line hidden without the live table');

      // chart-mode radios drive _genCalibSwatch; the info line is computed
      const cg = makeCtx();
      let adopted2 = null;
      cg.applyResult = m => { adopted2 = m; };
      cg.el = { calibBox: stubEl(), calibOut: stubEl(), calibApplyRow: stubEl(), calibActiveRow: stubEl(),
        calibChartRow: stubEl(), calibChartFull: stubEl(), calibChartQuick: stubEl(), calibChartInfo: stubEl() };
      cg.state.phys = true; cg._palTok = 'mard|96|1'; cg.saveSettings = () => {};
      cg.state.calibChart = 'quick';
      App._genCalibSwatch.call(cg);
      assert.strictEqual(cg._calibSwatch.size, 6, 'quick mode → 6×6 representative swatch');
      assert.strictEqual(adopted2.gridW, 8, 'quick chart adopted as an 8×8 result');
      assert.strictEqual(new Set(cg._calibSwatch.labels).size < 96, true, 'quick swatch does not cover the palette');
      cg.state.calibChart = 'full';
      App._genCalibSwatch.call(cg);
      assert.strictEqual(cg._calibSwatch.size, 10, 'full mode → ⌈√96⌉ = 10 inner');
      assert.strictEqual(adopted2.gridW, 12, 'full chart adopted as a 12×12 result');
      assert.strictEqual(new Set(cg._calibSwatch.labels).size, 96, 'full chart covers every palette color');
      App._renderCalibState.call(cg);
      assert.ok(String(cg.el.calibChartInfo.textContent).includes('全色图 12×12'), 'chart info line computed');
      assert.strictEqual(cg.el.calibChartFull.checked, true, 'radio reflects state');
      cg.state.calibChart = 'quick';
      App._renderCalibState.call(cg);
      assert.strictEqual(cg.el.calibChartQuick.checked, true, 'radio follows the state');

      // persistence round-trip: save → load keeps the per table EXACT and
      // drops a corrupted per loudly (affine pair survives, per does not)
      const rt = makeCtx();
      rt.el = { calibBox: stubEl(), calibOut: stubEl(), calibApplyRow: stubEl(), calibActiveRow: stubEl(),
        cellSize: stubEl(), toggleGrid: stubEl(), toggleRuler: stubEl(), toggleBoard: stubEl(), toggleReal: stubEl(),
        beadSize: stubEl(), conv: stubEl() };
      rt.state.phys = true; rt._palTok = 'mard|96|1';
      const store = {};
      const prevLS2 = globalThis.localStorage;
      globalThis.localStorage = {
        getItem: k => (k in store ? store[k] : null),
        setItem: (k, v) => { store[k] = String(v); },
        removeItem: k => { delete store[k]; },
      };
      try {
        rt.saveSettings = () => App.saveSettings.call(rt); // the harness stub is a no-op
        rt.state.calib = { mode: 'per', kc: KC, add: ADD, per: PER, meta: { residDE: 0.3, nullDE: 8.5, r2: 0.999, n: 100, R: 0.85, at: 1, gamma: 1.01, perMeanDE: 1.2, perMaxDE: 2.5, perN: 96, fieldOk: true, fieldRange: 0.1, tok: 'mard|96|1' } };
        rt.state.calibChart = 'full';
        rt.saveSettings();
        const raw = JSON.parse(store['beadify:settings:v3']);
        assert.strictEqual(raw.calib.mode, 'per', 'mode persisted');
        assert.strictEqual(raw.calib.per.length, 288, 'per table persisted');
        rt.state.calib = null;
        rt.loadSettings();
        assert.strictEqual(rt.state.calib.mode, 'per', 'mode restored');
        assert.deepStrictEqual(rt.state.calib.per, PER, 'per table restored EXACTLY (bit-identical JSON numbers)');
        assert.strictEqual(rt.state.calib.meta.gamma, 1.01, 'γ̂ travels through persistence');
        assert.strictEqual(rt.state.calibChart, 'full', 'chart mode persisted');
        // corrupted per: validation drops per but keeps the affine fallback? —
        // NO: a corrupted table means the calibration record itself cannot be
        // trusted for per mode; the pair remains valid (affine mode)
        const raw2 = JSON.parse(store['beadify:settings:v3']);
        raw2.calib.per = [0.1, -2, 0.3, 0, 0, 0, 0, 0, 0];
        store['beadify:settings:v3'] = JSON.stringify(raw2);
        rt.state.calib = null;
        rt.loadSettings();
        assert.strictEqual(rt.state.calib.mode, 'affine', 'corrupt per degrades to the affine pair');
        assert.strictEqual(rt.state.calib.per, null, 'corrupt per table dropped');
        // legacy round-29 record (no mode/per): loads as affine verbatim
        const raw3 = JSON.parse(store['beadify:settings:v3']);
        delete raw3.calib.mode; delete raw3.calib.per;
        store['beadify:settings:v3'] = JSON.stringify(raw3);
        rt.state.calib = null;
        rt.loadSettings();
        assert.strictEqual(rt.state.calib.mode, 'affine', 'legacy round-29 calibration loads');
        assert.strictEqual(rt.state.calib.kc, KC, 'legacy kc kept');
      } finally { globalThis.localStorage = prevLS2; }

      // ---- VIS: the CSF observer panel (round 31) ----
      // _renderVis shows/hides with phys, always renders the critical-
      // distance table for the live pitch, computes this pattern's
      // CSF-weighted error when result+srcGrid exist, and picks the honest
      // verdict band for the selected distance. Persisted distance/pitch
      // restore through loadSettings; the panel judges via _advPal (the
      // advisor's space — effective when phys is on).
      {
        const OBm = require('../public/js/observer.js');
        const vEl = { visBox: stubEl(), visOut: stubEl(), visDist: stubEl(), visPitch: stubEl() };
        const mkVis = () => {
          const c = makeCtx();
          c.el = vEl; c.state.phys = true; c._palTok = 'mard|96|1';
          return c;
        };
        const v1 = mkVis();
        App._renderVis.call(v1);
        assert.strictEqual(vEl.visBox.hidden, false, 'VIS card visible while phys on');
        assert.ok(vEl.visOut.innerHTML.includes('混色临界'), 'critical-distance table rendered');
        assert.ok(vEl.visOut.innerHTML.includes('4.62 m'), '5 mm R–G critical distance quoted (alternation)');
        assert.ok(vEl.visOut.innerHTML.includes('2.40 m') === false, '5 mm pitch default (not mini)');
        v1.state.phys = false;
        App._renderVis.call(v1);
        assert.strictEqual(vEl.visBox.hidden, true, 'VIS card hidden while phys off');
        v1.state.phys = true;
        // pitch switch → mini distances
        v1.state.visPitch = 2.6;
        App._renderVis.call(v1);
        assert.ok(vEl.visOut.innerHTML.includes('2.40 m'), 'mini 2.6 mm R–G critical distance quoted');
        v1.state.visPitch = 5;
        // with a result + source grid: the pattern line + verdict bands
        const W = 8, H = 8;
        const src = new Uint8ClampedArray(W * H * 4);
        for (let i = 0; i < W * H; i++) { src[i * 4] = 180; src[i * 4 + 1] = 90; src[i * 4 + 2] = 40; src[i * 4 + 3] = 255; }
        const res = new Int32Array(W * H).fill(3);
        const a2 = makeCtx();
        a2.el = vEl; a2.state.phys = true; a2._palTok = 'mard|96|1';
        a2._srcGrid = src; a2.state.result = res; a2.state.gridW = W; a2.state.gridH = H;
        a2.state.visDist = 300;
        App._renderVis.call(a2);
        assert.ok(vEl.visOut.innerHTML.includes('本图加权误差'), 'pattern error line rendered');
        assert.ok(vEl.visOut.innerHTML.includes('近距离展示建议'), 'close-distance verdict (below half-blend)');
        a2.state.visDist = 2300;
        App._renderVis.call(a2);
        assert.ok(vEl.visOut.innerHTML.includes('亮度颗粒在此距离反而最显'), 'intermediate-band verdict');
        a2.state.visDist = 6500;
        App._renderVis.call(a2);
        assert.ok(vEl.visOut.innerHTML.includes('已越过红绿混色临界'), 'beyond-critical verdict (6.5 m > 4.62 m for 5 mm)');
        // the numbers themselves come from the REAL module (observer.js) —
        // cross-check one against a direct call
        const direct = OBm.visibility(OBm.errorFieldOf(res, App._advPal.call(a2).LIN, src, W, H), W, H, { pitch: 5, dist: 6500 });
        assert.ok(vEl.visOut.innerHTML.includes((direct.rg.vrms * 1e3).toFixed(1)), 'pattern line = observer.js value');
        // selector state syncs into the els (a settings load path)
        a2.state.visDist = 1500;
        App._renderVis.call(a2);
        assert.strictEqual(vEl.visDist.value, '1500', 'distance select synced from state');
        assert.strictEqual(vEl.visPitch.value, '5', 'pitch select synced from state');
        // malformed runtime state hides lines, never throws
        a2.state.result = null;
        App._renderVis.call(a2);
        assert.ok(vEl.visOut.innerHTML.includes('混色临界'), 'geometry lines survive without a result');
        // persistence: save → load round-trip of distance/pitch
        const vstore = {};
        const prevLS3 = globalThis.localStorage;
        globalThis.localStorage = {
          getItem: k => (k in vstore ? vstore[k] : null),
          setItem: (k, v) => { vstore[k] = String(v); },
          removeItem: k => { delete vstore[k]; },
        };
        try {
          const vp = makeCtx();
          vp.el = Object.assign({}, vEl, { cellSize: stubEl(), toggleGrid: stubEl(), toggleRuler: stubEl(), toggleBoard: stubEl(), toggleReal: stubEl(), beadSize: stubEl(), conv: stubEl() });
          vp.saveSettings = () => App.saveSettings.call(vp);
          vp.state.visDist = 2300; vp.state.visPitch = 2.6;
          vp.saveSettings();
          const raw = JSON.parse(vstore['beadify:settings:v3']);
          assert.strictEqual(raw.visDist, 2300, 'distance persisted');
          assert.strictEqual(raw.visPitch, 2.6, 'pitch persisted');
          vp.state.visDist = 300; vp.state.visPitch = 5;
          vp.loadSettings();
          assert.strictEqual(vp.state.visDist, 2300, 'distance restored');
          assert.strictEqual(vp.state.visPitch, 2.6, 'pitch restored');
          // out-of-set values are rejected on load — the prior valid values stay
          const bad = JSON.parse(vstore['beadify:settings:v3']);
          bad.visDist = 777; bad.visPitch = 3.7;
          vstore['beadify:settings:v3'] = JSON.stringify(bad);
          vp.loadSettings();
          assert.strictEqual(vp.state.visDist, 2300, 'invalid distance rejected (kept prior valid)');
          assert.strictEqual(vp.state.visPitch, 2.6, 'invalid pitch rejected (kept prior valid)');
        } finally { globalThis.localStorage = prevLS3; }
      }

      // ---- VDS: the viewing-distance solver rides the VIS geometry (round 32) ----
      // _vdsOpt is the single source of the solver's geometry: off → undefined
      // (pipeline bit-identical), on → the VIS panel's LIVE pitch/dist so the
      // generator descends exactly the energy the card judges with. The VIS
      // panel then reports the refine outcome from _lastVds.
      {
        const vEl = { visBox: stubEl(), visOut: stubEl(), visDist: stubEl(), visPitch: stubEl() };
        const mkVds = () => {
          const c = makeCtx();
          c.el = Object.assign({}, vEl); c.state.phys = true; c._palTok = 'mard|96|1';
          return c;
        };
        const v = mkVds();
        assert.strictEqual(App._vdsOpt.call(v), undefined, 'vds off → undefined (default pipeline untouched)');
        v.state.vds = true;
        assert.deepStrictEqual(App._vdsOpt.call(v), { pitch: 5, dist: 1000, rounds: 2 }, 'vds on → VIS defaults (5 mm @ 1 m, 2 rounds)');
        v.state.visDist = 2300; v.state.visPitch = 2.6;
        assert.deepStrictEqual(App._vdsOpt.call(v), { pitch: 2.6, dist: 2300, rounds: 2 }, 'geometry follows the LIVE VIS selection');
        // the VIS card reports a landed refine (and stays silent without one)
        const W = 8, H = 8;
        const src = new Uint8ClampedArray(W * H * 4);
        for (let i = 0; i < W * H; i++) { src[i * 4] = 180; src[i * 4 + 1] = 90; src[i * 4 + 2] = 40; src[i * 4 + 3] = 255; }
        v.state.result = new Int32Array(W * H).fill(3);
        v.state.gridW = W; v.state.gridH = H; v._srcGrid = src;
        v.state.visDist = 1000; v.state.visPitch = 5;
        v._lastVds = null;
        App._renderVis.call(v);
        assert.ok(!vEl.visOut.innerHTML.includes('观视距离精修已生效'), 'no refine line without a VDS result');
        v._lastVds = { swaps: 214, before: 0.5, after: 0.125 };
        App._renderVis.call(v);
        assert.ok(vEl.visOut.innerHTML.includes('观视距离精修已生效'), 'refine line rendered');
        assert.ok(vEl.visOut.innerHTML.includes('214 次换珠'), 'swap count quoted');
        assert.ok(vEl.visOut.innerHTML.includes('−75.0%'), 'energy cut quoted (before>0 guard)');
        // degenerate refine (before=0 → a perfect seed) does not divide by zero
        v._lastVds = { swaps: 0, before: 0, after: 0 };
        App._renderVis.call(v);
        assert.ok(!vEl.visOut.innerHTML.includes('NaN'), 'zero-energy seed renders no NaN');
        // persistence round-trip of the toggle
        const vstore = {};
        const prevLS4 = globalThis.localStorage;
        globalThis.localStorage = {
          getItem: k => (k in vstore ? vstore[k] : null),
          setItem: (k, vv) => { vstore[k] = String(vv); },
          removeItem: k => { delete vstore[k]; },
        };
        try {
          const vp = makeCtx();
          vp.el = Object.assign({}, vEl, { cellSize: stubEl(), toggleGrid: stubEl(), toggleRuler: stubEl(), toggleBoard: stubEl(), toggleReal: stubEl(), beadSize: stubEl(), conv: stubEl() });
          vp.saveSettings = () => App.saveSettings.call(vp);
          vp.state.vds = true;
          vp.saveSettings();
          assert.strictEqual(JSON.parse(vstore['beadify:settings:v3']).vds, true, 'vds persisted');
          vp.state.vds = false;
          vp.loadSettings();
          assert.strictEqual(vp.state.vds, true, 'vds restored');
        } finally { globalThis.localStorage = prevLS4; }
      }
    }

    console.log('   ui app: source cap / dirty flag + pal token stamp / clearImage invalidation / shared reset / snapshot stamp / replace stale-guard / pills / aria / quiet toast / shortcut focus gate / watchdog queue exemption / sync-scan gates / hover-tip cache / hidden-tab dispatch / queued-regen discard / phys report panel / calibration card (fit→apply→active, photo end-to-end) / VDS 几何跟随+生效行+持久化');
  } finally {
    globalThis.document = prevDoc; globalThis.localStorage = prevLS; globalThis.window = prevWin;
    globalThis.requestAnimationFrame = prevRAF;
    if (prevNav === undefined) { try { delete globalThis.navigator; } catch (e) { /* getter-only */ } }
    if (prevAddEL === undefined) { try { delete globalThis.addEventListener; } catch (e) { /* n/a */ } }
  }
})().catch(e => { console.error(e); process.exit(1); });
