'use strict';
/* (12-P2-9) Golden-image browser comparison — the OPTIONAL supplement to the
   geometry suites (legend / compare-image / shopping-image).
   Those suites drive the real painters against a mock 2D context whose
   measureText shares the tests' own font model (CJK = 1em, other = 0.62em),
   so they prove "layout follows measurement" but can never expose
   "measurement meets the REAL font". This gate renders the same painters in
   a real Chromium with real system fonts and compares the actual pixels
   against committed baselines.

   Opt-in by design — the repo installs ZERO dependencies for this:
     GOLDEN_IMAGE=1 node test/golden-image.test.js      (or --golden)
     GOLDEN_UPDATE=1 …                                   (or --update) rewrites baselines
   Requires playwright, installed SEPARATELY (never a package.json dep, so
   `npm install` stays untouched):
     npm i -D playwright && npx playwright install chromium
   Without the gate the file exits 0 immediately, so plain `npm test` stays
   green and fast.

   Baselines are machine/browser-local by nature (painters use generic
   sans-serif/monospace, so Skia + OS font versions shift pixels across
   environments): same machine + same browser reruns must be bit-identical —
   verified in-page by rendering every case twice — and the soft tolerance
   below only absorbs minor Skia/AA drift, never structural changes. After an
   INTENTIONAL painter change, review the .actual.png diff and regenerate with
   --update. On failure the live render is written next to the baseline as
   <case>.actual.png for eyeballing. */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { crc32, encodePng } = require('../lib/png.js');
const { PORTS, startServer } = require('./helpers');

const GATED = process.env.GOLDEN_IMAGE === '1' || process.argv.includes('--golden');
const UPDATE = process.env.GOLDEN_UPDATE === '1' || process.argv.includes('--update');
const GOLDEN_DIR = path.join(__dirname, 'golden');
// registered in the shared PORTS table (helpers.PORTS.golden) — this used to
// be an unregistered 3997 literal, invisible to the port registry (P3-16)
const PORT = PORTS.golden;
// pixel tolerance: a rerun on the same machine/browser is expected to be
// byte-identical; these only absorb small rasterizer/font-version drift.
// SOFT marks a pixel "off", HARD bounds how far ANY pixel may drift before
// the case fails regardless of ratio (structural change, not noise).
const SOFT_DELTA = 8, HARD_DELTA = 48, MAX_BAD_RATIO = 0.005;

// playwright is OPTIONAL and never in package.json — a missing module must
// read as "not installed", anything else (broken install) rethrows
function loadPlaywright() {
  try {
    return require('playwright');
  } catch (e) {
    if (e.code === 'MODULE_NOT_FOUND' && /Cannot find module 'playwright'/.test(e.message)) {
      console.error('golden-image: playwright is not installed (kept out of package.json on purpose).\n' +
        '  opt in with:  npm i -D playwright && npx playwright install chromium\n' +
        '  then rerun:   npm run test:golden');
      process.exit(1);
    }
    throw e;
  }
}

// dev-server.js serves public/ on loopback with the same MIME table as prod —
// the page imports the REAL ESM painter modules from their real URLs. Spawned
// via helpers.startServer (P2-28): same ready line + timeout, but every
// failure path (timeout included) killTree()s the child — the hand-rolled
// copy rejected and leaked the orphan holding PORT
function startDevServer() {
  return startServer({
    script: path.join(__dirname, '..', 'dev-server.js'),
    env: Object.assign({}, process.env, { PORT: String(PORT), HOST: '127.0.0.1' }),
    readyText: 'nocache server on',
    timeoutMs: 10000,
    label: 'golden-image: dev-server',
  });
}

// ---- baseline codec: baselines are written by lib/png.js (8-bit RGB,
// filter-0 rows), so the decoder only needs to read THAT subset — but it
// enforces signature, per-chunk CRC, IHDR shape and filter bytes strictly:
// a corrupted baseline must fail loudly, not "pass" via garbage pixels.
function writeBaseline(file, w, h, rgba) {
  assert.ok(rgba.length === w * h * 4, 'writeBaseline: rgba size');
  const rows = Buffer.alloc((w * 3 + 1) * h);
  let o = 0;
  for (let i = 0; i < w * h; i++) {
    if (i % w === 0) rows[o++] = 0; // per-scanline filter byte
    rows[o++] = rgba[i * 4]; rows[o++] = rgba[i * 4 + 1]; rows[o++] = rgba[i * 4 + 2];
  }
  fs.writeFileSync(file, encodePng(w, h, rows));
}
function readBaseline(file) {
  const buf = fs.readFileSync(file);
  assert.deepStrictEqual([...buf.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], 'baseline PNG signature');
  let off = 8, w = 0, h = 0, colorType = -1, bitDepth = -1, interlace = -1;
  const idats = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    assert.strictEqual(buf.readUInt32BE(off + 8 + len), crc32(Buffer.concat([buf.subarray(off + 4, off + 8), data])),
      `baseline chunk ${type} CRC matches`);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4);
      bitDepth = data[8]; colorType = data[9]; interlace = data[12];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
    off += 12 + len;
  }
  assert.strictEqual(bitDepth, 8, 'baseline is 8-bit');
  assert.strictEqual(colorType, 2, 'baseline is RGB (our encoder subset)');
  assert.strictEqual(interlace, 0, 'baseline is not interlaced');
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = w * 3 + 1;
  assert.strictEqual(raw.length, stride * h, 'baseline IDAT size matches IHDR');
  const rgb = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    assert.strictEqual(raw[y * stride], 0, `baseline row ${y}: only filter-0 supported (we wrote it)`);
    raw.copy(rgb, y * w * 3, y * stride + 1, (y + 1) * stride);
  }
  return { w, h, rgb };
}

