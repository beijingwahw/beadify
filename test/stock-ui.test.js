'use strict';
/* Stock overlay UI behaviors that need a DOM-ish tree (P2 round):
   - P2-5 filter fast path: a PURE filter change (filter text / 只看未录入)
     toggles `hidden` on the EXISTING cells/groups instead of rebuilding the
     grid (rebuild counter must not move); data edits and brand switches
     still take the full rebuild.
   - P2-3 focus continuity: after a 只看未录入 re-render hides the committed
     row, focus moves to the nearest SURVIVING .stk-input in the same group
     (next by data-code order, then previous; whole group done -> the grid
     container).
   - P2-1 export toast counts entered colors, not the CSV header row.
   - P2-2 step buttons keep their aria-label but are no longer tabindex="-1".
   - P2-4 profiles load through the safe JSON funnel and a corrupt snapshot
     (string/array value) is rejected with a toast, never written to stock.
   - P2-8 closeStock behind a pending job: the regen is DEFERRED (flagged),
     then fired by stockResultRefresh() on the next result adoption with the
     FRESH stock; without the flag the hook is a no-op, and the flag clears
     on firing so an adoption can never re-arm a regen loop.
   - P3 round: rendered CONTENT assertions (head/cell innerHTML carry the
     real code/hex/value/placeholder strings, all esc()ed — a hostile stored
     value never lands raw), the tabindex check matches the attribute form,
     a quota-blocked localStorage fails VISIBLY (toast, never success copy),
     and quantities converge to finite integers at the input boundary
     (1e999 / 400-nine) while loadStockData preserves stored entries. */
const assert = require('node:assert');

// ---- minimal DOM stub ------------------------------------------------------
// supports exactly what app-stock.js does: appendChild trees, dataset,
// classList, hidden, innerHTML as a plain string (NOT parsed — tests that
// need real children build them with createElement) and a selector engine
// for '.cls' / '.cls[attr="v"]' / 'tag.cls'.
function matchesSel(el, sel) {
  const m = sel.match(/^([a-z]*)\.([a-z0-9-]+)((?:\[[^\]]+\])*)$/i);
  if (!m) return false;
  const [, tag, cls, attrPart] = m;
  if (tag && el.tag !== tag.toLowerCase()) return false;
  const classes = String(el.className || '').split(/\s+/).filter(Boolean);
  if (!classes.includes(cls)) return false;
  if (attrPart) {
    const attrs = attrPart.match(/\[([a-z0-9-]+)="([^"]*)"\]/gi) || [];
    for (const a of attrs) {
      const mm = a.match(/^\[([a-z0-9-]+)="([^"]*)"\]$/i);
      // data-code -> dataset.code (real DOM strips the data- prefix)
      const key = mm[1].replace(/^data-/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      if (String(el.dataset[key]) !== mm[2]) return false;
    }
  }
  return true;
}
function descendants(el, out) {
  (el.children || []).forEach(c => { out.push(c); descendants(c, out) });
  return out;
}
function makeEl(tag) {
  const el = {
    tag, className: '', hidden: false, textContent: '', children: [], parentElement: null,
    dataset: {}, style: {}, value: '', type: '', tabIndex: 0, disabled: false,
    _h: {},
    classList: {
      toggle(c, on) {
        const s = new Set(String(el.className).split(/\s+/).filter(Boolean));
        const want = on === undefined ? !s.has(c) : !!on;
        if (want) s.add(c); else s.delete(c);
        el.className = [...s].join(' ');
        return want;
      },
      add(c) { el.classList.toggle(c, true) },
      remove(c) { el.classList.toggle(c, false) },
      contains(c) { return String(el.className).split(/\s+/).includes(c) },
    },
    appendChild(c) { c.parentElement = el; el.children.push(c); return c },
    querySelectorAll(sel) { return descendants(el, []).filter(n => matchesSel(n, sel)) },
    querySelector(sel) { return descendants(el, []).find(n => matchesSel(n, sel)) || null },
    closest(sel) { let n = el; while (n) { if (matchesSel(n, sel)) return n; n = n.parentElement } return null },
    addEventListener(ev, fn) { el._h[ev] = fn },
    focus() { }, select() { }, click() { }, setAttribute() { },
  };
  let html = '';
  Object.defineProperty(el, 'innerHTML', { configurable: true, get: () => html, set: v => { html = String(v) } });
  return el;
}

