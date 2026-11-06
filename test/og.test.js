'use strict';
/* OG preview pipeline: PNG encoder structure (incl. the P3 rows-size gate),
   pattern decoding (incl. the P3 oversized-payload bomb guard), pixel-exact
   rendering (geometry derived from OG.OG_W/OG_H exports + byte-identical
   replays across the reused rows buffer), and the server-side routes
   (endpoint status codes + shell meta injection + HSTS-only-over-TLS) on a
   cloud-off server instance. */
const assert = require('node:assert');
const zlib = require('node:zlib');
const path = require('node:path');

const { encodePng, crc32 } = require('../lib/png.js');
const OG = require('../lib/ogimage.js');
assert.ok(OG, 'ogimage exported');

// ---- 1. PNG encoder structure ----
{
  const w = 3, h = 2;
  const rows = Buffer.alloc((w * 3 + 1) * h);
  rows.fill(7, 1); // distinct payload
  const png = encodePng(w, h, rows);
  assert.ok(png.slice(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), 'PNG signature');
  assert.strictEqual(png.readUInt32BE(8), 13, 'IHDR length');
  assert.strictEqual(png.toString('ascii', 12, 16), 'IHDR', 'IHDR type');
  assert.strictEqual(png.readUInt32BE(16), w, 'IHDR width');
  assert.strictEqual(png.readUInt32BE(20), h, 'IHDR height');
  assert.strictEqual(png[24], 8, 'bit depth');
  assert.strictEqual(png[25], 2, 'color type RGB');
  // chunk CRC verifies over type+data (offset 29 = right after sig 8 + len 4 + type 4 + data 13)
  assert.strictEqual(png.readUInt32BE(29), crc32(png.subarray(12, 29)), 'IHDR CRC');
  const idatStart = png.indexOf(Buffer.from('IDAT'));
  const idatLen = png.readUInt32BE(idatStart - 4);
  const idat = png.subarray(idatStart + 4, idatStart + 4 + idatLen);
  const raw = zlib.inflateSync(idat);
  assert.strictEqual(raw.length, (w * 3 + 1) * h, 'IDAT inflates to scanlines');
  assert.strictEqual(raw[0], 0, 'filter byte 0');
  assert.ok(png.subarray(png.length - 8, png.length - 4).equals(Buffer.from('IEND')), 'IEND present');
  // rows 尺寸断言(P3):宽×高与缓冲长度不符必须在编码入口大声 throw,
  // 而不是写出要到解码端才炸的结构性坏 PNG
  assert.throws(() => encodePng(3, 2, Buffer.alloc(7)), /png: rows/, 'undersized rows buffer throws');
  assert.throws(() => encodePng(3, 2, Buffer.alloc(33)), /png: rows/, 'oversized rows buffer throws');
  assert.throws(() => encodePng(3, 2, new Uint8Array(20)), /png: rows/, 'non-Buffer rows throws');
}

// ---- 2. pattern decoding (roundtrip against the client encoder) ----
const { Cloud: C } = require('../public/js/cloud.js'); // require(esm)
const B = require('../public/js/brands.js');
{
  const idx = new Int32Array([0, -1, 1, 253, 254, 65534, -1, 2]);
  const dec = OG.decodeIndices(C.encode(idx), idx.length);
  assert.deepStrictEqual(Array.from(dec), Array.from(idx), 'v1/v2 auto-detect decode roundtrip');
  assert.strictEqual(OG.decodeIndices(C.encode(new Int32Array([0, 253, -1])), 5), null, 'length mismatch -> null');
  assert.strictEqual(OG.decodeIndices(null, 4), null, 'null payload -> null');
}