// live rgba (Uint8Array) vs baseline rgb — returns {maxDelta, bad, badRatio}
function diffPixels(w, h, rgba, rgb) {
  let maxDelta = 0, bad = 0;
  for (let i = 0; i < w * h; i++) {
    let d = 0;
    for (let c = 0; c < 3; c++) {
      const v = Math.abs(rgba[i * 4 + c] - rgb[i * 3 + c]);
      if (v > d) d = v;
    }
    if (d > maxDelta) maxDelta = d;
    if (d > SOFT_DELTA) bad++;
  }
  return { maxDelta, bad, badRatio: bad / (w * h) };
}

// Everything that runs inside Chromium. Rendered in the page (not via
// page.screenshot) so the comparison targets the canvas backing store
// exactly — no compositing, no window chrome, deterministic viewport.
// Each case renders TWICE and the two bitmaps must be identical: the
// painters may not depend on hidden state (font-load timing, palette races).
const PAGE_SCRIPT = async () => {
  const [cmp, shop, ren, cs, brands] = await Promise.all([
    import('/js/compareimage.js'), import('/js/shoppingimage.js'),
    import('/js/renderer.js'), import('/js/colorscience.js'), import('/js/brands.js'),
  ]);
  await document.fonts.ready; // painters use system sans/mono — resolve first anyway
  cs.setPalette(brands.byId('mard').buildPalette(96, true));

  const pixels = cv => {
    const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
    let s = '';
    for (let i = 0; i < d.length; i += 0x8000) {
      s += String.fromCharCode.apply(null, d.subarray(i, i + 0x8000));
    }
    return { w: cv.width, h: cv.height, b64: btoa(s) };
  };
  const render2 = fn => {
    const a = pixels(fn()), b = pixels(fn());
    return { w: a.w, h: a.h, b64: a.b64, stable: a.w === b.w && a.h === b.h && a.b64 === b.b64 };
  };

  const MARD = brands.byId('mard');
  const cases = [];

  // 1) renderer.exportCanvas: bead grid + shaded beads + board overlay +
  //    measured legend cells (the exact legend.test.js main fixture)
  {
    const counts = [];
    for (let i = 0; i < 12; i++) counts.push([i, 12345 - i]);
    cases.push(['legend', render2(() => {
      const r = new ren.BeadRenderer(document.createElement('canvas'), {});
      const GW = 6, GH = 6, data = new Int32Array(GW * GH);
      for (let i = 0; i < data.length; i++) data[i] = i % 9;
      r.setData(data, GW, GH);
      r.setCellSize(14);
      return r.exportCanvas({ counts });
    })]);
  }

  // 2) compare card: CJK title/headers, source label+hex, 用量 numbers,
  //    per-target swatch/code/ΔE and green exact codes (mock-test fixture
  //    shape, targets trimmed to 3 brands to keep the card compact)
  {
    const others = brands.LIST.filter(b => b.id !== 'mard').slice(0, 3);
    const rows = [0, 1, 2, 3, 4, 5].map(i => {
      const entry = MARD.FULL[i % MARD.FULL.length];
      return { label: entry.code, hex: entry.hex, cnt: 57 + i,
        convs: others.map(b => { const r = b.convert(entry); return { code: r.entry.code, hex: r.entry.hex, dE: r.dE, strict: r.strict }; }) };
    });
    cases.push(['compare', render2(() => cmp.buildCompareImageCanvas({
      rows, srcName: 'MARD', usedTab: true, others: others.map(b => b.name), summary: '共 6 色 · 图纸用色',
    }))]);
  }

  // 3) shopping card, cross-brand: 品牌/图纸原色号 columns, CJK brand names,
  //    trailing-* stock, hot shortage numbers and the ellipsis fit() path
  {
    const rows = Array.from({ length: 10 }, (_, i) => ({
      entry: Object.assign({}, MARD.FULL[i % MARD.FULL.length], { brandName: i % 2 ? '小舞' : '黄豆豆' }),
      need: 10 + i, owned: i % 3 === 0 ? 0 : 2, unentered: i % 3 === 0,
      short: Math.max(0, 10 + i - (i % 3 === 0 ? 0 : 2)),
      sources: ['黄豆豆 A' + i, '黄豆豆 B' + i], strict: true, dE: 0,
    }));
    rows[0].sources = ['黄豆豆 A1', '黄豆豆 B2', '黄豆豆 C3', '黄豆豆 D4', '黄豆豆 E5', '黄豆豆 F6'];
    cases.push(['shopping', render2(() => shop.buildShoppingImageCanvas({
      rows, brandName: '混拼', cross: true, brandCol: true, unentered: true, summary: '共 10 种',
    }))]);
  }
  return cases;
};