const prevDoc = globalThis.document, prevLS = globalThis.localStorage;
const prevConfirm = globalThis.confirm, prevSetTimeout = globalThis.setTimeout;
const prevURLCO = URL.createObjectURL, prevURLRO = URL.revokeObjectURL;
const lsMap = new Map();
globalThis.document = {
  createElement: t => makeEl(t),
  createDocumentFragment: () => makeEl('#fragment'),
  body: { appendChild(c) { return c } },
  addEventListener() { },
};
globalThis.localStorage = {
  getItem: k => (lsMap.has(k) ? lsMap.get(k) : null),
  setItem: (k, v) => { lsMap.set(k, String(v)) },
  removeItem: k => { lsMap.delete(k) },
};
let confirmCalls = 0;
globalThis.confirm = () => { confirmCalls++; return true };
// downloadCsv schedules a 10s revoke that would hold this test process open —
// capture the timer instead of arming it
const timers = [];
globalThis.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length };
URL.createObjectURL = () => 'blob:stub';
URL.revokeObjectURL = () => { };

const { stockMixin } = require('../public/js/app-stock.js');
const { byId, LIST } = require('../public/js/brands.js');
const MARD = byId('mard');

// grid stub that counts full rebuilds (innerHTML='' resets — and, like the
// real DOM, wipes the children so stale nodes can't linger in the tree)
function makeGrid() {
  const g = makeEl('div');
  let html = '', resets = 0;
  Object.defineProperty(g, 'innerHTML', {
    configurable: true,
    get: () => html,
    set: v => { if (v === '') { resets++; g.children.length = 0 } html = String(v) },
  });
  g.resetCount = () => resets;
  return g;
}
function makeStockApp() {
  const grid = makeGrid();
  return Object.assign(Object.create(stockMixin), {
    state: { brand: 'mard', stockOnlyUnentered: false, stockStrict: false, stockStep: 1 },
    stockData: {}, toasts: [],
    toast(m) { this.toasts.push(m) },
    esc: s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), // exact app.js esc() (app.js:870)
    brand() { return byId(this.state.brand) },
    updateStockHint() { },
    el: {
      stockGrid: grid, stockFilter: { value: '' }, stockBrandName: { textContent: '' },
      stockSummary: { textContent: '' }, stockOnlyUnentered: { checked: false },
      stockProfileSel: { value: '' },
    },
  });
}

