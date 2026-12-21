'use strict';
/* 对照表图片导出 (compareimage.js) geometry regression — mirrors
   shopping-image.test.js: drives the REAL painter against a recording mock
   2D context and asserts the invariants that matter for a shareable card:
   - every row draws one source swatch + one swatch per target brand, with
     label/hex and each target's code (+ ΔE unless the match is strict)
   - strict/near codes go green exactly when strict || ΔE<1.5 (.cmp-code.exact)
   - nothing drawn LATER (swatch or text) may cover an earlier text box
   - every text stays inside the logical canvas width
     - rows flow column-major into extra columns once past ROWS_PER_COL
     - the 用量 column appears only on the used tab
     - the 16M px area cap shrinks the uniform scale instead of clipping rows
     - rows=[] (直接调画作) 不炸：画框/脚注照画，零豆、尺寸为正 */
const assert = require('node:assert');

// (12-P2-3) snapshot before main() swaps in the stubs; restored on the
// exported promise's finally — these globals used to leak into whichever
// suite ran next and quietly 'become' its real window/document
const _prevWin = global.window, _prevDoc = global.document;

// require(esm): public/js modules are real ESM (node >= 20.19)
// 布局常量一律引用模块导出（OK 自 compareimage，几何常量自共享画引擎
// cardpaint）——手抄字面量在常量调整时会与真实画家静默漂移
const { buildCompareImageCanvas, OK } = require('../public/js/compareimage.js');
const { ROW_H, MAX_PX, HOT, PAD, SC } = require('../public/js/cardpaint.js');
const { byId, LIST } = require('../public/js/brands.js');

// deterministic font metrics: CJK glyph = 1em, other glyphs 0.62em — the mock's
// measureText and the test's bbox math share it, so geometry checks are exact
function textWidth(text, font) {
  const m = /(\d+(?:\.\d+)?)px/.exec(String(font));
  const size = m ? +m[1] : 10;
  let w = 0;
  for (const ch of String(text)) w += size * (ch.codePointAt(0) > 0xff ? 1 : 0.62);
  return w;
}
function fontPx(font) {
  const m = /(\d+(?:\.\d+)?)px/.exec(String(font));
  return m ? +m[1] : 10;
}

class Mock2D {
  constructor(cv) {
    this.cv = cv; this.ops = [];
    this.fillStyle = '#000'; this.strokeStyle = '#000'; this.font = '10px sans-serif';
    this.textAlign = 'start'; this.textBaseline = 'alphabetic'; this.lineWidth = 1;
    this._path = [];
  }
  _rec(o) { o.i = this.ops.length; this.ops.push(o); return o }
  measureText(t) { return { width: textWidth(t, this.font) } }
  scale() {}
  fillRect(x, y, w, h) { this._rec({ op: 'rect', x, y, w, h, fill: this.fillStyle }) }
  beginPath() { this._path = [] }
  arc(cx, cy, r) { this._path.push({ cx, cy, r }) }
  fill() { for (const s of this._path) this._rec({ op: 'circle', ...s, fill: this.fillStyle }); this._path = [] }
  stroke() { this._path = [] }
  fillText(text, x, y) { this._rec({ op: 'text', text, x, y, font: String(this.font), fill: this.fillStyle }) }
}
class MockCanvas {
  constructor() { this.width = 300; this.height = 150; this.ctx = new Mock2D(this) }
  getContext() { return this.ctx }
  toBlob() {} toDataURL() { return 'data:' }
}

const boxOf = t => ({ x0: t.x, x1: t.x + textWidth(t.text, t.font), y0: t.y, y1: t.y + fontPx(t.font) });
const circleBox = c => ({ x0: c.cx - c.r, x1: c.cx + c.r, y0: c.cy - c.r, y1: c.cy + c.r });
const hits = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

// painter layout ladder (paintCard: PAD → +22 标题 → +22 摘要 → +24 表头):
// first data-row text top is ROW_Y0+5
const ROW_Y0 = PAD + 22 + 22 + 24;
const MARD = byId('mard');
const OTHERS = LIST.filter(b => b.id !== 'mard');

// real cross-brand converts — deterministic (static palettes + pure math)
function cmpRow(i, cnt) {
  const entry = MARD.FULL[i % MARD.FULL.length];
  return { label: entry.code, hex: entry.hex, cnt,
    convs: OTHERS.map(b => { const r = b.convert(entry); return { code: r.entry.code, hex: r.entry.hex, dE: r.dE, strict: r.strict } }) };
}
// synthetic convs for the big area-cap case (no 10k ΔE math in a layout test)
function synRow(i) {
  return { label: 'S' + i, hex: '#123456', cnt: i,
    convs: OTHERS.map((b, j) => ({ code: 'X' + j, hex: '#654321', dE: 3 + (i % 9), strict: i % 4 === 0 })) };
}
function run(o) {
  global.window = { devicePixelRatio: 1 };
  global.document = { createElement: () => new MockCanvas() };
  return buildCompareImageCanvas(o);
}
const isMono = t => String(t.font).includes('monospace');
// body texts live strictly between the first row and the footnote area
const bodyTexts = (ops, colRows) => ops.filter(o => o.op === 'text' && o.y >= ROW_Y0 && o.y < ROW_Y0 + colRows * ROW_H);

