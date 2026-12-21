'use strict';
/* Save-path toasts: EVERY successful save pops exactly one plain toast naming
   where the pattern landed — cloud publication says "已发布到公开画廊", local saves
   say "已保存到本地画廊". No action button, no auto-opened gallery, and the
   behavior repeats identically on every save (not one-shot). Failed saves
   surface their error toast instead. */
const assert = require('node:assert');

// ---- environment shims (require(esm) pulls app-cloud -> cloud/localdb/…) ----
const saved = {};
const prevLS = globalThis.localStorage, prevFetch = globalThis.fetch;
globalThis.localStorage = {
  getItem: k => (k in saved ? saved[k] : null),
  setItem: (k, v) => { saved[k] = String(v); },
  removeItem: k => { delete saved[k]; },
};
// minimal 2d-canvas stand-in: property sets land, every method is a no-op
const fakeCanvas = () => ({
  width: 4, height: 4,
  getContext: () => new Proxy({}, { get: (t, p) => (p in t ? t[p] : () => {}) }),
  toDataURL: () => 'data:image/png;base64,x',
});
// save previous globals (undefined in plain Node): the finally below RESTORES
// them rather than deleting — a delete on a pre-existing global poisons the
// rest of the process for whoever expected it there
const prevDocument = globalThis.document;
const prevLocation = globalThis.location;
globalThis.document = { createElement: () => fakeCanvas() };
globalThis.location = { origin: 'http://t', pathname: '/' };
let fetchImpl = () => Promise.resolve({
  ok: true, headers: { get: () => 'application/json' },
  json: () => Promise.resolve({ ok: true, id: 'p-test', delToken: 'tok-1' }),
});
globalThis.fetch = (...a) => fetchImpl(...a);

const { cloudMixin } = require('../public/js/app-cloud.js');
const { editorMixin } = require('../public/js/app-editor.js');
const BRANDS = require('../public/js/brands.js');

const stubEl = () => ({ value: '', textContent: '', hidden: true, disabled: false });
const baseApp = () => ({
  ...cloudMixin,
  state: {
    result: new Int32Array([0, 1, 2, 1]), gridW: 2, gridH: 2, mode: 'perfect',
    brand: 'mard', tier: 96, nospec: true, maxColors: 0, srcName: '测试图纸',
  },
  undoStack: [], redoStack: [],
  el: { saveName: { value: '测试图纸' }, saveConfirm: stubEl(), shareLink: stubEl(), saveResult: stubEl() },
  toasts: [],
  toast(msg, action) { this.toasts.push({ msg, action }); },
  getColorCounts: () => [[0, 1], [1, 2], [2, 1]],
  // merged-App contract (app.js core): the save paths gate on palette-token
  // staleness — false here = "result belongs to the live palette"
  _resultStale() { return false; },
  pal: () => [
    { name: '白', code: 'A1', hex: '#ffffff' },
    { name: '黑', code: 'A2', hex: '#000000' },
    { name: '红', code: 'A3', hex: '#ff0000' },
  ],
  _resultAsSource: () => fakeCanvas(),
  openedTab: null,
  openGallery(tab) { this.openedTab = tab; },
});

