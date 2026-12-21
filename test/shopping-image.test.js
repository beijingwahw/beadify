'use strict';
/* 采购清单图片导出 (shoppingimage.js) geometry regression — mirrors legend.test.js:
   drives the REAL painter against a recording mock 2D context and asserts the
   invariants that matter for a shareable card:
   - every row draws one swatch circle + its code/need/stock/short texts
   - nothing drawn LATER (swatch or text) may cover an earlier text box
   - every text stays inside the logical canvas width
   - rows flow column-major into extra columns once past ROWS_PER_COL
   - cross-brand/mixed lists carry 品牌/图纸原色号 (ellipsis-clipped) and the
     unentered-stock footnote; the 16M px area cap shrinks the uniform scale
     instead of clipping rows
   - rows=[] (直接调画作) 不炸：标题照画、零豆、尺寸为正；脚注宽度参与
     宽度下限（脚注右端落在画布内） */
const assert = require('node:assert');

// (12-P2-3) snapshot before main() swaps in the stubs; restored on the
// exported promise's finally — these globals used to leak into whichever
// suite ran next and quietly 'become' its real window/document
const _prevWin = global.window, _prevDoc = global.document;

// require(esm): public/js modules are real ESM (node >= 20.19)
// 布局常量一律引用模块导出（SRC_MAX 自 shoppingimage，几何常量自共享画
// 引擎 cardpaint）——手抄字面量在常量调整时会与真实画家静默漂移
const { buildShoppingImageCanvas, SRC_MAX } = require('../public/js/shoppingimage.js');
const { ROW_H, MAX_PX, PAD, SC } = require('../public/js/cardpaint.js');
const { byId } = require('../public/js/brands.js');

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