// nothing drawn later may cover an earlier text; all text fits the logical width
function assertClean(ops, cv, tag) {
  for (const t of ops.filter(o => o.op === 'text')) {
    const b = boxOf(t);
    assert.ok(b.x1 <= cv.width / SC + 1, `${tag}: text "${t.text}" exceeds canvas width`);
    for (const o of ops) {
      if (o.i <= t.i) continue;
      if (o.op === 'circle') assert.ok(!hits(b, circleBox(o)), `${tag}: swatch ${o.fill} covers text "${t.text}"`);
      else if (o.op === 'text') assert.ok(!hits(b, boxOf(o)), `${tag}: text "${o.text}" overlaps "${t.text}"`);
    }
  }
}

async function main() {
  // ---- full tab: row anatomy, green exact codes, ΔE on non-strict cells ----
  {
    const rows = [0, 1, 2, 3, 4, 5].map(i => cmpRow(i));
    const cv = run({ rows, srcName: 'MARD', usedTab: false, others: OTHERS.map(b => b.name), summary: '共 6 色 · 全色卡' });
    const ops = cv.ctx.ops;
    assert.ok(ops.some(o => o.op === 'text' && o.text.includes('品牌色号对照表 · MARD')), 'title rendered');
    assert.ok(ops.some(o => o.op === 'text' && o.text === '共 6 色 · 全色卡'), 'summary rendered');
    assert.ok(ops.some(o => o.op === 'text' && o.text.includes('严格色号对照')), 'footnote legend rendered');
    // one header per column group: source (hot) + every target brand name
    assert.ok(ops.some(o => o.op === 'text' && o.text === 'MARD' && o.fill === HOT), 'source header painted hot');
    for (const b of OTHERS) assert.ok(ops.some(o => o.op === 'text' && o.text === b.name), `header "${b.name}"`);
    assert.ok(!ops.some(o => o.op === 'text' && o.text === '用量'), 'no 用量 column on the full tab');
    assert.strictEqual(ops.filter(o => o.op === 'circle').length, rows.length * (1 + OTHERS.length), 'one swatch per row per brand');
    const ts = bodyTexts(ops, rows.length);
    const big = ts.filter(t => isMono(t) && fontPx(t.font) === 11); // labels + target codes
    assert.strictEqual(big.length, rows.length * (1 + OTHERS.length), 'label + one code per target per row');
    assert.strictEqual(new Set(big.map(t => t.y)).size, rows.length, 'row baselines do not drift');
    const des = ts.filter(t => isMono(t) && fontPx(t.font) === 9 && t.text !== '' && /^[\d.]+$/.test(t.text));
    const expectDe = rows.reduce((s, r) => s + r.convs.filter(c => !c.strict).length, 0);
    assert.strictEqual(des.length, expectDe, 'ΔE shown exactly on non-strict cells');
    const expectGreen = rows.reduce((s, r) => s + r.convs.filter(c => c.strict || c.dE < 1.5).length, 0);
    assert.strictEqual(ts.filter(t => t.fill === OK).length, expectGreen, 'strict/near codes painted green');
    // every row's own swatch + each target's swatch really carry their hex
    rows.forEach(r => {
      assert.ok(ops.some(o => o.op === 'circle' && o.fill === r.hex), `source swatch ${r.label}`);
      r.convs.forEach(c => assert.ok(ops.some(o => o.op === 'circle' && o.fill === c.hex), `target swatch ${c.code}`));
    });
    assertClean(ops, cv, 'full');
  }

  // ---- used tab: 用量 column painted hot, cnt per row ----
  {
    const rows = [10, 11, 12].map((i, k) => cmpRow(i, [57, 4, 120][k]));
    const cv = run({ rows, srcName: 'MARD', usedTab: true, others: OTHERS.map(b => b.name), summary: '共 3 色 · 图纸用色' });
    const ops = cv.ctx.ops;
    assert.ok(ops.some(o => o.op === 'text' && o.text === '用量'), '用量 header on the used tab');
    const ts = bodyTexts(ops, rows.length);
    const cnts = ts.filter(t => isMono(t) && fontPx(t.font) === 11 && t.fill === HOT);
    assert.strictEqual(cnts.length, rows.length, 'one hot cnt per row');
    assert.deepStrictEqual(cnts.map(t => t.text).sort((a, b) => a - b), ['4', '57', '120'], 'cnt values rendered');
    assertClean(ops, cv, 'used');
  }

  // ---- 80 rows > 40/col: flows into 2 columns, column-major, still clean ----
  {
    const rows = Array.from({ length: 80 }, (_, i) => cmpRow(i + 20));
    const cv = run({ rows, srcName: 'MARD', usedTab: false, others: OTHERS.map(b => b.name), summary: '共 80 色' });
    const ops = cv.ctx.ops;
    const circles = ops.filter(o => o.op === 'circle');
    assert.strictEqual(circles.length, 80 * (1 + OTHERS.length), 'every row keeps its swatches');
    const srcX = [...new Set(circles.map(c => c.cx))].sort((a, b) => a - b);
    assert.ok(new Set(srcX).size >= 2, 'rows split into 2 columns');
    // column-major fill: the first 40 rows' source swatches belong to column one
    const colSrc = circles.filter((_, i) => i % (1 + OTHERS.length) === 0); // first swatch of each row
    const first = Math.min(...srcX);
    assert.ok(colSrc.slice(0, 40).every(c => c.cx === first), 'rows fill column-major');
    assert.ok(ops.filter(o => o.op === 'text' && o.text === OTHERS[0].name).length >= 2, 'each column group repeats the headers');
    assertClean(ops, cv, 'multi-col');
  }

  // ---- 2600 rows: 16M px area cap shrinks the scale, never drops rows ----
  {
    const rows = Array.from({ length: 2600 }, (_, i) => synRow(i));
    const cv = run({ rows, srcName: 'MARD', usedTab: false, others: OTHERS.map(b => b.name), summary: '共 2600 色' });
    const ops = cv.ctx.ops;
    assert.strictEqual(ops.filter(o => o.op === 'circle').length, 2600 * (1 + OTHERS.length), 'cap keeps every row');
    assert.ok(cv.width * cv.height <= MAX_PX, 'device pixels respect the area cap EXACTLY (floor: Safari 16.7M ceiling)');
    assert.ok(cv.width * cv.height > MAX_PX * 0.9, 'cap shrinks the scale only, not drastically');
    // strict pattern survives the cap: i%4===0 rows are strict (no ΔE), the
    // other 3/4 keep one ΔE text per target brand
    const ts = bodyTexts(ops, Math.ceil(2600 / 8));
    const des = ts.filter(t => isMono(t) && fontPx(t.font) === 9 && /^[\d.]+$/.test(t.text));
    assert.strictEqual(des.length, 2600 * OTHERS.length * 3 / 4, 'non-strict cells keep their ΔE');
  }

  // ---- rows=[]: 空表直接调画作（导出入口各自守卫，画家契约自身不得炸）----
  {
    const cv = run({ rows: [], srcName: 'MARD', usedTab: false, others: OTHERS.map(b => b.name), summary: '共 0 色' });
    const ops = cv.ctx.ops;
    assert.ok(ops.some(o => o.op === 'text' && o.text.includes('品牌色号对照表')), 'empty table still renders the frame');
    assert.ok(ops.some(o => o.op === 'text' && o.text.includes('严格色号对照')), 'footnote still painted');
    assert.strictEqual(ops.filter(o => o.op === 'circle').length, 0, 'zero rows -> zero swatches');
    assert.ok(cv.width >= 1 && cv.height >= 1, 'canvas dims stay positive');
    assert.strictEqual(new Set(ops.filter(o => o.op === 'text').map(t => t.y)).size > 0, true, 'frame texts present');
    assertClean(ops, cv, 'empty');
  }

  // ---- cardpaint mw() 测量缓存：有界（LRU，WIDTHS_MAX）----
  // 缓存是模块级、两画家共享的；mw 的返回值是确定性数字（命中/重算不可分），
  // 上界与逐出语义只能从导出的 Map 驻留观察
  {
    const { mw, WIDTHS_CACHE, WIDTHS_MAX } = require('../public/js/cardpaint.js');
    const e = { font: '', measureText: t => ({ width: String(t).length * 6 }) };
    const F = '11px x';
    const k = i => 'k' + i;
    const keyOf = s => F + '\n' + s;
    for (let i = 0; i < WIDTHS_MAX - 2; i++) mw(e, F, k(i)); // 洪水填到上界
    const A = 'anchor-A', B = 'anchor-B';
    mw(e, F, A); mw(e, F, B); // 满 WIDTHS_MAX 席，A、B 最新
    mw(e, F, A);              // 命中续期 A
    assert.strictEqual(WIDTHS_CACHE.size, WIDTHS_MAX, 'cache at its bound');
    mw(e, F, 'new-key');      // 溢出一个键 -> 逐出最久未用 k(0)（非刚续期的 A）
    assert.strictEqual(WIDTHS_CACHE.size, WIDTHS_MAX, 'bound holds after overflow');
    assert.ok(WIDTHS_CACHE.has(keyOf(A)), 'the refreshed key survived the eviction');
    assert.ok(WIDTHS_CACHE.has(keyOf(B)), 'a recently-inserted key also survives');
    assert.ok(!WIDTHS_CACHE.has(keyOf(k(0))), 'the least-recently-used key was the one evicted');
  }
}

module.exports = main()
  .then(() => console.log('   compare image: measured columns never collide; green/ΔE legend, multi-col flow + area cap hold'))
  .finally(() => {
    // (12-P2-3) restore (or delete) the swapped globals on BOTH paths
    if (_prevWin === undefined) delete global.window; else global.window = _prevWin;
    if (_prevDoc === undefined) delete global.document; else global.document = _prevDoc;
  });
