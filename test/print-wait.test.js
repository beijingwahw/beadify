'use strict';
/* exportPrint waits for the pattern image to DECODE before printing (P2):
   the old fixed 400ms timer fired w.print() while a multi-MP blob-URL PNG
   was still decoding on phones — the dialog captured a half-painted sheet
   and still said 打印版已生成. The gate is the img 'load' event with a hard
   timeout so a broken URL still prints (table-only) and still revokes.
   The deferred blob-URL revoke is covered too: exportPrint schedules it at
   10s (popup path) / 1s (iframe fallback) AFTER print readiness — timers are
   captured (worker-supervise pattern) and fired by hand, so the revoke is
   proven to land exactly once and no real timer leaks into the shared
   process. Also covers shared.thumbDataUrl (bounded preview encode — no
   full-res toDataURL on the main thread). Same-process hygiene: restore
   everything. */
const assert = require('node:assert');

const prevDoc = globalThis.document, prevNav = globalThis.navigator, prevLS = globalThis.localStorage,
  prevWin = globalThis.window, prevAddEL = globalThis.addEventListener,
  prevOpen = globalThis.open, prevCreateURL = globalThis.URL.createObjectURL, prevRevokeURL = globalThis.URL.revokeObjectURL,
  prevSetTO = globalThis.setTimeout, prevClearTO = globalThis.clearTimeout;
const stubEl = () => ({
  addEventListener() {}, classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
  querySelectorAll() { return []; }, querySelector() { return null; }, style: {}, dataset: {},
  value: '', textContent: '', checked: false, hidden: true, disabled: false, innerHTML: '', appendChild(c) { return c; }, setAttribute() {}, removeAttribute() {},
});
globalThis.document = { addEventListener() {}, getElementById: () => stubEl(), createElement: () => stubEl(), body: { appendChild() {} } };
if (!prevNav) globalThis.navigator = {};
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.window = globalThis;
if (!prevAddEL) globalThis.addEventListener = () => {};

let revoked = 0;
globalThis.URL.createObjectURL = () => 'blob:print-test';
globalThis.URL.revokeObjectURL = () => { revoked++; };

// captured timers (worker-supervise.test.js pattern): every setTimeout lands
// in a registry the tests fire by hand, recording the delay so the 10s/1s
// revoke contract can be pinned. Assertions are DELTA-based (by timer id) —
// stray timers from earlier suites may sit in the registry. Capturing also
// proves no real 10s/1s timer leaks into the shared test process
const timers = []; let timerSeq = 1;
globalThis.setTimeout = (fn, ms) => { const t = { id: timerSeq++, fn, ms: ms | 0, dead: false }; timers.push(t); return t.id; };
globalThis.clearTimeout = id => { const t = timers.find(x => x.id === id); if (t) t.dead = true; };
const liveTimers = () => timers.filter(t => !t.dead);
const fireTimer = id => { const t = timers.find(x => x.id === id); if (!t || t.dead) throw new Error('timer ' + id + ' not live'); t.dead = true; t.fn(); };

