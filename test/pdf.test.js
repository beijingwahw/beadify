'use strict';
/* Board-sheet PDF writer: build real PDFs and validate them like a parser —
   header/trailer, page count, xref offsets pointing at real objects, and the
   inflated content streams carrying the expected vector ops. */
const assert = require('node:assert');
const zlib = require('node:zlib');
// require(esm): public/js modules are real ESM (node >= 20.19)
const PDF = require('../public/js/pdfwriter.js');
assert.ok(PDF, 'BeadPDF exported');

const BS = 29;
// 32x32 grid -> 2x2 boards (4 board pages + 1 cover)
const gridW = 32, gridH = 32;
const data = new Int32Array(gridW * gridH);
let beads = 0;
for (let i = 0; i < data.length; i++) {
  const x = i % gridW, y = (i - x) / gridW;
  data[i] = (x === 0 && y === 0) ? -1 : ((x + y) & 1);
  if (data[i] >= 0) beads++;
}
const palette = [{ code: 'A1', hex: '#faf4c8' }, { code: 'H7', hex: '#000000' }];
const zlibDeflate = u => new Uint8Array(zlib.deflateSync(Buffer.from(u)));

// decompress every content stream; returns concatenated plain content.
// NOTE: regex must run on a LATIN1 string — a Buffer coerces via UTF-8 and
// mangles the binary deflate bytes (offsets shift, inflate then fails).
function streamText(buf) {
  const latin = buf.toString('latin1');
  let out = '';
  const re = /stream\n([\s\S]*?)\nendstream/g;
  let m;
  while ((m = re.exec(latin))) {
    let u = Buffer.from(m[1], 'latin1');
    try { u = zlib.inflateSync(u); } catch (e) { /* uncompressed page */ }
    out += u.toString('latin1');
  }
  return out;
}