// ---- 3. pixel-exact rendering ----
function pixels(buf) {
  // tiny helper: decode our own known-good structure (RGB, filter 0)
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  const at = buf.indexOf(Buffer.from('IDAT'));
  const data = zlib.inflateSync(buf.subarray(at + 4, at + 4 + buf.readUInt32BE(at - 4)));
  return { w, h, get(x, y) { const o = y * (w * 3 + 1) + 1 + x * 3; return [data[o], data[o + 1], data[o + 2]]; } };
}
{
  // 2x2 pattern: red | transparent / green | red — brand 'mard' tier snaps to a
  // palette containing our chosen codes; use codes we look up from the real palette
  const idx = new Int32Array([0, -1, 1, 0]);
  const png = OG.renderOg({ data: C.encode(idx), grid_w: 2, grid_h: 2, brand: 'mard', tier: 96, nospec: true });
  assert.ok(png, 'renderOg produced a PNG');
  const px = pixels(png);
  // 尺寸从模块导出取值(P3):手抄 1200/630 会在 og 卡片改尺寸时静默漂移
  assert.strictEqual(px.w, OG.OG_W, 'OG width from the module export');
  assert.strictEqual(px.h, OG.OG_H, 'OG height from the module export');
  const corner = px.get(5, 5); // far outside the centered grid
  assert.deepStrictEqual(corner, [26, 22, 20], 'card background #1a1614');
  // 几何双向钉死(P3):MARGIN 与 renderRows 内部留白一致,cell/ox/oy 按
  // 渲染器同款公式从 OG.OG_W/OG_H 推导——任一侧改动都会先在此变红,
  // 而不是继续命中手抄的 345/255/60 旧值
  const MARGIN = 60, GW = 2, GH = 2;
  const cell = Math.max(1, Math.floor(Math.min((OG.OG_W - MARGIN * 2) / GW, (OG.OG_H - MARGIN * 2) / GH)));
  const ox = Math.floor((OG.OG_W - cell * GW) / 2), oy = Math.floor((OG.OG_H - cell * GH) / 2);
  const pal = B.byId('mard').buildPalette(96, true);
  const hexRgb = h => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const bead = (col, row) => px.get(ox + col * cell + (cell >> 1), oy + row * cell + (cell >> 1));
  const p0 = hexRgb(pal[0].hex), p1 = hexRgb(pal[1].hex);
  assert.deepStrictEqual(bead(0, 0), p0, 'cell (0,0) uses palette[0]');
  assert.deepStrictEqual(bead(1, 1), p0, 'cell (1,1) uses palette[0]');
  assert.deepStrictEqual(bead(0, 1), p1, 'cell (0,1) uses palette[1]');
  assert.deepStrictEqual(bead(1, 0), [38, 34, 32], 'transparent cell renders hole color');
  // decode failure -> null (server 404s)
  assert.strictEqual(OG.renderOg({ data: '###', grid_w: 2, grid_h: 2, brand: 'mard' }), null, 'corrupt data -> null');
  assert.strictEqual(OG.renderOg({ data: 'AAAA', grid_w: 0, grid_h: 2 }), null, 'bad dims -> null');
  // 超长载荷在解码前就被拒(P3):4M 字符的 base64 声明 4 cells——schema
  // 长度粗上限直接 null,不再先解码成等比缓冲再丢弃
  assert.strictEqual(OG.decodeIndices('A'.repeat(4 << 20), 4), null, 'oversized base64 refused (bomb guard)');
  assert.strictEqual(OG.decodeIndices('v2:' + 'A'.repeat(4 << 20), 4), null, 'oversized v2 payload refused too');
  // hexToRgb3 contract (02-P2-18): bad hex must throw, not silently parse to
  // [0,0,0] — (NaN>>16)&255 === 0 used to turn a bad palette entry into black
  assert.throws(() => OG.hexToRgb3('zzz'), /ogimage: invalid hex/, 'invalid hex throws loudly');
  assert.deepStrictEqual(OG.hexToRgb3('#0a0b0c'), [10, 11, 12], '6-digit hex parses');
  assert.deepStrictEqual(OG.hexToRgb3('abc'), [170, 187, 204], '3-digit hex expands');
  // 长度非 3/6 必须抛(P3):'ab' 曾以 parseInt 部分解析出 [0,0,171] 的
  // "自信错色"——同样违背 throw 契约
  assert.throws(() => OG.hexToRgb3('ab'), /ogimage: invalid hex/, '2-digit hex throws (was [0,0,171])');
  assert.throws(() => OG.hexToRgb3('abcd'), /ogimage: invalid hex/, '4-digit hex throws');
  assert.throws(() => OG.hexToRgb3('#12345'), /ogimage: invalid hex/, '5-digit hex throws');
  assert.throws(() => OG.hexToRgb3(''), /ogimage: invalid hex/, 'empty hex throws');
  // seam pixel (cell edge) = palette color darkened by the fixed offsets —
  // pins the precomputed seam table to the original formula (02-P2-17)
  const seamOf = c => [Math.max(0, c[0] - 24), Math.max(0, c[1] - 22), Math.max(0, c[2] - 20)];
  assert.deepStrictEqual(px.get(ox, oy), seamOf(p0), 'cell edge renders seam color');

  // ---- 行缓冲复用必须字节不变(P3):模块级 rows 池被复用时,同参渲染
  // 与"小图→大图→小图"交替渲染都要逐字节一致(缓冲被完整重写) ----
  {
    const rowA = { data: C.encode(idx), grid_w: 2, grid_h: 2, brand: 'mard', tier: 96, nospec: true };
    const bigIdx = new Int32Array(64 * 64);
    for (let i = 0; i < bigIdx.length; i++) bigIdx[i] = (i * 7) % 90;
    const rowB = { data: C.encode(bigIdx), grid_w: 64, grid_h: 64, brand: 'mard', tier: 96, nospec: true };
    const a1 = OG.renderOg(rowA), b1 = OG.renderOg(rowB), a2 = OG.renderOg(rowA), b2 = OG.renderOg(rowB);
    assert.ok(a1.equals(a2), 'small render byte-identical across an interleaved 64x64 render');
    assert.ok(b1.equals(b2), 'big render byte-identical on replay');
    assert.ok(!a1.equals(b1), 'distinct patterns render distinct PNGs');
    assert.ok(a1.equals(png), 'same params as the geometry fixture -> same bytes');
  }
}

