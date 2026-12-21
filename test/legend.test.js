'use strict';
/* Exported-PNG 色卡清单 (color legend) overlap regression — renderer.exportCanvas.
   The legend used fixed cs-based cells (cs*3.2 wide, cs*1.6 tall). Each column's
   code text is drawn BEFORE the next column's swatch circle, so once the text was
   wider than its cell (always at the 10px export floor: ~60px of "H49 ×12345" in
   a 32px cell) the later-drawn swatch color covered the code font; the 16px rows
   were also too shallow, colliding the next row's name with this row's code line.
   exportCanvas now measures every label and sizes the cells from the real text
   widths. This drives the REAL BeadRenderer.exportCanvas against a recording
   mock 2D context and asserts: no later-drawn swatch (or text) may intersect any
   legend text box, at every export cell size.
   Also covers the async export tail: exportPngBlob + physPng (pHYs injection,
   CRC, null-toBlob rejection, degrade-to-original fallback). */
const assert = require('node:assert');

// (12-P2-3) snapshot before main() swaps in the stubs; restored on the
// exported promise's finally — these globals used to leak into whichever
// suite ran next and quietly 'become' its real window/document
const _prevWin = global.window, _prevDoc = global.document;

// require(esm): public/js modules are real ESM (node >= 20.19)
const { BeadRenderer } = require('../public/js/renderer.js');
const { setPalette } = require('../public/js/colorscience.js');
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
  setTransform() {}
  fillRect(x, y, w, h) { this._rec({ op: 'rect', x, y, w, h, fill: this.fillStyle }) }
  beginPath() { this._path = [] }
  arc(cx, cy, r) { this._path.push({ cx, cy, r }) }
  moveTo() {} lineTo() {}
  fill() { for (const s of this._path) this._rec({ op: 'circle', ...s, fill: this.fillStyle }); this._path = [] }
  stroke() { this._path = [] }
  fillText(text, x, y) { this._rec({ op: 'text', text, x, y, font: String(this.font), fill: this.fillStyle }) }
}
class MockCanvas {
  constructor() { this.width = 300; this.height = 150; this.ctx = new Mock2D(this); this._blob = null }
  getContext() { return this.ctx }
  toBlob(cb) { cb(this._blob) } toDataURL() { return 'data:' }
}

const boxOf = t => ({ x0: t.x, x1: t.x + textWidth(t.text, t.font), y0: t.y, y1: t.y + fontPx(t.font) });
const circleBox = c => ({ x0: c.cx - c.r, x1: c.cx + c.r, y0: c.cy - c.r, y1: c.cy + c.r });
const hits = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

