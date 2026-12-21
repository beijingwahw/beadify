/* Beadify · server-side OG preview renderer (zero-dependency)
   Turns a stored pattern row into a 1200×630 PNG for social share cards.
   - decodeIndices mirrors public/js/cloud.js (v1 1-byte / v2 2-byte cells)
   - palette resolution reuses the REAL brand tables from public/js/brands.js
     (same buildPalette the client used when encoding — indices stay in sync)
   - pixels come from lib/png.js (shared with tools/gen-icons.js) */
'use strict';
const { encodePng } = require('./png.js');

const OG_W = 1200, OG_H = 630;
const BG = [26, 22, 20];      // #1a1614 app background
const HOLE = [38, 34, 32];    // transparent cell

// base64 pattern payload -> Int32Array indices (null on any mismatch)
function decodeIndices(b64, len) {
  if (typeof b64 !== 'string' || !b64) return null;
  // 解码前先按 schema 校验字符串长度上限(P3):v1 正文恰 4*ceil(len/3)
  // 字符、v2 恰 4*ceil(len*2/3)——多一个字符都说明载荷与声明网格不符,
  // 直接 null。此前是先 Buffer.from 解码再比对字节长度,一个任意大的
  // base64(来自被篡改的 DB 行)会先完整解码成等比缓冲再整体丢弃——
  // 解压炸弹面。合法载荷(写入侧 validPatternData 的长度律 + 客户端
  // Cloud.encode)长度必然落在这两个值上,粗上限只会拦垃圾。
  const v2 = b64.slice(0, 3) === 'v2:';
  const body = v2 ? b64.slice(3) : b64;
  if (body.length > 4 * Math.ceil((v2 ? len * 2 : len) / 3)) return null;
  try {
    if (v2) {
      const bin = Buffer.from(body, 'base64');
      if (bin.length !== len * 2) return null;
      const out = new Int32Array(len);
      for (let i = 0; i < len; i++) {
        const v = bin[i * 2] | (bin[i * 2 + 1] << 8);
        out[i] = v === 65535 ? -1 : v;
      }
      return out;
    }
    const bin = Buffer.from(body, 'base64');
    if (bin.length !== len) return null;
    const out = new Int32Array(len);
    for (let i = 0; i < len; i++) {
      const v = bin[i];
      out[i] = v === 255 ? -1 : v;
    }
    return out;
  } catch (e) { return null; }
}

// lazy brand-table load (require(esm), node >= 20.19; brands.js pulls in
// colormath.js itself — same tables the client uses, indices stay in sync)
let BRANDS = null;
function brands() {
  if (!BRANDS) BRANDS = require('../public/js/brands.js');
  return BRANDS;
}