// ---- 4. server routes on a cloud-off instance ----
// (12-P2-2) No fixed port, no parent-env mutation.
// - Port: server.js cannot report a kernel-assigned one (it logs the PORT env
//   value, and PORT=0 now fail-fasts via intEnv() in db.js instead of silently
//   becoming 3000), so
//   reserve an ephemeral port here (bind :0, read it, release) and hand it to
//   the child; the startup line "Beadify server on http://HOST:PORT" is parsed
//   back to confirm the child bound exactly that port.
// - Env: dbEnvClean strips every backend selector from the CHILD's env only —
//   the parent process.env is never touched.
const { PORTS, dbEnvClean, startServer } = require('./helpers.js');
const net = require('node:net');
function reservePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = s.address().port;
      s.close(() => resolve(port));
    });
  });
}
async function serverChecks() {
  // helpers.PORTS.og === 0 means "kernel-assigned ephemeral"; a nonzero value
  // there pins the port for debugging
  const port = PORTS.og === 0 ? await reservePort() : PORTS.og;
  const BASE = `http://127.0.0.1:${port}`;
  // helpers.startServer (P2-28): same banner-port verification as the
  // hand-rolled copy, plus a killTree on every failure path (timeout used to
  // reject and leak the orphan holding the reserved port)
  const srv = await startServer({
    script: path.join(__dirname, '..', 'server.js'),
    env: dbEnvClean(Object.assign({}, process.env, { PORT: String(port), HOST: '127.0.0.1' })),
    expectPort: port,
  });
  try {
    const UUID = '00000000-0000-0000-0000-000000000000';
    let r = await fetch(BASE + '/api/og/not-a-uuid.png');
    assert.strictEqual(r.status, 400, 'og bad id -> 400');
    r = await fetch(BASE + '/api/og/' + UUID + '.png');
    assert.strictEqual(r.status, 503, 'og without db -> 503');
    assert.strictEqual((await r.json()).code, 'db-disabled', 'og 503 code');

    // share-link shell injection
    r = await fetch(BASE + '/?p=' + UUID);
    assert.strictEqual(r.status, 200, 'shell with ?p= -> 200');
    const html = await r.text();
    assert.ok(html.includes(`property="og:image" content="${BASE}/api/og/${UUID}.png"`), 'og:image injected with absolute URL');
    assert.ok(html.includes('property="og:title"'), 'og:title injected');
    assert.ok(html.includes('summary_large_image'), 'twitter large card');
    assert.ok(!html.includes('<!--OG-->'), 'placeholder consumed');
    // non-uuid p -> no injection (placeholder stripped, no og:image duplication)
    r = await fetch(BASE + '/?p=zzz');
    const html2 = await r.text();
    assert.ok(!html2.includes('/api/og/'), 'invalid p gets no og injection');
    // plain shell keeps the static default og:image
    r = await fetch(BASE + '/');
    const html3 = await r.text();
    // absolute URL — crawlers do not resolve relative og:image; canonical
    // origin per deploy/dns.md
    assert.ok(html3.includes('content="https://doutu.design/assets/og-default.png"'), 'default og:image absolute');
    // the default og:image must actually BE 1200×630 like the static
    // og:image:width/height declaration — a 512² icon made size-cropping
    // scrapers render it oddly (P2-E). Read the IHDR straight off the PNG.
    {
      const fs = require('node:fs');
      const path = require('node:path');
      const png = fs.readFileSync(path.join(__dirname, '..', 'public', 'assets', 'og-default.png'));
      assert.strictEqual(png.readUInt32BE(16), OG.OG_W, 'og-default.png width matches OG.OG_W (and og:image:width)');
      assert.strictEqual(png.readUInt32BE(20), OG.OG_H, 'og-default.png height matches OG.OG_H (and og:image:height)');
    }

    // HSTS must NOT be sent over plain HTTP (regression: it used to be unconditional)
    r = await fetch(BASE + '/api/health');
    assert.strictEqual(r.headers.get('strict-transport-security'), null, 'no HSTS on http');
    // og route is a real API boundary: unknown /api/* still 404s
    r = await fetch(BASE + '/api/nope');
    assert.strictEqual(r.status, 404, 'unknown api still 404');
  } finally {
    srv.kill();
  }
}

module.exports = serverChecks().then(() =>
  console.log('   PNG structure/rows-gate + decode roundtrip/bomb-guard + pixel-exact OG (module-const geometry) + byte-identical rows reuse + routes + no-HSTS-on-http'));