module.exports = (async () => {
  // restore runs in a finally (run.js gives each suite its own child process;
  // the restore is repo-wide hygiene — a failed assertion must not leak the
  // fake fetch/localStorage into this process's own async tails)
  try {
    // cloud path (doSave): every successful save -> 已发布到公开画廊, plain toast
    {
      const app = baseApp();
      await app.doSave();
      assert.strictEqual(app.toasts.length, 1, 'exactly one toast on cloud save');
      assert.strictEqual(app.toasts[0].msg, '已发布到公开画廊', 'cloud save names the cloud gallery');
      assert.ok(!app.toasts[0].action, 'plain toast only — no action button');
      assert.strictEqual(app.openedTab, null, 'gallery not auto-opened');
      // …and identically on the next save — this is an every-time toast, not one-shot
      await app.doSave();
      assert.strictEqual(app.toasts[1].msg, '已发布到公开画廊', 'second cloud save toasts again');
      assert.ok(!app.toasts[1].action, 'still no action on later saves');
    }

    // local path (saveLocal): every successful save -> 已保存到本地画廊
    {
      const app = baseApp();
      await app.saveLocal();
      assert.strictEqual(app.toasts[0].msg, '已保存到本地画廊', 'local save names the local gallery');
      assert.ok(!app.toasts[0].action, 'plain toast only — no action button');
      assert.strictEqual(app.openedTab, null, 'gallery not auto-opened');
      await app.saveLocal();
      await app.saveLocal();
      assert.strictEqual(app.toasts[2].msg, '已保存到本地画廊', 'every local save toasts again');
    }

    // failures surface their own error toast — never the gallery message
    {
      fetchImpl = () => Promise.resolve({
        ok: false, status: 500, headers: { get: () => 'application/json' },
        json: () => Promise.resolve({ error: 'boom' }),
      });
      const app = baseApp();
      await app.doSave();
      assert.strictEqual(app.toasts[0].msg, '发布失败：boom', 'failed cloud save surfaces the error');
      assert.notStrictEqual(app.toasts[0].msg, '已发布到公开画廊', 'failure never claims gallery saved');
    }

    // clipboard fallback: execCommand('copy') returning FALSE must not claim
    // success — the toast asks for a manual copy and the selection stays put
    {
      const app = baseApp();
      app.el.shareLink = { value: 'http://t/?p=x', selected: 0, select() { this.selected++ } };
      // navigator.clipboard is absent under node -> the try throws -> fallback
      globalThis.document.execCommand = () => false;
      await app.copyShareLink();
      assert.strictEqual(app.toasts[0].msg, '复制失败，请手动复制', 'failed fallback does not claim copied');
      assert.strictEqual(app.el.shareLink.selected, 1, 'selection kept for the manual copy');
      globalThis.document.execCommand = () => true;
      await app.copyShareLink();
      assert.strictEqual(app.toasts[1].msg, '链接已复制', 'successful fallback still reports copied');
      delete globalThis.document.execCommand;
    }

    // clipboard PRIMARY path (audit: 成功路径零覆盖 — only the fallback ran):
    // a resolving navigator.clipboard.writeText reports 链接已复制, a
    // REJECTING one hands off to the execCommand fallback honestly
    {
      const app = baseApp();
      app.el.shareLink = { value: 'http://t/?p=y', select() { } };
      const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
      let wrote = null;
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: { clipboard: { writeText: async t => { wrote = t; } } },
      });
      try {
        await app.copyShareLink();
        assert.strictEqual(app.toasts[0].msg, '链接已复制', 'primary clipboard success reports copied');
        assert.strictEqual(wrote, 'http://t/?p=y', 'the share link itself lands on the clipboard');
        Object.defineProperty(globalThis, 'navigator', {
          configurable: true,
          value: { clipboard: { writeText: async () => { throw new Error('denied'); } } },
        });
        globalThis.document.execCommand = () => true;
        await app.copyShareLink();
        assert.strictEqual(app.toasts[1].msg, '链接已复制', 'a rejected writeText falls back to execCommand and still reports copied');
        delete globalThis.document.execCommand;
      } finally {
        if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav);
        else delete globalThis.navigator;
      }
    }

    // restoreState resets the flight-scoped flags (app-cloud): a restore
    // supersedes any in-flight generate — the dropped job's done handler
    // never runs, so a leaked _genQuiet used to silence the NEXT plain
    // generation's 已生成 toast forever (audit: restoreState 泄漏 _genQuiet)
    {
      const app = Object.assign({}, cloudMixin, {
        jobId: 4, _genSeq: 2, _genQuiet: true, _pendingJob: { id: 9 }, _genTimer: null,
        state: {}, undoStack: [], redoStack: [], _palTok: 't1',
        setModeCards() { }, _resultAsSource: () => fakeCanvas(),
        pushPattern() { }, invalidateCounts() { }, _applyView() { },
        el: {
          undoBtn: { disabled: false }, imgPreview: { hidden: true },
          imgName: { textContent: '' }, imgDims: { textContent: '' }, imgThumb: { src: '' },
        },
      });
      app.restoreState(new Int32Array([0, 1]), { gridW: 2, gridH: 2, mode: 'perfect', name: 'n', undo: [], redo: [] });
      assert.strictEqual(app._genQuiet, false, 'restoreState resets the leaked quiet flag');
      assert.strictEqual(app._pendingJob, null, 'the in-flight job is dropped');
      assert.strictEqual(app.jobId, 5, 'the flight counter advances (the dropped job answers as stale)');
      assert.strictEqual(app._genSeq, 3, 'a dispatch parked in the double-rAF window is cancelled too');
    }

    // undo/redo recompute _savedClean against the recorded clean point
    // (app-editor; audit: undo/redo 不清 _savedClean): save→edit→undo used to
    // leave the beforeunload 「未保存」 interception armed over a document
    // IDENTICAL to the saved one — and undoing AWAY from the saved grid must
    // keep the guard honestly armed
    {
      const savedPalette={brand:'mix:mard+manman',tier:96,nospec:true};
      const mkEditor = () => Object.assign({}, editorMixin, {
        state: { result: null, gridW: 2, gridH: 2, token:{...savedPalette} },
        undoStack: [], redoStack: [], toasts: [], toast() { },
        _paletteToken(){return {...this.state.token}}, _alignPalette(tok){this.state.token={...tok}},
        invalidateCounts() { }, pushPattern() { }, fitZoom() { },
        updatePalette() { }, updatePills() { }, _refreshResultOverlays: () => { },
        pinnedColor: null, renderer: { setHighlight() { } },
        el: { undoBtn: { disabled: true } },
      });
      const R1 = new Int32Array([0, 1, 0, 1]);
      const app = mkEditor();
      app.state.result = R1.slice();
      app._savedClean = true; // the save landed (markClean, app.js)
      app._recordCleanPoint(); // the save paths snapshot the clean document
      app.state.result = new Int32Array([0, 0, 0, 1]); // edit after save
      app.undoStack = [{ data: R1.slice(), gridW: 2, gridH: 2, tok: {...savedPalette} }];
      app.undo();
      assert.strictEqual(app._savedClean, true, 'undoing BACK to the saved grid re-clears the unsaved flag');
      app.undoStack = [{ data: new Int32Array([1, 1, 1, 1]), gridW: 2, gridH: 2, tok: {...savedPalette} }];
      app.undo();
      assert.strictEqual(app._savedClean, false, 'undoing AWAY from the saved grid keeps the guard armed');
      app.redo(); // redoStack top is the saved document again
      assert.strictEqual(app._savedClean, true, 'redo back onto the saved grid re-clears the flag');
      for(const different of [{brand:'mix:mard+youken'},{tier:48},{nospec:false}]){
        app.state.token={...savedPalette,...different};
        assert.strictEqual(app._isCleanState(),false,'even identical indices are dirty with a different physical palette');
      }
    }

    // computeSimplify's cache signature folds the MIX COMPOSITION in
    // (app-editor; audit: 签名未折入混拼成员 — state.brand stays the literal
    // 'mix' while the member set changes, so mix:mard+manman and
    // mix:mard+youken collided on a bare 'mix' key and the cache answered
    // the STALE suggestion set for the new palette)
    {
      const prevMix = BRANDS.MIX.ids.slice();
      let PAL = null;
      const sapp = Object.assign({}, editorMixin, {
        state: { result: new Int32Array([0, 0, 1]), brand: 'mix', tier: 96, nospec: true },
        getColorCounts: () => [[0, 40], [1, 1]],
        pal: () => PAL,
      });
      try {
        BRANDS.setMixIds(['mard', 'manman']);
        PAL = [
          { name: '白', code: 'A1', hex: '#ffffff' },
          { name: '近白', code: 'A2', hex: '#fffffe' }, // ΔE<2 from 白 -> mergeable
        ];
        const first = sapp.computeSimplify();
        assert.strictEqual(first.length, 1, 'near-duplicates in the first mix suggest a merge');
        const sigA = sapp._simpSig;
        // SAME counts, SAME 'mix' brand label — only the MEMBER SET changed
        BRANDS.setMixIds(['mard', 'youken']);
        PAL = [
          { name: '白', code: 'B1', hex: '#ffffff' },
          { name: '黑', code: 'B2', hex: '#000000' }, // ΔE huge -> nothing to merge
        ];
        const second = sapp.computeSimplify();
        assert.deepStrictEqual(second, [], 'the new composition recomputes (no stale suggestions for a different palette)');
        assert.notStrictEqual(sapp._simpSig, sigA, 'the mix composition is part of the cache identity');
      } finally {
        BRANDS.setMixIds(prevMix);
      }
    }

    // renderSimplify / openReplace escape every palette interpolation
    // (app-editor; audit: innerHTML 未 esc — a future custom palette must not
    // turn the suggestion box or the replace header into an injection surface)
    {
      const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      const H = { name: '坏"><b>', code: 'A"><svg onload=x>', hex: '#f00" onload="x' };
      const PAL = [{ name: '白', code: 'A1', hex: '#ffffff' }, H];
      // renderSimplify: hostile codes land escaped in BOTH the title attr and the text
      const box = { hidden: true, innerHTML: '', querySelector: () => ({ addEventListener() { } }) };
      const zapp = Object.assign({}, editorMixin, {
        el: { simplifyBox: box },
        computeSimplify: () => [{ from: 1, to: 0, cnt: 2, dE: 1.2 }],
        pal: () => PAL, esc,
      });
      zapp.renderSimplify();
      assert.strictEqual(box.hidden, false, 'suggestion box shows');
      assert.ok(!box.innerHTML.includes('<svg'), 'renderSimplify: no live tag from a hostile palette code');
      assert.ok(box.innerHTML.includes(esc(H.code)), 'renderSimplify: the hostile code lands ESCAPED');
      // The replacement picker now uses text and style properties only.
      // A DOM stub can pin that behavior without interpreting any markup.
      const prevCE = globalThis.document.createElement,prevWindow=globalThis.window;
      const element=()=>({
        type:'',className:'',dataset:{},style:{},title:'',textContent:'',kids:[],
        classList:{add(){},toggle(){}},setAttribute(){},addEventListener(){},
        append(...nodes){this.kids.push(...nodes)},appendChild(node){this.kids.push(node)},
        replaceChildren(...nodes){this.kids=nodes},querySelectorAll(){return this.kids},
        set innerHTML(_value){assert.fail('palette replacement does not write HTML')},
      });
      globalThis.document.createElement=element;
      globalThis.window=globalThis;
      try {
        const owned={name:'浅色',code:'配色 <A1> & 米白',hex:'#efe8de'},cp=element(),header=element();
        const rapp=Object.assign({},editorMixin,{
          el:{replaceFrom:header,colorPicker:cp,replaceSearch:element(),replaceStatus:element(),replaceOverlay:{hidden:true}},
          state:{result:new Int32Array([0,1,1]),brand:'mard'},
          pal:()=>[PAL[0],owned],_resultStale:()=>false,_palTokOf:()=> 'mard-fixture',
        });
        rapp.openReplace(1);
        assert.strictEqual(rapp.el.replaceOverlay.hidden,false);
        assert.ok(header.textContent.includes(owned.code),'literal code is read from a text node');
        assert.ok(header.textContent.includes('2 颗'));
        assert.equal(cp.kids.length,2,'picker builds one button per palette color');
        assert.equal(cp.kids[1].kids[0].style.backgroundColor,owned.hex,'style is set on the swatch property only');
        assert.equal(cp.kids[1].kids[1].kids[0].textContent,owned.code,'the label is not parsed as markup');
      } finally {
        globalThis.document.createElement=prevCE;
        if(prevWindow===undefined)delete globalThis.window;else globalThis.window=prevWindow;
      }

    }

    // _resultAsSource: an index beyond the CURRENT palette capacity paints as
    // transparent instead of throwing PAL[v].hex TypeError (a snapshot's tier
    // can be out of line with the live palette after applyPalette snaps it)
    {
      const prevCE = globalThis.document.createElement;
      let put = null;
      globalThis.document.createElement = () => ({
        width: 0, height: 0,
        getContext: () => ({
          createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
          putImageData(img) { put = img; },
        }),
      });
      try {
        const app = Object.assign({}, cloudMixin, {
          pal: () => [
            { name: '白', code: 'A1', hex: '#ffffff' },
            { name: '黑', code: 'A2', hex: '#000000' },
          ],
        });
        app._resultAsSource(new Int32Array([0, 1, 9999, -1]), 2, 2);
        assert.ok(put, 'no throw on an out-of-capacity index');
        assert.strictEqual(put.data[0 * 4 + 3], 255, 'valid cell stays opaque');
        assert.strictEqual(put.data[2 * 4 + 3], 0, 'out-of-palette index paints transparent');
        assert.strictEqual(put.data[3 * 4 + 3], 0, 'transparent index stays transparent');
      } finally {
        globalThis.document.createElement = prevCE;
      }
    }

    console.log('   doSave/saveLocal toasts + clipboard primary/fallback honesty + restoreState flag reset + undo/redo _savedClean recompute + mix-signature cache + simplify/replace esc + out-of-palette index -> transparent');
  } finally {
    // RESTORE the saved previous values instead of `delete`: deleting a
    // global that genuinely existed before this suite leaves it missing for
    // the rest of the file (each suite runs in its own child process per
    // run.js, but the module-level async tails still see these); the
    // save/restore discipline the other suites already follow
    if (prevDocument === undefined) delete globalThis.document; else globalThis.document = prevDocument;
    if (prevLocation === undefined) delete globalThis.location; else globalThis.location = prevLocation;
    globalThis.localStorage = prevLS; globalThis.fetch = prevFetch;
  }
})();