async function main() {
  const pw = loadPlaywright();
  fs.mkdirSync(GOLDEN_DIR, { recursive: true });
  const server = await startDevServer();
  let browser = null;
  try {
    browser = await pw.chromium.launch({ headless: true });
    const page = await browser.newPage();
    // navigate to a REAL static file (inert JS text — the app shell is never
    // parsed, so no app boot, no SW registration, no palette churn), then
    // swap in a blank document: the origin stays, ES module imports resolve
    await page.goto(`http://127.0.0.1:${PORT}/js/cardpaint.js`, { waitUntil: 'load' });
    await page.setContent('<!doctype html><meta charset="utf-8"><title>golden</title>');
    const cases = await page.evaluate(PAGE_SCRIPT);
    assert.strictEqual(cases.length, 3, 'three golden cases rendered');

    let worst = { maxDelta: 0, badRatio: 0 };
    for (const [name, shot] of cases) {
      assert.ok(shot.stable, `${name}: two in-page renders differ — painter output is nondeterministic (font timing? shared state?)`);
      const rgba = Buffer.from(shot.b64, 'base64');
      assert.strictEqual(rgba.length, shot.w * shot.h * 4, `${name}: pixel payload matches dims`);
      for (let i = 3; i < rgba.length; i += 4) {
        assert.strictEqual(rgba[i], 255, `${name}: fully opaque render (alpha at byte ${i})`);
      }
      const file = path.join(GOLDEN_DIR, `${name}.png`);
      if (UPDATE) {
        writeBaseline(file, shot.w, shot.h, rgba);
        console.log(`   golden-image: wrote baseline ${name}.png (${shot.w}x${shot.h}) — review, then commit`);
        continue;
      }
      assert.ok(fs.existsSync(file), `${name}: no baseline at ${file} — generate one with --update first`);
      const base = readBaseline(file);
      assert.strictEqual(base.w, shot.w, `${name}: width matches baseline (${base.w} vs live ${shot.w})`);
      assert.strictEqual(base.h, shot.h, `${name}: height matches baseline (${base.h} vs live ${shot.h})`);
      const d = diffPixels(shot.w, shot.h, rgba, base.rgb);
      worst.maxDelta = Math.max(worst.maxDelta, d.maxDelta);
      worst.badRatio = Math.max(worst.badRatio, d.badRatio);
      const ok = d.maxDelta <= HARD_DELTA && d.badRatio <= MAX_BAD_RATIO;
      console.log(`   golden-image: ${name} ${ok ? 'ok' : 'DIFF'} ` +
        `(maxΔ=${d.maxDelta}, off>${SOFT_DELTA}: ${(d.badRatio * 100).toFixed(3)}% of ${shot.w}x${shot.h})`);
      if (!ok) {
        writeBaseline(path.join(GOLDEN_DIR, `${name}.actual.png`), shot.w, shot.h, rgba);
        assert.fail(`${name}: golden mismatch — live render saved as ${name}.actual.png next to the baseline. ` +
          'If the change is intentional, review it and rerun with --update.');
      }
    }
    if (UPDATE) console.log('   golden-image: baselines updated');
    else console.log(`   golden-image: ${cases.length}/${cases.length} cases match baselines ` +
      `(worst maxΔ=${worst.maxDelta}, worst off-ratio=${(worst.badRatio * 100).toFixed(3)}%; tolerances Δ≤${SOFT_DELTA} soft / ${HARD_DELTA} hard, ratio≤${MAX_BAD_RATIO * 100}%)`);
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.kill();
  }
}

if (GATED) {
  main().catch(e => { console.error(e && e.stack || e); process.exitCode = 1; });
} else {
  // ungated `npm test` run: opt-in gate, stay green and fast
  console.log('   golden-image: skipped (opt-in gate — npm run test:golden; needs optional playwright, see file header)');
}