module.exports = (async () => {
  require('../public/js/app.js');
  const App = globalThis.window.BeadifyApp;
  const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

  try {
    // ---- 1. exportPrint: print fires only after the image loads ----
    const printCalls = [];
    const handlers = {};
    const imgStub = {
      complete: false, naturalWidth: 0,
      addEventListener(ev, fn) { handlers[ev] = fn; },
      removeEventListener() {},
    };
    const winStub = {
      document: { write() {}, close() {}, querySelector: () => imgStub },
      focus() {}, print() { printCalls.push(Date.now()); },
    };
    globalThis.open = () => winStub;
    const ctx = Object.assign(Object.create(App), {
      state: { result: [0, 1], gridW: 2, gridH: 2, mode: 'perfect', conv: '', srcName: 't' },
      toasts: [], toast(m) { this.toasts.push(m); },
      getColorCounts: () => [[0, 10], [1, 20]],
      pal: () => [{ hex: '#123456', code: 'A1', name: 'aa' }, { hex: '#654321', code: 'B2', name: 'bb' }],
      brand: () => ({ name: 'MARD', sub: 'x', id: 'mard' }),
      el: { printBtn: stubEl() }, // exportPrint busy-disables the print button (restores icon in its finally)
      renderer: { boardCount: () => 1, exportPngBlob: async () => ({ size: 3 }) },
    });
    const p = App.exportPrint.call(ctx);
    await flush();
    assert.strictEqual(printCalls.length, 0, 'print waits for the pattern image');
    assert.strictEqual(revoked, 0, 'blob URL kept alive while the image loads');
    assert.ok(ctx.toasts.some(t => t.includes('打印版')), 'toast fires at once (sheet is being prepared)');
    const idsBefore = new Set(liveTimers().map(t => t.id));
    handlers.load(); // the PNG finished decoding
    await flush();
    await p;
    assert.strictEqual(printCalls.length, 1, 'print fired after the load event');
    assert.strictEqual(revoked, 0, 'revocation stays deferred past print()');
    // the deferred blob-URL cleanup: exactly one 10s timer, armed only once
    // print is ready — firing it revokes the URL exactly once
    const fresh = liveTimers().filter(t => !idsBefore.has(t.id));
    assert.strictEqual(fresh.length, 1, 'one deferred-revoke timer armed after print readiness');
    assert.strictEqual(fresh[0].ms, 10000, 'popup path defers the revoke by 10s');
    assert.strictEqual(revoked, 0, 'revoke not fired before its timer');
    fireTimer(fresh[0].id);
    assert.strictEqual(revoked, 1, 'firing the 10s timer revokes the blob URL exactly once');

    // ---- 2. _printWhenReady timeout: a URL that never loads still resolves ----
    // (captured timers: fire the 25ms deadline by hand — deterministic, and
    // no real timer leaks into the shared process)
    const imgNoLoad = { complete: false, naturalWidth: 0, addEventListener() {}, removeEventListener() {} };
    const ids2 = new Set(liveTimers().map(t => t.id));
    const gate2 = App._printWhenReady.call(ctx, { document: { querySelector: () => imgNoLoad } }, 25);
    await flush();
    const armed2 = liveTimers().filter(t => !ids2.has(t.id));
    assert.strictEqual(armed2.length, 1, 'the hard deadline armed exactly one timer');
    let resolved2 = false;
    gate2.then(() => { resolved2 = true; });
    await flush();
    assert.strictEqual(resolved2, false, 'gate still pending until the deadline fires');
    fireTimer(armed2[0].id);
    await gate2;
    assert.strictEqual(resolved2, true, 'waited out the timeout instead of hanging');
    // already-complete image resolves immediately
    const imgDone = { complete: true, naturalWidth: 8, addEventListener() { throw new Error('must not attach'); }, removeEventListener() {} };
    await App._printWhenReady.call(ctx, { document: { querySelector: () => imgDone } }, 5000);
    // no img at all (empty document) resolves immediately too
    await App._printWhenReady.call(ctx, { document: { querySelector: () => null } }, 5000);

    // ---- 3. error event also unblocks (broken blob URL) ----
    const handlers3 = {};
    const imgErr = { complete: false, naturalWidth: 0, addEventListener(ev, fn) { handlers3[ev] = fn; }, removeEventListener() {} };
    const gate3 = App._printWhenReady.call(ctx, { document: { querySelector: () => imgErr } }, 5000);
    await flush();
    handlers3.error();
    await gate3; // resolves without the timeout

    // ---- 3b. catch 分支：已关闭弹窗上 .document 访问直接抛 ----
    // some engines THROW on .document of an already-closed popup — a rejected
    // executor used to strand BOTH the print call and the blob-URL revoke;
    // the gate must resolve instead of hanging/rejecting
    const throwingWin = {};
    Object.defineProperty(throwingWin, 'document', { get() { throw new Error('cross-origin/closed document access'); } });
    let resolved3b = false;
    await App._printWhenReady.call(ctx, throwingWin, 5000).then(() => { resolved3b = true; });
    assert.ok(resolved3b, 'a throwing win.document access resolves the gate (no stranded print/revoke)');
    // querySelector itself throwing takes the same catch
    const qThrows = { document: { get querySelector() { throw new Error('qs'); } } };
    await App._printWhenReady.call(ctx, qThrows, 5000); // resolves, not rejects

    // ---- 4. popup blocked: the hidden-iframe branch prints, then revokes at 1s ----
    {
      const handlers4 = {};
      const iframeCalls = { prints: 0, removed: 0 };
      const img4 = { complete: false, naturalWidth: 0, addEventListener(ev, fn) { handlers4[ev] = fn; }, removeEventListener() {} };
      const iframe = {
        style: {},
        remove() { iframeCalls.removed++; },
        contentWindow: {
          document: { open() {}, write() {}, close() {}, querySelector: () => img4 },
          focus() {}, print() { iframeCalls.prints++; },
        },
      };
      globalThis.open = () => null; // popup blocked -> hidden-iframe fallback
      globalThis.document.createElement = tag => (tag === 'iframe' ? iframe : stubEl());
      const ids4 = new Set(liveTimers().map(t => t.id));
      const revoked4 = revoked;
      const p4 = App.exportPrint.call(ctx);
      await flush();
      handlers4.load();
      await flush();
      await p4;
      assert.ok(ctx.toasts.some(t => t.includes('弹窗被拦截')), 'iframe fallback announces itself');
      assert.strictEqual(iframeCalls.prints, 1, 'iframe branch printed after the load event');
      assert.strictEqual(revoked, revoked4, 'revoke deferred past print (iframe branch)');
      const fresh4 = liveTimers().filter(t => !ids4.has(t.id));
      assert.strictEqual(fresh4.length, 1, 'one cleanup timer armed after the iframe print');
      assert.strictEqual(fresh4[0].ms, 1000, 'iframe branch defers the revoke by 1s');
      fireTimer(fresh4[0].id);
      assert.strictEqual(revoked, revoked4 + 1, 'firing the 1s timer revokes exactly once');
      assert.strictEqual(iframeCalls.removed, 1, 'the hidden iframe is removed with the revoke');
    }

    // ---- 5. thumbDataUrl: bounded thumbnail, never a full-res encode ----
    const { BeadifyUtil: U } = require('../public/js/shared.js');
    let created = null;
    globalThis.document.createElement = tag => {
      if (tag !== 'canvas') return stubEl();
      created = {
        width: 0, height: 0, _drawArgs: null,
        getContext: () => ({
          imageSmoothingEnabled: false, imageSmoothingQuality: '',
          drawImage(src, dx, dy, dw, dh) { created._drawArgs = [dx, dy, dw, dh]; },
        }),
        toDataURL: () => 'data:image/png;thumb',
      };
      return created;
    };
    const url = U.thumbDataUrl({ width: 4000, height: 2000 }, 320);
    assert.strictEqual(url, 'data:image/png;thumb', 'returns the small canvas encode');
    assert.strictEqual(created.width, 320, 'wide source clamps to the bound');
    assert.strictEqual(created.height, 160, 'aspect preserved');
    assert.deepStrictEqual(created._drawArgs, [0, 0, 320, 160], 'drawn at the thumbnail size');
    U.thumbDataUrl({ width: 100, height: 50 }, 320);
    assert.strictEqual(created.width, 100, 'small source never upscaled');
    assert.strictEqual(created.height, 50, 'small source 1:1');
    assert.strictEqual(U.thumbDataUrl({ width: 0, height: 0 }, 320), '', 'degenerate source -> empty string, no throw');

    // ---- 6. exportCsv 脚注行列对齐 + 300ms 重点击锁 + pdfCodeOf 口径 ----
    {
      const csvBlobs = [];
      const prevCreate = globalThis.URL.createObjectURL;
      const prevCreateEl = globalThis.document.createElement;
      const prevNow = Date.now;
      globalThis.document.createElement = tag => {
        const el = stubEl();
        if (tag === 'a') { el.click = () => {}; el.href = ''; el.download = ''; }
        return el;
      };
      globalThis.URL.createObjectURL = b => { csvBlobs.push(b); return 'blob:csv-' + csvBlobs.length; };
      let fakeNow = 1000;
      Date.now = () => fakeNow;
      const palEntries = [
        { hex: '#123456', code: 'A1', name: 'A1' },
        { hex: '#654321', code: 'B2', name: 'B2' },
      ];
      const csvCtx = Object.assign(Object.create(App), {
        state: { result: [0, 1], gridW: 29, gridH: 29, mode: 'perfect', brand: 'mard', srcName: 't' },
        toasts: [], toast(m) { this.toasts.push(m); },
        getColorCounts: () => [[0, 10], [1, 20]],
        pal: () => palEntries,
        brand: () => ({ id: 'mard', name: 'MARD', sub: '221 色', convert: null }),
        renderer: { boardCount: () => 1 },
        stockData: {},
        _shopBrand: 'mard',
        el: { shoppingExportImg: stubEl() },
      });
      try {
        App.exportCsv.call(csvCtx); // t=1000
        App.exportCsv.call(csvCtx); // t=1000 双击：300ms 锁内 -> 不落盘
        assert.strictEqual(csvBlobs.length, 1, 'CSV double-click inside 300ms downloads exactly once');
        fakeNow = 1400;
        App.exportCsv.call(csvCtx); // t=1400 过锁 -> 正常
        assert.strictEqual(csvBlobs.length, 2, 'the re-click lock expires after 300ms');
        // Blob.text() 的 UTF-8 解码会剥掉前导 BOM（TextDecoder 语义）——BOM
        // 要从原始字节断言
        const raw = Buffer.from(await csvBlobs[0].arrayBuffer());
        assert.deepStrictEqual([...raw.slice(0, 3)], [0xef, 0xbb, 0xbf], 'CSV carries the utf-8 BOM bytes');
        const text = raw.toString('utf8');
        const lines = text.split('\n').filter(l => l.length);
        const cols = lines[0].split(',').length;
        assert.strictEqual(cols, 5 + 5, 'header = 5 fixed columns + one per other brand (6 brands total)');
        // 脚注补齐：每一行的逗号数都与表头一致（少列时 Excel 会把总计/说明
        // 错位并入对照列）
        lines.forEach((l, i) => assert.strictEqual(l.split(',').length, cols,
          `line ${i} (${l.split(',')[0]}) aligned to ${cols} columns`));
        const total = lines.find(l => l.startsWith('总计'));
        assert.ok(total && total.split(',')[3] === '30', '总计 row carries the bead total in the 用量 column');

        // exportShoppingCsv 同型锁（双击一次落盘）
        App.exportShoppingCsv.call(csvCtx);
        App.exportShoppingCsv.call(csvCtx);
        assert.strictEqual(csvBlobs.length, 3, 'shopping CSV double-click inside 300ms downloads exactly once');
        const shopText = await csvBlobs[2].text();
        assert.ok(shopText.includes('"合计"'), 'shopping CSV 合计 row present (quoted cells keep column structure)');

        // 混拼 PDF 标签口径：PDF 侧标签 = 大写品牌 id + 色号（base-14 字体无
        // CJK，旧的 id:code 小写口径与 UI/CSV 的「品牌 + 空格 + 色号」不一致）
        const { pdfCodeOf } = require('../public/js/app-export.js');
        assert.strictEqual(pdfCodeOf({ brand: 'mard', code: 'A1' }), 'MARD A1', 'mixed entry -> UPPER brand id + code');
        assert.strictEqual(pdfCodeOf({ brand: 'manman', code: 'P1' }), 'MANMAN P1', 'CJK brandName routes through the ASCII id');
        assert.strictEqual(pdfCodeOf({ code: 'A1' }), 'A1', 'single-brand entry stays a bare code');
      } finally {
        globalThis.URL.createObjectURL = prevCreate;
        globalThis.document.createElement = prevCreateEl;
        Date.now = prevNow;
      }

      console.log('   print waits for image decode (+timeout/error fallback) + deferred revoke 10s popup / 1s iframe (captured timers) + bounded thumbDataUrl + CSV footer alignment/re-click locks');
    }

    // ---- 7. 装配 chip 品牌消歧：混拼两颗不同珠同显 A1 → 带品牌前缀 ----
    {
      const chips = [];
      // stubEl 只有 setAttribute —— 经 createElement 补 getAttribute（chip 的
      // aria-* 在 appendChild 之前写入，必须在创建点打桩）
      const prevCE7 = globalThis.document.createElement;
      globalThis.document.createElement = () => {
        const c = stubEl(); const attrs = {};
        const orig = c.setAttribute.bind(c);
        c.setAttribute = (k, v) => { attrs[k] = v; orig(k, v); };
        c.getAttribute = k => attrs[k];
        return c;
      };
      try {
      const asmCtx = Object.assign(Object.create(App), {
        state: { asmSort: 'order' },
        el: { asmColors: { innerHTML: '', appendChild(c) { chips.push(c); return c; } } },
        pal: () => [
          { code: 'A1', hex: '#111111', brandName: 'MARD' },
          { code: 'A1', hex: '#222222', brandName: 'COCO' },
          { code: 'B2', hex: '#333333' }, // 单品牌条目：裸色号
        ],
        asmRowColors: () => [{ idx: 0, cnt: 2 }, { idx: 1, cnt: 3 }, { idx: 2, cnt: 1 }],
        asmHighlightColor: null,
      });
      App.renderAsmColors.call(asmCtx);
      assert.strictEqual(chips.length, 3, 'one chip per row color');
      assert.ok(String(chips[0].innerHTML).includes('MARD A1'), 'mixed chip label carries the brand prefix');
      assert.ok(String(chips[1].innerHTML).includes('COCO A1'), "the other brand's A1 is distinguishable");
      assert.ok(String(chips[0].title).includes('MARD A1'), 'chip title uses the disambiguated label');
      assert.ok(String(chips[0].getAttribute('aria-label')).includes('COCO A1') === false
        && String(chips[0].getAttribute('aria-label')).includes('MARD A1 ×2'), 'aria-label pairs the right brand with its count');
      assert.ok(/B2/.test(String(chips[2].innerHTML)) && !String(chips[2].innerHTML).includes('undefined'),
        'single-brand chip keeps a bare code (no brand prefix, no undefined)');
      } finally { globalThis.document.createElement = prevCE7; }
    }

    // ---- 8. renderShopping innerHTML 全量 esc（XSS 面：库存色号/混拼标签）----
    {
      const evilCode = 'A1"<img src=x onerror=alert(1)>';
      let tableHtml = '';
      const shopCtx = Object.assign(Object.create(App), {
        state: { brand: 'mard' },
        _shopBrand: 'mard',
        stockData: {},
        el: {
          shoppingBrand: { innerHTML: '', value: '', appendChild() { return null; } },
          shoppingTable: { set innerHTML(v) { tableHtml = v; }, get innerHTML() { return tableHtml; } },
          shoppingSummary: { textContent: '' },
        },
        getColorCounts: () => [[0, 5]],
        pal: () => [{ code: evilCode, hex: '#123456', name: 'x' }],
        brand: () => ({ id: 'mard', name: 'MARD', mixed: false }),
      });
      App.renderShopping.call(shopCtx);
      assert.ok(!tableHtml.includes('<img src=x'), 'a raw injected tag never reaches the table HTML');
      assert.ok(tableHtml.includes('&lt;img src=x'), 'the malicious code renders escaped');
      assert.ok(tableHtml.includes('shp-code'), 'the code cell is still a proper table row');
    }
  } finally {
    globalThis.document = prevDoc; globalThis.localStorage = prevLS; globalThis.window = prevWin;
    globalThis.open = prevOpen;
    globalThis.setTimeout = prevSetTO; globalThis.clearTimeout = prevClearTO;
    if (prevCreateURL === undefined) { try { delete globalThis.URL.createObjectURL; } catch (e) { /* n/a */ } }
    else globalThis.URL.createObjectURL = prevCreateURL;
    if (prevRevokeURL === undefined) { try { delete globalThis.URL.revokeObjectURL; } catch (e) { /* n/a */ } }
    else globalThis.URL.revokeObjectURL = prevRevokeURL;
    if (prevNav === undefined) { try { delete globalThis.navigator; } catch (e) { /* getter-only */ } }
    // else: navigator was never replaced (its getter returned the real one)
    if (prevAddEL === undefined) { try { delete globalThis.addEventListener; } catch (e) { /* n/a */ } }
    // else: never replaced
  }
})();