async function main() {
  global.window = { devicePixelRatio: 1 };
  global.document = { createElement: () => new MockCanvas() };
  global.requestAnimationFrame = () => 0;

  setPalette(byId('mard').buildPalette(96, true));

  // cell sizes covering the 10px export floor (worst case) up to large cells;
  // 4 exercises the Math.max(10, cellSize) clamp
  for (const cellSize of [4, 10, 14, 24]) {
    const r = new BeadRenderer(new MockCanvas(), {});
    const GW = 6, GH = 6;
    const data = new Int32Array(GW * GH);
    for (let i = 0; i < data.length; i++) data[i] = i % 9;
    r.setData(data, GW, GH);
    r.setCellSize(cellSize);

    // 12 entries with 5-digit counts -> wide "code ×count" lines, 8 columns
    const counts = [];
    for (let i = 0; i < 12; i++) counts.push([i, 12345 - i]);
    const cv = r.exportCanvas({ counts });
    const ops = cv.ctx.ops;

    const cs = Math.max(10, cellSize);
    const bh = GH * cs;
    // entry texts sit at ly+2 / ly+15 with ly >= bh+44; the title is at bh+20
    const texts = ops.filter(o => o.op === 'text' && o.y >= bh + 40);
    assert.strictEqual(texts.length, counts.length * 2, `${cs}px: name+code line per entry`);
    assert.ok(ops.some(o => o.op === 'text' && o.text.includes('色卡清单')), 'legend title rendered');

    // swatch circles really landed in the legend region
    const swatches = ops.filter(o => o.op === 'circle' && o.cy > bh);
    assert.strictEqual(swatches.length, counts.length, `${cs}px: one swatch per entry`);

    for (const t of texts) {
      const b = boxOf(t);
      // THE regression: a swatch drawn after this text must not cover it
      for (const o of ops) {
        if (o.i <= t.i) continue;
        if (o.op === 'circle')
          assert.ok(!hits(b, circleBox(o)), `cs=${cs}: swatch ${o.fill} covers text "${t.text}"`);
        else if (o.op === 'text' && o.y >= bh + 40)
          assert.ok(!hits(b, boxOf(o)), `cs=${cs}: text "${o.text}" overlaps "${t.text}"`);
      }
      // legend text stays inside the logical canvas width (sc = 2, no area cap here)
      assert.ok(b.x1 <= cv.width / 2 + 1, `cs=${cs}: text "${t.text}" exceeds canvas width`);
    }
  }

  // sanity: the same invariants hold when the grid is NARROWER than the legend
  // (canvas must widen) and with a single color
  {
    const r = new BeadRenderer(new MockCanvas(), {});
    r.setData(new Int32Array(16).fill(3), 4, 4);
    r.setCellSize(4); // cs floor 10 -> 40px grid, legend wider than grid
    const cv = r.exportCanvas({ counts: [[3, 7777]] });
    const ops = cv.ctx.ops;
    const texts = ops.filter(o => o.op === 'text' && o.y >= 40 + 40);
    assert.strictEqual(texts.length, 2, 'single-entry legend renders name+code');
    for (const t of texts) {
      const b = boxOf(t);
      assert.ok(b.x1 <= cv.width / 2 + 1, 'narrow grid: text fits widened canvas');
      for (const o of ops) {
        if (o.i <= t.i || o.op !== 'circle') continue;
        assert.ok(!hits(b, circleBox(o)), 'narrow grid: swatch covers text');
      }
    }
    assert.ok(cv.width / 2 >= 40, 'canvas kept at least the grid width');
  }

  // stale palette indices (a palette-switch regen still in flight when the
  // export fires) must be SKIPPED, not crash exportCanvas with a TypeError —
  // the legend loops used to dereference PAL[pi] raw while the bead loop above
  // already guarded; measurement and drawing both need the same guard
  {
    const r = new BeadRenderer(new MockCanvas(), {});
    r.setData(new Int32Array(16).fill(1), 4, 4);
    r.setCellSize(14);
    const stale = 1 << 20; // far out of range for any palette
    const cv = r.exportCanvas({ counts: [[1, 500], [stale, 3]] }); // must not throw
    const ops = cv.ctx.ops;
    const bh = 4 * 14;
    assert.ok(ops.some(o => o.op === 'text' && o.text.includes('色卡清单')), 'stale index: legend still renders');
    assert.strictEqual(ops.filter(o => o.op === 'circle' && o.cy > bh).length, 1, 'stale index: only the live entry gets a swatch');
    assert.strictEqual(ops.filter(o => o.op === 'text' && o.y >= bh + 40).length, 2, 'stale index: only the live entry gets its name+code lines');
  }

  // exportPngBlob + physPng had zero coverage anywhere in the repo — exactly
  // the code behind the Safari 16M-px toBlob ceiling and the print
  // physical-resolution behavior. Pins: the pHYs chunk bytes (position before
  // the FIRST IDAT, length/type/payload, CRC checked with an independent
  // CRC-32), PNG magic on the resolved blob, the null-toBlob rejection, the
  // bitmap release inside the toBlob callback, and the degrade-to-original-
  // blob fallback when physPng itself fails.
  {
    // standard PNG CRC-32 (IEEE), bitwise form — deliberately a different
    // implementation from renderer.js's table version, so this is a check
    // and not a copy
    const crc32 = bytes => {
      let c = 0xFFFFFFFF;
      for (let i = 0; i < bytes.length; i++) {
        c ^= bytes[i];
        for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1));
      }
      return (c ^ 0xFFFFFFFF) >>> 0;
    };
    const chunk = (type, payload) => {
      const out = new Uint8Array(12 + payload.length);
      const dv = new DataView(out.buffer);
      dv.setUint32(0, payload.length);
      for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
      out.set(payload, 8);
      dv.setUint32(8 + payload.length, crc32(out.subarray(4, 8 + payload.length)));
      return out;
    };
    const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    // a structurally valid chunk stream (CRCs included) with an ancillary
    // chunk before IDAT — proves physPng WALKS chunks instead of assuming
    // a fixed offset after the signature
    const srcPng = new Uint8Array([
      ...SIG,
      ...chunk('IHDR', new Uint8Array(13)),
      ...chunk('gAMA', new Uint8Array(4)),
      ...chunk('IDAT', new Uint8Array(10).fill(0xab)),
      ...chunk('IEND', new Uint8Array(0)),
    ]);
    const IDAT_AT = 8 + 25 + 16; // pHYs must land immediately before this

    const r = new BeadRenderer(new MockCanvas(), {});
    r.setData(new Int32Array(16).fill(1), 4, 4);
    r.setCellSize(4); // cs floor 10, sc 2, no area cap -> _pxPerCell 20 -> ppm 20/0.005 = 4000

    const prevCreate = global.document.createElement;
    const exportCanvases = [];
    global.document.createElement = () => {
      const c = new MockCanvas();
      c._blob = new globalThis.Blob([srcPng], { type: 'image/png' });
      exportCanvases.push(c);
      return c;
    };
    try {
      // happy path: physPng injects pHYs and exportPngBlob resolves its blob
      const out = await r.exportPngBlob({ counts: [] });
      const bytes = new Uint8Array(await out.arrayBuffer());
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      assert.strictEqual(bytes.length, srcPng.length + 21, 'pHYs adds exactly one 21-byte chunk');
      assert.deepStrictEqual([...bytes.slice(0, 8)], SIG, 'resolved blob carries the PNG magic bytes');
      assert.strictEqual(dv.getUint32(IDAT_AT), 9, 'pHYs payload length is 9');
      assert.strictEqual(String.fromCharCode(...bytes.slice(IDAT_AT + 4, IDAT_AT + 8)), 'pHYs', 'chunk type at the first-IDAT boundary');
      assert.strictEqual(dv.getUint32(IDAT_AT + 8), 4000, 'x pixels-per-meter = _pxPerCell / 0.005');
      assert.strictEqual(dv.getUint32(IDAT_AT + 12), 4000, 'y pixels-per-meter');
      assert.strictEqual(bytes[IDAT_AT + 16], 1, 'unit is the meter');
      assert.strictEqual(dv.getUint32(IDAT_AT + 17), crc32(bytes.slice(IDAT_AT + 4, IDAT_AT + 17)), 'CRC matches the independent CRC-32 over type+payload');
      assert.deepStrictEqual([...bytes.slice(0, IDAT_AT)], [...srcPng.slice(0, IDAT_AT)], 'bytes before the insertion unchanged');
      assert.strictEqual(String.fromCharCode(...bytes.slice(IDAT_AT + 25, IDAT_AT + 29)), 'IDAT', 'IDAT follows the inserted chunk');
      assert.deepStrictEqual([...bytes.slice(IDAT_AT + 21)], [...srcPng.slice(IDAT_AT)], 'tail after the insertion unchanged');
      // the export bitmap is released inside the toBlob callback, not at GC
      assert.strictEqual(exportCanvases[0].width, 0, 'export bitmap released (width=0) once toBlob answers');

      // Color profiles and other valid headers can push IDAT past the
      // small prefix. Read only chunk headers, not their payloads or IDAT.
      const header=Uint8Array.from([...SIG,...chunk('IHDR',new Uint8Array(13)),
        ...chunk('iTXt',new Uint8Array(8192))]);
      const image=Uint8Array.from([...chunk('IDAT',new Uint8Array(131072).fill(42)),...chunk('IEND',new Uint8Array(0))]);
      const reads=[];
      class BoundedBlob extends globalThis.Blob {
        arrayBuffer(){throw new Error('do not read the compressed image into an array')}
        slice(start,end){
          const part=super.slice(start,end),read=part.arrayBuffer;
          part.arrayBuffer=function(){reads.push([start,end,part.size]);return read.call(part)};
          return part;
        }
      }
      const later=new BoundedBlob([header,image],{type:'image/png'});
      global.document.createElement=()=>{const c=new MockCanvas();c._blob=later;return c};
      const exact=new Uint8Array(await (await r.exportPngBlob({counts:[]})).arrayBuffer());
      assert.deepStrictEqual(reads,[[0,1024,1024],[header.length,header.length+8,8]],'only 1032 header bytes requested');
      assert.deepStrictEqual(exact,Uint8Array.from([...header,...bytes.slice(IDAT_AT,IDAT_AT+21),...image]));
      const stockDensity=Uint8Array.from([0,0,14,196,0,0,14,196,1]); // 96 dpi on both axes
      const withDensity=new globalThis.Blob([
        srcPng.slice(0,33),chunk('pHYs',stockDensity),srcPng.slice(33)
      ],{type:'image/png'});
      global.document.createElement=()=>{const c=new MockCanvas();c._blob=withDensity;return c};
      const single=new Uint8Array(await (await r.exportPngBlob({counts:[]})).arrayBuffer());
      assert.deepStrictEqual(single,Uint8Array.from([
        ...srcPng.slice(0,33),...bytes.slice(IDAT_AT,IDAT_AT+21),...srcPng.slice(33)
      ]),'replace the platform density in place: only one valid pHYs, no other changed bytes');
      const missing=new globalThis.Blob([header],{type:'image/png'});
      global.document.createElement=()=>{const c=new MockCanvas();c._blob=missing;return c};
      assert.equal(await r.exportPngBlob({counts:[]}),missing,'do not append a fabricated IDAT to a bad file');

      // toBlob yields null (Safari 16M-px ceiling): the export REJECTS
      global.document.createElement = () => new MockCanvas(); // default _blob = null
      await assert.rejects(() => r.exportPngBlob({ counts: [] }),
        e => e instanceof Error && e.message === 'PNG 编码失败', 'toBlob null rejects the export');

      // physPng itself fails: degrade to the ORIGINAL blob — a print nicety
      // must never fail an export
      class UnreadableBlob extends globalThis.Blob { slice() { throw new Error('unreadable') } }
      const bad = new UnreadableBlob();
      global.document.createElement = () => { const c = new MockCanvas(); c._blob = bad; return c };
      const degraded = await r.exportPngBlob({ counts: [] });
      assert.strictEqual(degraded, bad, 'a physPng failure resolves with the original blob');
    } finally {
      global.document.createElement = prevCreate;
    }
  }
}

module.exports = main()
  .then(() => console.log('   export legend: swatch color never covers code/name text (all export sizes) + physPng pHYs/toBlob coverage'))
  .finally(() => {
    // (12-P2-3) restore (or delete) the swapped globals on BOTH paths
    if (_prevWin === undefined) delete global.window; else global.window = _prevWin;
    if (_prevDoc === undefined) delete global.document; else global.document = _prevDoc;
  });