async function main() {
  // ---- compressed build with explicit zlib ----
  const bytes = await PDF.buildPatternPDF({
    name: '测试 pattern (1) \\ 阶段', gridW, gridH, data, palette, boardSize: BS,
    deflate: zlibDeflate,
  });
  const buf = Buffer.from(bytes);
  const head = buf.slice(0, 16).toString('latin1');
  assert.ok(head.startsWith('%PDF-1.4'), 'PDF header');
  // P2-12: the header is followed by the binary marker comment — '%' plus
  // four bytes >0x7F plus '\n' (six bytes total, offsets 9-14)
  assert.deepStrictEqual([...buf.slice(9, 15)], [0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a],
    'binary marker comment occupies bytes 9-14 after the header');
  assert.ok(buf.slice(-8).toString('latin1').includes('%%EOF'), 'EOF marker');
  assert.ok(buf.includes('/Filter /FlateDecode'), 'compressed streams flagged');

  // page count: 1 cover + 4 boards
  assert.strictEqual(buf.toString('latin1').match(/\/Count (\d+)/)[1], '5', 'cover + 4 board pages');

  // startxref -> xref table; every offset must land exactly on "N 0 obj"
  const latin = buf.toString('latin1');
  const xrefOff = Number(latin.match(/startxref\n(\d+)/)[1]);
  assert.strictEqual(buf.slice(xrefOff, xrefOff + 4).toString('latin1'), 'xref', 'startxref -> xref');
  const entries = [...latin.slice(xrefOff).matchAll(/^(\d{10}) 00000 n /gm)].map(m => Number(m[1]));
  assert.strictEqual(entries.length, 3 + 2 * 5, 'one xref entry per object (catalog/pages/font + 2/page)');
  entries.forEach((off, i) => {
    const objNum = i + 1;
    assert.ok(buf.slice(off, off + 12).toString('latin1').startsWith(objNum + ' 0 obj'),
      `xref entry ${objNum} -> byte ${off} lands on "${objNum} 0 obj"`);
  });
  // table integrity: the subsection header count and /Size must both equal
  // free-entry + one line per object — an off-by-one here used to emit a
  // trailing `0undefined … n` line that the \d{10} regex above silently skipped
  const xrefBlock = latin.slice(xrefOff);
  const xrefHead = xrefBlock.match(/^xref\n0 (\d+)\n/);
  assert.ok(xrefHead, 'xref subsection header parses');
  assert.strictEqual(xrefHead[1], String(entries.length + 1), 'subsection count = free entry + entries');
  assert.strictEqual(latin.match(/\/Size (\d+)/)[1], xrefHead[1], '/Size matches xref count');
  assert.ok(!xrefBlock.includes('undefined'), 'no bogus trailing xref entry');

  // ---- content semantics (inflated) ----
  const text = streamText(buf);
  const titles = text.match(/BOARD \d+\/\d+ - cols \d+-\d+ x rows \d+-\d+/g) || [];
  assert.strictEqual(titles.length, 4, 'one titled page per board');
  assert.ok(titles.includes('BOARD 1/4 - cols 1-29 x rows 1-29'), 'board 1 title range');
  assert.ok(titles.includes('BOARD 4/4 - cols 30-32 x rows 30-32'), 'partial board clamps ranges');
  assert.ok(text.includes('Beadify -'), 'cover title present');
  assert.ok(text.includes('BOARD MAP - left to right, then down'),'cover has physical board positions');
  const overview=/BOARD MAP[^\n]+\n([\s\S]*?)Unshaded positions/.exec(text)?.[1]||'';
  assert.deepEqual([...overview.matchAll(/Td \((\d+)\) Tj/g)].map(m=>Number(m[1])),[1,2,3,4],
    'printed map uses the same row-major labels as the pages');
  const xy=[...overview.matchAll(/ ([\d.]+) ([\d.]+) 24\.00 24\.00 re B/g)].map(m=>m.slice(1,3).map(Number));
  assert.equal(xy.length,4);
  assert.deepEqual(xy.map(([x,y])=>[x-xy[0][0],y-xy[0][1]]),[[0,0],[24,0],[0,-24],[24,-24]],'PDF board positions match labelled coordinates');
  const emptyTile=Buffer.from(await PDF.buildPatternPDF({
    name:'empty tile',gridW:4,gridH:1,data:new Int32Array([0,0,-1,-1]),palette,boardSize:2,deflate:null,
  })).toString('latin1');
  assert.match(emptyTile,/1 g 0\.42 G 0\.65 w [\d.]+ [\d.]+ 24\.00 24\.00 re B/,'empty tile is not shaded');
  assert.match(emptyTile,/BOARD 2\/2 - cols 3-4 x rows 1-1/,'empty tile still uses the same printed numbering');
  const sparseOpts={name:'empty tile',gridW:4,gridH:1,data:new Int32Array([0,0,-1,-1]),palette,boardSize:2,deflate:null};
  const reduced=Buffer.from(await PDF.buildPatternPDF({...sparseOpts,omitEmptyBoards:true})).toString('latin1');
  assert.match(reduced,/1 blank board page omitted/,'omission is explicit on the cover');
  assert.match(reduced,/BOARD 1\/2 - cols 1-2 x rows 1-1/,'the occupied board retains its original label');
  assert.doesNotMatch(reduced,/BOARD 2\/2 - cols/,'no empty board page in the optional edition');
  const noBeads={...sparseOpts,data:new Int32Array(4).fill(-1)};
  assert.deepEqual(await PDF.buildPatternPDF({...noBeads,omitEmptyBoards:true}),await PDF.buildPatternPDF(noBeads),
    'an all-empty manual chart is not silently converted into a cover-only file');
  // CJK stripped from the sanitized name; ASCII parens escaped
  assert.ok(text.includes('pattern \\(1\\) \\\\'), 'name sanitized: CJK gone, () and \\ escaped');
  // every bead = one 4-arc Bézier circle
  const curves = (text.match(/ c /g) || []).length;
  assert.strictEqual(curves, beads * 4, `bead circles: ${beads} beads x 4 arcs`);
  // legend entries carry codes with counts
  assert.ok(/\(1  A1 x \d+\) Tj/.test(text), 'legend code + count rendered');
  assert.ok(/THIS BOARD: 2 colors/.test(text), 'per-board legend header');
  // P1-6: the count text resets the fill color first (PDF glyphs paint with
  // the CURRENT fill — inheriting the swatch color made white/cream beads'
  // usage info invisible on white paper), and each swatch is stroked
  // (a white swatch had no edges either). Swatch ops are q/Q-isolated.
  assert.ok(/0\.15 0\.15 0\.15 rg BT \/F1 8\.5 Tf [\d.]+ [\d.]+ Td \(1  A1 x \d+\) Tj ET/.test(text),
    'legend text op sets its own dark fill before Tj');
  assert.ok(/10 10 re f 0\.75 0\.75 0\.75 RG 0\.5 w [\d.]+ [\d.]+ 10 10 re S Q/.test(text),
    'swatch filled, stroked and q/Q-isolated');
  // palette colors reach the content stream as fill ops
  assert.ok(text.includes('0.98 0.957 0.784 rg'), 'A1 hex -> rgb fill');
  assert.ok(text.includes('0 0 0 rg'), 'H7 hex -> rgb fill');
  // Exact one label per opaque cell, indexed consistently across every board.
  const labels=[...text.matchAll(/ Tm \((\d+)\) Tj/g)].map(m=>Number(m[1]));
  assert.strictEqual(labels.length,beads,'transparent cells are not labeled');
  assert.strictEqual(labels.filter(n=>n===1).length,data.filter(n=>n===0).length);
  assert.strictEqual(labels.filter(n=>n===2).length,data.filter(n=>n===1).length);
  assert.ok(/0 0 0 rg BT \/F1 [\d.]+ Tf\n[^\n]+ Tm \(1\) Tj/.test(text),'pale bead gets dark text');
  assert.ok(/1 1 1 rg BT \/F1 [\d.]+ Tf\n[^\n]+ Tm \(2\) Tj/.test(text),'dark bead gets white text');
  assert.ok(/\(2  H7 x \d+\) Tj/.test(text),'the same dark bead key resolves to its color code');

  const mixed=await PDF.buildPatternPDF({
    name:'mixed',gridW:4,gridH:1,data:new Int32Array([0,1,0,1]),
    palette:[{code:'MARD A1',hex:'#ddd'},{code:'MANMAN A1',hex:'#333'}],boardSize:2,deflate:null,
  });
  const indexed=streamText(Buffer.from(mixed));
  assert.strictEqual((indexed.match(/\(1  MARD A1 x /g)||[]).length,3);
  assert.strictEqual((indexed.match(/\(2  MANMAN A1 x /g)||[]).length,3);

  // ---- uncompressed fallback (deflate: null) ----
  const raw = await PDF.buildPatternPDF({
    name: 'a(b)c', gridW: 29, gridH: 29, data: new Int32Array(29 * 29).fill(0),
    palette, boardSize: 29, deflate: null,
  });
  const rawBuf = Buffer.from(raw);
  assert.ok(!rawBuf.includes('/Filter /FlateDecode'), 'no filter when uncompressed');
  assert.strictEqual(rawBuf.toString('latin1').match(/\/Count (\d+)/)[1], '2', 'cover + 1 board');
  assert.strictEqual(rawBuf.toString('latin1').match(/\/Size (\d+)/)[1], '8', 'uncompressed /Size = 3 objects + 1 pair + free head');
  assert.ok(rawBuf.toString('latin1').includes('a\\(b\\)c'), 'parens escaped in text');
  // whole uncompressed PDF must be ASCII outside the 6-byte binary marker
  // that follows the header (P2-12) — the base-14 font contract still holds
  // for every content byte
  for (let i = 0; i < rawBuf.length; i++) {
    if (i >= 9 && i <= 14) continue; // the marker comment
    assert.ok(rawBuf[i] <= 0x7f, `ASCII-only PDF bytes (marker aside) at offset ${i}`);
  }

  // ---- default deflate path (CompressionStream on node >= 17) ----
  // (12-P2-6) the browser-default build used to be validated by its %PDF
  // prefix only — it gets the same page-tree/xref checks as the other paths
  const dflt = await PDF.buildPatternPDF({
    name: 'x', gridW: 12, gridH: 8, data: new Int32Array(96).fill(0), palette,
  });
  const dTxt = Buffer.from(dflt).toString('latin1');
  assert.ok(dTxt.startsWith('%PDF-1.4'), 'default build valid');
  assert.strictEqual(dTxt.match(/\/Count (\d+)/)[1], '2', 'default path: cover + 1 board page tree');
  assert.strictEqual(dTxt.match(/\/Size (\d+)/)[1], '8', 'default path /Size = 3 objects + 1 pair + free head');
  assert.ok(dTxt.includes('/Filter /FlateDecode'), 'default path actually compresses streams');
  const xrefAt = dTxt.indexOf('xref');
  assert.ok(xrefAt > 0, 'default path has an xref table');
  assert.strictEqual(Number(dTxt.match(/startxref\s+(\d+)/)[1]), xrefAt,
    'default path startxref points exactly at the xref table');


// ---- P3 (C15): malformed palette hex degrades to ONE black swatch ----
// NaN used to flow into the content stream as `NaN rg` and strict validators
// rejected the WHOLE file over a single bad entry
{
  const bytes = await PDF.buildPatternPDF({
    name: 'badhex', gridW: 2, gridH: 2, data: new Int32Array([0, 1, 1, 0]), deflate: null,
    palette: [{ code: 'X1', hex: '#zzz' }, { code: 'X2', hex: '#010203' }],
    boardSize: 29,
  });
  const ascii = Buffer.from(bytes).toString('latin1');
  assert.ok(!ascii.includes('NaN'), 'no NaN leaks into the content stream');
  assert.ok(/0 0 0 rg/.test(ascii), 'malformed hex renders as a black swatch');
}

// ---- P3-13: deflate 输出回充校验——校验不过必须显式拒写 ----
// 坏的压缩流以前照样打上 /Filter /FlateDecode 写盘：PDF 能解析、每个阅读器
// inflate 失败、页面全空（内容静默缺失）。现在 assemble 会把压缩流 inflate
// 回来与原文对拍：不同即抛错，坏流不再产出「看似有效」的文件
{
  // (a) 合法 deflate 但内容不是原文（校验路径：sameBytes 不匹配 -> 显式抛错）
  const wrongContent = async () => zlib.deflateSync(Buffer.from('not the page content'));
  await assert.rejects(
    PDF.buildPatternPDF({ name: 'x', gridW: 12, gridH: 8, data: new Int32Array(96).fill(0), palette, deflate: wrongContent }),
    /压缩校验失败/,
    'valid-deflate-of-wrong-content is rejected with the explicit verify error');

  // (b) 根本不是 deflate 的字节（inflate 本身拒绝 -> 拒绝态上抛，同样不落盘）
  const garbage = async () => new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  await assert.rejects(
    PDF.buildPatternPDF({ name: 'x', gridW: 12, gridH: 8, data: new Int32Array(96).fill(0), palette, deflate: garbage }),
    'a garbage deflate stream never yields a written PDF');
}

  console.log(`   5-page PDF: xref exact, ${curves} arcs = ${beads} beads, compressed+uncompressed+default paths`);
}
module.exports = main().then(() => console.log('   board PDF: cover/boards/legend/sanitization verified'));