try {
  // ---- P2-5: pure filter changes toggle hidden, they do NOT rebuild ----
  {
    const app = makeStockApp();
    const g = app.el.stockGrid;
    const codes = MARD.FULL.map(e => e.code);
    app.renderStockGrid();
    assert.strictEqual(g.resetCount(), 1, 'initial render builds once');
    const cells = g.querySelectorAll('.stock-cell');
    assert.strictEqual(cells.length, MARD.FULL.length, 'every color gets a cell (hidden-toggle-ready DOM)');
    assert.ok(cells.every(c => !c.hidden), 'no filter -> all cells visible');
    assert.ok(g.querySelector('.stk-empty') && g.querySelector('.stk-empty').hidden, 'empty note hidden while anything matches');

    // filter text: same predicate the app uses (code OR hex substring)
    const q = MARD.FULL[0].code.toLowerCase();
    app.el.stockFilter.value = q;
    app.renderStockGrid();
    assert.strictEqual(g.resetCount(), 1, 'filter keystroke does NOT rebuild the grid');
    const exp = MARD.FULL.filter(e => e.code.toLowerCase().includes(q) || e.hex.toLowerCase().includes(q));
    const vis = g.querySelectorAll('.stock-cell').filter(c => !c.hidden);
    assert.strictEqual(vis.length, exp.length, 'visible cells = predicate matches');
    const firstCell = g.querySelector('.stock-cell[data-code="' + MARD.FULL[0].code + '"]');
    assert.ok(firstCell && !firstCell.hidden, 'the typed code stays visible');

    // clearing the filter re-shows everything, still without a rebuild
    app.el.stockFilter.value = '';
    app.renderStockGrid();
    assert.strictEqual(g.resetCount(), 1, 'clearing the filter does NOT rebuild either');
    assert.ok(g.querySelectorAll('.stock-cell').every(c => !c.hidden), 'all cells visible again');

    // a data edit (change handler -> saveStockData -> render) DOES rebuild.
    // stockMapEdit creates the brand map AND marks it dirty — the read-side
    // render above deliberately no longer does either (P1-7)
    app.stockMapEdit(MARD)[MARD.FULL[0].code] = 3;
    app.saveStockData();
    app.renderStockGrid();
    assert.strictEqual(g.resetCount(), 2, 'data change forces a full rebuild');

    // 只看未录入 toggle: pure visibility flip on the fresh DOM, no rebuild
    app.state.stockOnlyUnentered = true;
    app.renderStockGrid();
    assert.strictEqual(g.resetCount(), 2, '只看未录入 toggle does NOT rebuild');
    const entered = g.querySelector('.stock-cell[data-code="' + MARD.FULL[0].code + '"]');
    const unentered = g.querySelector('.stock-cell[data-code="' + MARD.FULL[1].code + '"]');
    assert.ok(entered && entered.hidden, 'entered cell hidden under 只看未录入');
    assert.ok(unentered && !unentered.hidden, 'unentered cell stays visible');

    // no match at all -> every group hidden and the empty note flips on
    app.el.stockFilter.value = 'zzzz-no-such-color';
    app.renderStockGrid();
    assert.strictEqual(g.resetCount(), 2, 'no-match filter is still a toggle, not a rebuild');
    assert.ok(g.querySelectorAll('.stock-cell').every(c => c.hidden), 'no cell matches');
    assert.ok(g.querySelectorAll('.stk-group').every(w => w.hidden), 'groups with no visible cell hide');
    assert.ok(g.querySelectorAll('.stk-group-head').every(h => h.hidden), 'their heads hide too');
    const empty = g.querySelector('.stk-empty');
    assert.ok(empty && !empty.hidden, 'empty note shown');
    assert.strictEqual(empty.textContent, '所有色都已录入', 'empty copy follows 只看未录入');

    // back to the wide-open view, still zero extra rebuilds
    app.el.stockFilter.value = '';
    app.state.stockOnlyUnentered = false;
    app.renderStockGrid();
    assert.strictEqual(g.resetCount(), 2, 'restoring the view stays on the fast path');
    assert.ok(g.querySelectorAll('.stock-cell').every(c => !c.hidden), 'everything visible again');

    // brand switch rebuilds (behavior boundary)
    const other = LIST.find(b => b.id !== 'mard');
    app.state.brand = other.id;
    app.renderStockGrid();
    assert.strictEqual(g.resetCount(), 3, 'brand switch forces a full rebuild');
    assert.ok(app.el.stockBrandName.textContent.includes(other.name), 'brand name refreshed');
    assert.strictEqual(codes.length, MARD.FULL.length, 'sanity: codes list untouched');
  }

  // ---- P2-2: step buttons are keyboard-reachable (no tabindex="-1") ----
  {
    const app = makeStockApp();
    app.renderStockGrid();
    const cell = app.el.stockGrid.querySelectorAll('.stock-cell')[0];
    assert.ok(cell.innerHTML.includes('aria-label'), 'step buttons keep their aria-label');
    // attribute-shaped match: the old bare !includes('tabindex') would also
    // fail on a future aria-describedby copy that merely MENTIONS the word —
    // pin the actual tabindex="…" attribute form
    assert.ok(!/\btabindex\s*=\s*["']/.test(cell.innerHTML), 'no tabindex="…" attribute pulls the step buttons out of the tab order');
  }

  // ---- content render: innerHTML carries the real cell/head content ----
  // (the audit's "innerHTML 仅空串清空": the grid stub only special-cased
  // innerHTML='' — nothing asserted the rendered CONTENT, so a renderer that
  // silently emitted empty markup stayed green)
  {
    const app = makeStockApp();
    const e0 = MARD.FULL[0];
    app.stockData.mard = { [e0.code]: 5 };
    app.renderStockGrid();
    const g = app.el.stockGrid;
    const cell = g.querySelector('.stock-cell[data-code="' + e0.code + '"]');
    assert.ok(cell, 'the entered color renders a cell');
    const html = cell.innerHTML;
    assert.ok(html.includes('class="stk-code" title="' + app.esc(e0.code) + ' · ' + app.esc(e0.hex) + '"'), 'code chip title carries code · hex');
    assert.ok(html.includes('style="background:' + app.esc(e0.hex) + '"'), 'swatch background carries the hex');
    assert.ok(html.includes('aria-label="减少' + app.esc(e0.code) + '"') && html.includes('aria-label="增加' + app.esc(e0.code) + '"'), 'step buttons are code-scoped');
    assert.ok(html.includes('value="' + app.esc('5') + '"'), 'the entered quantity renders as the input value');
    assert.ok(html.includes('placeholder="' + app.esc('不限') + '"'), 'non-strict placeholder renders 不限');
    app.state.stockStrict = true;
    app.renderStockGrid();
    assert.ok(g.querySelector('.stock-cell[data-code="' + e0.code + '"]').innerHTML.includes('placeholder="' + app.esc('0') + '"'), 'strict placeholder renders 0');
    app.state.stockStrict = false;
    // group head: series name + entered/total count + series sum
    const sibs = app.seriesAllFor(MARD).get(e0.series);
    const head = g.querySelector('.stk-group-head[data-series="' + e0.series + '"]');
    assert.ok(head, 'series head rendered');
    assert.ok(head.innerHTML.includes('class="stk-gname">' + app.esc(e0.series) + '<'), 'head carries the series name');
    assert.ok(head.innerHTML.includes('class="stk-gcount">1/' + sibs.length + '<'), 'head carries entered/total (only the one entered color)');
    assert.ok(head.innerHTML.includes('class="stk-gsum">5 颗<'), 'head carries the series sum');
  }

  // ---- XSS surface: attribute positions are escaped (audit: head/cell
  // innerHTML 未 esc). Codes/hexes come from brand data today; the VALUE
  // attribute interpolates the stored quantity, and a hand-edited store can
  // carry anything — assert the hostile string never lands raw ----
  {
    const app = makeStockApp();
    const e0 = MARD.FULL[0];
    const hostile = '"><img src=x onerror=alert(1)>';
    app.stockData.mard = { [e0.code]: hostile };
    app.renderStockGrid();
    const html = app.el.stockGrid.querySelector('.stock-cell[data-code="' + e0.code + '"]').innerHTML;
    assert.ok(!/<img\s/.test(html), 'no live tag smuggles through the value attribute');
    assert.ok(!html.includes('"' + hostile), 'the raw breaker never appears in the cell HTML');
    assert.ok(html.includes('value="' + app.esc(hostile) + '"'), 'the value attribute carries the ESCAPED store value');
  }

  // ---- P2-3: 只看未录入 re-render hands focus to the neighboring input ----
  {
    const app = Object.assign(Object.create(stockMixin), { el: { stockGrid: makeEl('div') } });
    const g = app.el.stockGrid;
    const wrap = makeEl('div'); wrap.className = 'stk-group'; wrap.dataset.series = 'S'; g.appendChild(wrap);
    let focused = null;
    const mkCell = (code, hide) => {
      const c = makeEl('div'); c.className = 'stock-cell'; c.dataset.code = code; c.hidden = hide;
      const inp = makeEl('input'); inp.className = 'stk-input'; inp.dataset.code = code;
      inp.focus = () => { focused = inp };
      c.appendChild(inp); wrap.appendChild(c);
      return inp;
    };
    const i1 = mkCell('C1', false), i3 = mkCell('C3', false);
    mkCell('C2', true); // the just-entered row: hidden by 只看未录入
    g.focus = () => { focused = g };
    app._focusNearbyStockInput('C2');
    assert.strictEqual(focused, i3, 'focus moves to the NEXT surviving input in the group');
    // next is entered too -> previous surviving input
    i3.parentElement.hidden = true;
    focused = null;
    app._focusNearbyStockInput('C2');
    assert.strictEqual(focused, i1, 'falls back to the PREVIOUS surviving input');
    // whole group done -> the grid container
    i1.parentElement.hidden = true;
    focused = null;
    app._focusNearbyStockInput('C2');
    assert.strictEqual(focused, g, 'no survivor anywhere -> grid container focus');
  }

  // ---- P2-1: export toast counts colors, not the CSV header row ----
  {
    const app = makeStockApp();
    app.stockData.mard = {};
    app.stockData.mard[MARD.FULL[0].code] = 5;
    app.exportStock();
    assert.strictEqual(app.toasts.length, 1, 'export toasts once');
    assert.ok(app.toasts[0].includes('已导出 1 色'), 'one entered color -> 已导出 1 色 (header not counted): ' + app.toasts[0]);
  }

  // ---- P2-4: profile load validates the snapshot shape ----
  {
    lsMap.set('beadify:stockProfiles:v1', JSON.stringify({
      'bad-str': 'oops', 'bad-arr': [1, 2], good: { mard: { [MARD.FULL[0].code]: 2 } },
    }));
    for (const name of ['bad-str', 'bad-arr']) {
      const app = makeStockApp();
      app.el.stockProfileSel.value = name;
      app.loadStockProfile(name);
      assert.strictEqual(app.toasts[0], '档案数据损坏，已忽略', name + ' rejected with the corrupt-profile toast');
      assert.strictEqual(app.el.stockProfileSel.value, '', 'selection reset');
      assert.deepStrictEqual(app.stockData, {}, 'live stock untouched');
    }
    assert.strictEqual(confirmCalls, 0, 'corrupt snapshots never even ask to overwrite');
    const app = makeStockApp();
    app.el.stockProfileSel.value = 'good';
    app.loadStockProfile('good');
    assert.strictEqual(confirmCalls, 1, 'valid snapshot asks once');
    assert.strictEqual(app.toasts[0], '已载入档案：good', 'valid snapshot loads');
    assert.deepStrictEqual(app.stockData.mard, { [MARD.FULL[0].code]: 2 }, 'stock replaced by the snapshot');
    // storage round-trips through the safe JSON funnel
    const stored = JSON.parse(lsMap.get('beadify:stock:v1'));
    assert.strictEqual(stored.mard[MARD.FULL[0].code], 2, 'snapshot written to beadify:stock:v1');
    // unparseable profile store -> empty map, not a throw
    lsMap.set('beadify:stockProfiles:v1', '{not json');
    assert.deepStrictEqual(makeStockApp().stockProfilesLoad(), {}, 'garbage store yields {}');
  }

  // ---- P1-7: reading never marks dirty; profile load is a TRUE full replace ----
  {
    const OTHER = LIST.find(b => b.id !== 'mard').id;
    const code = MARD.FULL[0].code;
    // live state: two brands, values about to be replaced by the profile
    lsMap.set('beadify:stock:v1', JSON.stringify({ mard: { [code]: 'old-m' }, [OTHER]: { X1: 'old-y' } }));
    const app = makeStockApp();
    app.loadStockData();

    // read paths (grid render, export) must not mark anything dirty — the old
    // mark-on-read made loadStockProfile's "empty dirty = full replace"
    // premise unreachable after merely opening the overlay
    app.renderStockGrid();
    assert.strictEqual(app._stockDirtyBrands.size, 0, 'rendering the grid does not mark the brand dirty');
    // read-side lookup returns the existing entries without creating anything
    const roMap = app.stockMapFor(byId(OTHER));
    assert.deepStrictEqual(roMap, { X1: 'old-y' }, 'read-side map returns the stored brand entries');
    const EMPTY_BRAND = LIST.find(b => b.id !== 'mard' && b.id !== OTHER).id;
    assert.deepStrictEqual(app.stockMapFor(byId(EMPTY_BRAND)), {}, 'a brand with no entries reads as an empty stub');
    assert.ok(!(EMPTY_BRAND in app.stockData), 'the read stub does NOT create the brand in stockData');
    assert.strictEqual(app._stockDirtyBrands.size, 0, 'read-side lookup stays clean');

    // a REAL edit before the load still marks dirty (per-brand merge intact)
    app.stockMapEdit(MARD)[code] = 9;
    assert.ok(app._stockDirtyBrands.has('mard'), 'edit-side map marks the brand dirty');

    // profile with BOTH brands: loading it must replace everything, not
    // merge (dirty non-empty used to keep the OTHER brand's pre-profile
    // values against the "覆盖当前库存" confirm)
    lsMap.set('beadify:stockProfiles:v1', JSON.stringify({
      p1: { mard: { [code]: 1 }, [OTHER]: { X1: 2 } },
    }));
    app.el.stockProfileSel.value = 'p1';
    app.loadStockProfile('p1');
    const stored = JSON.parse(lsMap.get('beadify:stock:v1'));
    assert.deepStrictEqual(stored, { mard: { [code]: 1 }, [OTHER]: { X1: 2 } },
      'profile load persists the WHOLE snapshot (both brands), old values gone');
    assert.deepStrictEqual(app.stockData, { mard: { [code]: 1 }, [OTHER]: { X1: 2 } }, 'live state matches the snapshot');
    assert.strictEqual(app._stockDirtyBrands.size, 0, 'dirty set cleared by the full replace');
  }

  // ---- P2-8: closeStock defers the regen behind a pending generate ----
  // Scenario: inside the overlay the user flips strict mode (generate fires
  // against the OLD stock), keeps entering stock, then hits 完成 — closeStock
  // must not silently drop the regen; the next result adoption picks it up.
  {
    const mkJobApp = () => {
      const app = makeStockApp();
      app.el.stockOverlay = { hidden: false };
      app.state.src = 'yes'; app.state.useStock = true;
      app.genCount = 0;
      app.generate = function () { this.genCount++ };
      return app;
    };
    // pending job at close: overlay closes, regen DEFERRED (flagged), not dropped
    const app = mkJobApp();
    app._pendingJob = { id: 1 };
    app.closeStock();
    assert.strictEqual(app.el.stockOverlay.hidden, true, 'overlay closes regardless');
    assert.strictEqual(app.genCount, 0, 'no regen fires while a job is pending');
    assert.strictEqual(app._stockRegenAfterJob, true, 'the skipped regen is flagged for after the job');
    // adoption hook while STILL pending: no-op, the flag survives for the next one
    app.stockResultRefresh();
    assert.strictEqual(app.genCount, 0, 'stockResultRefresh stays deferred while the job is pending');
    assert.strictEqual(app._stockRegenAfterJob, true, 'flag survives a too-early adoption hook');
    // job landed -> adoption hook fires the regen against the FRESH stock
    app._pendingJob = null;
    app.stockResultRefresh();
    assert.strictEqual(app.genCount, 1, 'stockResultRefresh fires the deferred regen after adoption');
    assert.strictEqual(app._stockRegenAfterJob, false, 'flag cleared once fired');
    // a SECOND adoption must not regen again (no regen loop)
    app.stockResultRefresh();
    assert.strictEqual(app.genCount, 1, 'flag cleared -> later adoptions are no-ops (no loop)');
    // no flag set: the hook is an idempotent no-op (safe to call unconditionally)
    const clean = mkJobApp();
    clean.stockResultRefresh();
    assert.strictEqual(clean.genCount, 0, 'no flag -> stockResultRefresh never generates');
    // close WITHOUT a pending job keeps the immediate regen (existing behavior)
    const free = mkJobApp();
    free.closeStock();
    assert.strictEqual(free.genCount, 1, 'close without a pending job regens immediately');
    assert.ok(!free._stockRegenAfterJob, 'no flag needed on the immediate path');
  }

  // ---- quota failure is VISIBLE (audit: 配额失败静默 + UI 谎报成功) ----
  // runs LATE on purpose: stockBulkSet passes through the confirm() stub, and
  // the P2-4 block above asserts confirmCalls===0 for corrupt snapshots
  {
    const app = makeStockApp();
    app.renderStockGrid();
    const realLS = globalThis.localStorage;
    let raw = '{}', blocked = true;
    globalThis.localStorage = {
      getItem: () => raw,
      setItem: (_, val) => { if(blocked)throw Object.assign(new Error('mock quota'), { name: 'QuotaExceededError' });raw=val; },
      removeItem: () => { },
    };
    try {
      const e0 = MARD.FULL[0],e1=MARD.FULL[1],e2=MARD.FULL[2];
      app.bumpStock(e0.code, 1);
      assert.ok(app.toasts.some(t => /库存保存失败/.test(t) && /QuotaExceededError/.test(t)), 'a failed persist toasts the storage error (visible, not silent)');
      assert.strictEqual(app.stockData.mard[e0.code], 1, 'the edit stays alive in session memory');
      raw=JSON.stringify({mard:{[e1.code]:22},coco:{A1:13}});
      app.loadStockData(true);
      assert.equal(app.stockData.mard[e0.code],1,'foreign updates do not discard pending sparse edits');
      assert.equal(app.stockData.mard[e1.code],22,'foreign material row is visible alongside the pending edit');
      blocked=false;
      app.bumpStock(e2.code,1);
      assert.deepEqual(JSON.parse(raw),{mard:{[e1.code]:22,[e0.code]:1,[e2.code]:1},coco:{A1:13}},'retry touches pending rows without overwriting other edits');
      blocked=true;
      app.stockBulkSet('7'); // the confirm() stub approves
      assert.ok(app.toasts.some(t => /库存保存失败/.test(t)), 'bulk-set failure is visible too');
      assert.ok(!app.toasts.some(t => /^已全部设为/.test(t)), 'no success toast over a failed persist');
    } finally {
      globalThis.localStorage = realLS;
    }
  }

  // ---- 1e999 → Infinity → null chain ends at the INPUT boundary (audit:
  // quantities converge to finite integers before entering the store) ----
  {
    const app = makeStockApp();
    const e0 = MARD.FULL[0];
    assert.strictEqual(app.stockQty('1e999'), 0, '1e999 parses to Infinity and converges to 0');
    assert.strictEqual(app.stockQty('9'.repeat(400)), 0, 'a 400-nine literal parses to Infinity and converges to 0');
    assert.strictEqual(app.stockQty('12.9'), 12, 'fractional input floors');
    assert.strictEqual(app.stockRecordedQty('1e999'), null, 'a corrupt record is unknown in both readiness and purchase views');
    assert.strictEqual(app.stockRecordedQty(''), null, 'an unrecorded count is not explicit zero');
    assert.strictEqual(app.stockRecordedQty(0), 0, 'explicit zero remains exact');
    const imp = app.parseStockImport(e0.code + ',' + '9'.repeat(400) + '\nZZ9,5');
    assert.deepStrictEqual(imp.applied, [], 'invalid quantity never becomes an imported zero');
    assert.deepStrictEqual(imp.skipped, [e0.code + ',' + '9'.repeat(400), 'ZZ9,5'], 'invalid quantity and foreign codes skip');
    assert.deepStrictEqual(app.parseStockImport('A1,9007199254740992').applied, [], 'finite but imprecise quantities skip too');
    assert.deepStrictEqual(app.parseStockImport('brand,code,qty\nmard,A1,0').applied, [{code:'A1',qty:0}]);
    assert.deepStrictEqual(app.parseStockImport('"brand","code","qty"\n"mard","A1","23"').applied, [{code:'A1',qty:23}]);
    assert.match(app.parseStockImport('mard,A1,2\nmanman,A1,3').error, /漫漫.*MARD/);
    assert.match(app.parseStockImport('mard,A1,2\nA2,3').error, /缺少品牌/);
    assert.match(app.parseStockImport('A1,2\nA1,3').error, /不同数量/);
    assert.match(app.parseStockImport('unlisted,A1,2').error, /未识别/);
    assert.deepStrictEqual(app.parseStockImport('A1,3\nA1,3').applied, [{code:'A1',qty:3}]);
    // a corrupt Infinity in the store steps from 0 (not Infinity) and the
    // next persist writes a finite integer — never the null that
    // JSON.stringify(Infinity) used to leave behind (= 未录入)
    globalThis.localStorage.setItem('beadify:stock:v1','{"mard":{"'+e0.code+'":1e999}}');
    app.loadStockData();
    app.renderStockGrid();
    app.bumpStock(e0.code, -1);
    assert.strictEqual(app.stockData.mard[e0.code], 0, 'stepping down from a corrupt base floors at 0');
    const stored = JSON.parse(globalThis.localStorage.getItem('beadify:stock:v1'));
    assert.strictEqual(stored.mard[e0.code], 0, 'the persisted copy is a finite integer, not null');
    // and loading NEVER rewrites stored entries (read paths return them
    // verbatim — the marker of the half-fix this regression pins)
    globalThis.localStorage.setItem('beadify:stock:v1', JSON.stringify({ mard: { [e0.code]: 'old-m' }, nous: { X9: 'old-y' } }));
    app.loadStockData();
    assert.deepStrictEqual(app.stockMapFor(MARD), { [e0.code]: 'old-m' }, 'loadStockData preserves stored entries verbatim');
  }

  console.log('   stock ui: filter fast path (hidden toggle, no rebuild) + focus neighbor + export count + stepbtn a11y + profile shape check + pending-job close regen + content render/esc + quota-visible + finite-qty convergence');
} finally {
  globalThis.document = prevDoc; globalThis.localStorage = prevLS;
  globalThis.confirm = prevConfirm; globalThis.setTimeout = prevSetTimeout;
  if (prevURLCO) URL.createObjectURL = prevURLCO; else delete URL.createObjectURL;
  if (prevURLRO) URL.revokeObjectURL = prevURLRO; else delete URL.revokeObjectURL;
}