function row(i, need, owned, unentered, extra) {
  const entry = { ...MARD.FULL[i % MARD.FULL.length], ...(extra || {}) };
  return { entry, need, owned, unentered, short: Math.max(0, need - owned), sources: ['A1'], strict: true, dE: 0 };
}
function run(o) {
  global.window = { devicePixelRatio: 1 };
  global.document = { createElement: () => new MockCanvas() };
  return buildShoppingImageCanvas(o);
}
const isNum = t => String(t.font).includes('monospace');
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
  // ---- single brand: full row anatomy + hot/muted/footnote ----
  {
    const rows = [row(0, 57, 0, true), row(1, 48, 10, false), row(2, 30, 30, false), row(3, 20, 0, true), row(4, 12, 12, false)];
    const cv = run({ rows, brandName: 'MARD', cross: false, brandCol: false, unentered: true,
      summary: '共 5 种 · 需 167 颗 · 还缺 129 颗（4 种需购买）' });
    const ops = cv.ctx.ops;
    assert.ok(ops.some(o => o.op === 'text' && o.text.includes('采购清单')), 'title rendered');
    assert.ok(ops.some(o => o.op === 'text' && o.text.includes('共 5 种')), 'summary rendered');
    assert.ok(ops.some(o => o.op === 'text' && o.text.includes('未录入库存按 0 计')), 'unentered footnote rendered');
    assert.strictEqual(ops.filter(o => o.op === 'circle').length, rows.length, 'one swatch per row');
    const ts = bodyTexts(ops, rows.length);
    // code + need/stock/short per row, one shared baseline per row
    assert.strictEqual(ts.length, rows.length * 4, 'code + 3 numbers per row');
    assert.strictEqual(new Set(ts.map(t => t.y)).size, rows.length, 'row baselines do not drift');
    assert.strictEqual(ts.filter(isNum).filter(t => t.text.endsWith(' *')).length, 2, 'unentered stock carries " *"');
    // shorts are 57/38/0/20/0 -> three hot
    assert.strictEqual(ts.filter(isNum).filter(t => t.fill === '#f5a623').length, 3, 'short>0 painted hot');
    // every row's code text really carries its own hex swatch fill
    rows.forEach(r => assert.ok(ops.some(o => o.op === 'circle' && o.fill === r.entry.hex), `swatch ${r.entry.code}`));
    assertClean(ops, cv, 'single');
  }

  // ---- 80 rows > 34/col: flows into 3 columns, column-major, still clean ----
  {
    const rows = Array.from({ length: 80 }, (_, i) => row(i, 80 - i, i % 7, i % 7 === 0));
    const cv = run({ rows, brandName: 'MARD', cross: false, brandCol: false, unentered: true, summary: '共 80 种' });
    const ops = cv.ctx.ops;
    const circles = ops.filter(o => o.op === 'circle');
    assert.strictEqual(circles.length, 80, 'every row keeps its swatch');
    const cols = [...new Set(circles.map(c => c.cx))];
    assert.strictEqual(cols.length, 3, '80 rows split into 3 columns');
    const first = Math.min(...cols);
    // column-major fill: the first 27 swatches belong to column one
    assert.ok(circles.slice(0, 27).every(c => c.cx === first), 'rows fill column-major');
    assert.strictEqual(bodyTexts(ops, 27).length, 80 * 4, 'all rows texted');
    assertClean(ops, cv, 'multi-col');
  }

  // ---- cross-brand + mixed: 品牌/图纸原色号 columns, long sources ellipsized ----
  {
    const rows = Array.from({ length: 10 }, (_, i) => row(i, 10 + i, i % 3 === 0 ? 0 : 2, i % 3 === 0, { brandName: i % 2 ? '小舞' : '黄豆豆' }));
    rows.forEach((r, i) => { r.sources = ['黄豆豆 S' + i] });
    rows[0].sources = ['黄豆豆 A1', '黄豆豆 B2', '黄豆豆 C3', '黄豆豆 D4', '黄豆豆 E5', '黄豆豆 F6', '黄豆豆 G7'];
    const cv = run({ rows, brandName: '混拼', cross: true, brandCol: true, unentered: true, summary: '共 10 种' });
    const ops = cv.ctx.ops;
    for (const h of ['品牌', '图纸原色号', '色号', '需求', '库存', '需购'])
      assert.ok(ops.some(o => o.op === 'text' && o.text === h), `column header "${h}"`);
    const ts = bodyTexts(ops, 10);
    assert.strictEqual(ts.length, 10 * 6, 'brand+code+src+3 numbers per row');
    // source cells: body sans-serif texts that are neither the code nor the brand
    const codes = new Set(rows.map(r => r.entry.code));
    const srcTexts = ts.filter(t => !isNum(t) && !codes.has(t.text) && t.text !== '小舞' && t.text !== '黄豆豆');
    assert.strictEqual(srcTexts.length, 10, 'one source cell per row');
    for (const s of srcTexts)
      assert.ok(textWidth(s.text, s.font) <= SRC_MAX + 1, `source "${s.text}" fits its column`);
    assert.ok(srcTexts.some(t => t.text.endsWith('…')), 'overlong source ellipsized');
    assertClean(ops, cv, 'cross');
  }

  // ---- 4000 rows: 16M px area cap shrinks the scale, never drops rows ----
  {
    const rows = Array.from({ length: 4000 }, (_, i) => row(i, 9, 0, true));
    const cv = run({ rows, brandName: 'MARD', cross: false, brandCol: false, unentered: false, summary: '共 4000 种' });
    const ops = cv.ctx.ops;
    assert.strictEqual(ops.filter(o => o.op === 'circle').length, 4000, 'cap keeps every row');
    assert.ok(cv.width * cv.height <= MAX_PX, 'device pixels respect the area cap EXACTLY (floor: Safari 16.7M ceiling)');
    assert.ok(cv.width * cv.height > MAX_PX * 0.9, 'cap shrinks the scale only, not drastically');
  }

  // ---- rows=[]: 空清单直接调画作（导出入口各自守卫，画家契约自身不得炸）----
  {
    const cv = run({ rows: [], brandName: 'MARD', cross: false, brandCol: false, unentered: false, summary: '' });
    const ops = cv.ctx.ops;
    assert.ok(ops.some(o => o.op === 'text' && o.text.includes('采购清单')), 'empty list still renders the title');
    assert.strictEqual(ops.filter(o => o.op === 'circle').length, 0, 'zero rows -> zero swatches');
    assert.ok(cv.width >= 1 && cv.height >= 1, 'canvas dims stay positive');
    assertClean(ops, cv, 'empty');
  }

  // ---- 未录入库存脚注：脚注宽度参与宽度下限，右端必须落在画布内 ----
  // （twMin 现计入 footNote 宽——宽度不含脚注时，窄清单的脚注会画出右缘）
  {
    const rows = [row(0, 3, 0, true)];
    const cv = run({ rows, brandName: 'M', cross: false, brandCol: false, unentered: true, summary: '共 1 种' });
    const ops = cv.ctx.ops;
    const foot = ops.find(o => o.op === 'text' && o.text.includes('未录入库存按 0 计'));
    assert.ok(foot, 'unentered footnote painted');
    const footW = textWidth(foot.text, foot.font);
    assert.ok(foot.x + footW <= cv.width / SC + 1, 'footnote right edge inside the canvas');
    assert.ok(cv.width / SC >= PAD * 2 + footW, 'logical width floors at footnote width + padding');
    assertClean(ops, cv, 'footnote-floor');
  }
}

module.exports = main()
  .then(() => console.log('   shopping image: measured columns never collide; multi-col flow + area cap hold'))
  .finally(() => {
    // (12-P2-3) restore (or delete) the swapped globals on BOTH paths
    if (_prevWin === undefined) delete global.window; else global.window = _prevWin;
    if (_prevDoc === undefined) delete global.document; else global.document = _prevDoc;
  });