// invalid hex throws instead of silently rendering black: parseInt('zzz',16)
// is NaN and (NaN>>16)&255 === 0, which used to turn a bad palette entry into
// [0,0,0] with no trace. Input is trusted in practice — renderOg resolves the
// brand via brands BYID[id] || BYID.mard and buildPalette emits real hex — so
// this is the utility failing LOUDLY; server.js's OG route already wraps
// renderOg in try/catch (logged 404), never a crash.
function hexToRgb3(hex) {
  let h = String(hex).replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  // 长度先闸(P3):3 位已在上方展开为 6 位,剩下的任何长度都非法。
  // 'ab' 这类短串曾以 parseInt('ab',16) 部分解析出 [0,0,171] 的"自信
  // 错色"——正是下面的全串校验想拦的失败形态,长度不对就不必继续
  if (h.length !== 6) throw new Error('ogimage: invalid hex ' + String(hex));
  // full-string gate: parseInt('1zz',16) happily returns 1 — the partial
  // parse used to render a confidently wrong color, the exact failure the
  // NaN check below was meant to catch
  if (!/^[0-9a-fA-F]+$/.test(h)) throw new Error('ogimage: invalid hex ' + String(h));
  const n = parseInt(h, 16);
  if (Number.isNaN(n)) throw new Error('ogimage: invalid hex ' + String(h));
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// bead grid centered on the card; 1px seams when cells are big enough to read
//
// Rendering stays fully synchronous ON PURPOSE: this module is the pure,
// deterministic core (no event-loop awareness, trivially testable, reusable
// as lib/ogpool.js's sync fallback if the thread pool can't boot). The event
// loop never touches it in production anymore — server.js apiOgImage runs it
// on worker_threads (lib/ogpool.js, LRU-cached per id + rate-limited +
// in-flight dedupe), so the sync CPU below bills a render thread, not the
// server's responsiveness. THIS file still owns the allocation hot spot: the
// precomputed seam table below replaces a fresh 3-element array per seam
// pixel (up to ~756k allocations per render). png.js's deflateSync stays sync
// under the same division (comment there).
//
// 行缓冲复用(P3):rows 恒为 (OG_W*3+1)*OG_H ≈ 2.27MB,OG 尺寸是模块常量,
// 每渲染 alloc 一次纯属浪费。模块级单缓冲无竞争:worker_threads 各线程
// 持有独立的模块实例,单线程内本函数又是同步不可交错的;下方循环对缓冲
// 的每一字节(滤字节+全部像素)完整重写,复用不清零也不影响内容——
// encodePng 拿到的字节与全新 alloc 逐字节相同,PNG 输出逐字节不变
// (test/ogpool.test.js 的字节级断言与 test/og.test.js 的交替渲染断言
// 钉死这一点)。返回值不逃逸:renderOg 立即将其交给同步的 encodePng。
let ROWS_POOL = null;
function renderRows(idx, gw, gh, pal) {
  const margin = 60;
  const cell = Math.max(1, Math.floor(Math.min((OG_W - margin * 2) / gw, (OG_H - margin * 2) / gh)));
  const gwPx = cell * gw, ghPx = cell * gh;
  const ox = Math.floor((OG_W - gwPx) / 2), oy = Math.floor((OG_H - ghPx) / 2);
  const rgb = pal.map(e => hexToRgb3(e.hex));
  // seam (darkened bead-edge) colors, precomputed ONCE per palette with the
  // exact same per-channel offsets the per-pixel path used — byte-identical
  // output, minus the per-pixel array allocation
  const seam = rgb.map(c => [Math.max(0, c[0] - 24), Math.max(0, c[1] - 22), Math.max(0, c[2] - 20)]);
  const rows = ROWS_POOL || (ROWS_POOL = Buffer.alloc((OG_W * 3 + 1) * OG_H));
  for (let y = 0; y < OG_H; y++) {
    const off = y * (OG_W * 3 + 1);
    rows[off] = 0; // filter: none
    for (let x = 0; x < OG_W; x++) {
      let c = BG;
      const gx = Math.floor((x - ox) / cell), gy = Math.floor((y - oy) / cell);
      if (gx >= 0 && gy >= 0 && gx < gw && gy < gh) {
        const v = idx[gy * gw + gx];
        if (v >= 0 && v < rgb.length) {
          // inner square leaves a 1px seam when the cell is readable
          const inset = cell >= 6 ? 1 : 0;
          const lx = x - ox - gx * cell, ly = y - oy - gy * cell;
          if (lx >= inset && ly >= inset && lx < cell - inset && ly < cell - inset) c = rgb[v];
          else c = seam[v]; // precomputed darkened edge — no per-pixel allocation
        } else {
          c = HOLE;
        }
      }
      rows[off + 1 + x * 3] = c[0];
      rows[off + 2 + x * 3] = c[1];
      rows[off + 3 + x * 3] = c[2];
    }
  }
  return rows;
}

// row: {data, grid_w, grid_h, brand, tier, nospec} -> PNG Buffer | null
function renderOg(row) {
  const gw = row.grid_w | 0, gh = row.grid_h | 0;
  if (!(gw >= 1 && gh >= 1 && gw <= 256 && gh <= 256)) return null;
  const idx = decodeIndices(row.data, gw * gh);
  if (!idx) return null;
  const B = brands();
  const brand = B.byId(row.brand || 'mard');
  const nospec = row.nospec !== false;
  const tiers = brand.tiers(nospec);
  let tier = row.tier | 0;
  if (!tiers.includes(tier)) tier = tiers[tiers.length - 1]; // same snap the client applies
  const pal = brand.buildPalette(tier, nospec);
  return encodePng(OG_W, OG_H, renderRows(idx, gw, gh, pal));
}

module.exports = { decodeIndices, renderOg, hexToRgb3, OG_W, OG_H };
