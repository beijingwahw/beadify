/* Beadify · PWA icon + default OG-card generator (zero-dependency PNG writer)
   Outputs public/assets/icon-192.png, icon-512.png (dark background + orange
   bead with a white highlight dot) and public/assets/og-default.png — the
   1200×630 site-default share card (bead grid in the same visual language),
   sized to EXACTLY match the static og:image:width/height declaration.
   Usage: node tools/gen-icons.js [--out <dir>]   （--out 覆写输出目录，测试用
          临时目录驱动；默认仓库 public/assets） */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { encodePng } = require('../lib/png.js');

// atomic write: tmp + rename, tmp name suffixed with the pid so two runs can
// never fight over one scratch file (a plain writeFileSync truncated the PNG
// on any mid-write crash — a corrupt icon/ground-truth asset). A failed
// write/rename deletes its own tmp on the way out (P3：失败路径不留
// .tmp-<pid> 残留)；崩溃残留由下方启动清扫收走
function writeFile(finalPath, buf) {
  const tmp = finalPath + '.tmp-' + process.pid;
  try {
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, finalPath);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* 已不存在 */ }
    throw e;
  }
}

function makePng(size) {
  const bg = [26, 22, 20], fg = [245, 166, 35], hi = [255, 240, 220];
  const cx = size / 2, cy = size / 2, r = size * 0.30;
  const hx = cx - r * 0.35, hy = cy - r * 0.35, hr = size * 0.085;
  const rows = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    const off = y * (size * 3 + 1);
    rows[off] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const dx = x - cx, dy = y - cy;
      let c = bg;
      if (dx * dx + dy * dy <= r * r) {
        const hdx = x - hx, hdy = y - hy;
        c = (hdx * hdx + hdy * hdy <= hr * hr) ? hi : fg;
      }
      rows[off + 1 + x * 3] = c[0];
      rows[off + 2 + x * 3] = c[1];
      rows[off + 3 + x * 3] = c[2];
    }
  }
  return encodePng(size, size, rows);
}

// 1200×630 share card: the default og:image used to be the 512² icon while
// the meta tags declared 1200×630 — scrapers that crop by declared size
// rendered it oddly. A bead grid keeps the same dark/bead identity.
function makeOgPng() {
  const W = 1200, H = 630;
  const bg = [26, 22, 20], hi = [255, 240, 220];
  const colors = [
    [245, 166, 35], [230, 73, 90], [94, 173, 136], [66, 135, 245], [242, 202, 92],
    [173, 108, 224], [88, 196, 221], [235, 118, 122], [140, 199, 94], [250, 163, 110],
    [196, 156, 224], [110, 178, 203], [245, 166, 35], [230, 73, 90], [94, 173, 136],
  ];
  const cols = 5, rws = 3, cell = 150, r = 50;
  const ox = (W - cols * cell) / 2 + cell / 2, oy = (H - rws * cell) / 2 + cell / 2;
  const beads = [];
  for (let gy = 0; gy < rws; gy++) for (let gx = 0; gx < cols; gx++) {
    beads.push({ cx: ox + gx * cell, cy: oy + gy * cell, c: colors[gy * cols + gx] });
  }
  const rows = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) {
    const off = y * (W * 3 + 1);
    rows[off] = 0; // filter: none
    for (let x = 0; x < W; x++) {
      let c = bg;
      for (const b of beads) {
        const dx = x - b.cx, dy = y - b.cy;
        if (dx * dx + dy * dy <= r * r) {
          const hdx = x - (b.cx - r * 0.35), hdy = y - (b.cy - r * 0.35);
          const hr = r * 0.30;
          c = (hdx * hdx + hdy * hdy <= hr * hr) ? hi : b.c;
          break;
        }
      }
      rows[off + 1 + x * 3] = c[0];
      rows[off + 2 + x * 3] = c[1];
      rows[off + 3 + x * 3] = c[2];
    }
  }
  return encodePng(W, H, rows);
}

const outIdx = process.argv.indexOf('--out');
const dir = path.resolve(outIdx >= 0 && outIdx + 1 < process.argv.length
  ? process.argv[outIdx + 1]
  : path.join(__dirname, '..', 'public', 'assets'));
fs.mkdirSync(dir, { recursive: true }); // 全新 checkout 无 assets/ 时不再裸 ENOENT
// 启动清扫：上次崩溃/失败遗留的 *.tmp-<pid> 先清掉（P3——崩溃残留曾是永久
// 垃圾，还可能被误当产物）。目录是本工具的写入领地，仅匹配数字 pid 后缀
for (const name of fs.readdirSync(dir)) {
  if (/\.tmp-\d+$/.test(name)) {
    fs.unlinkSync(path.join(dir, name));
    console.log(`swept stale ${name}`);
  }
}
for (const size of [192, 512]) {
  writeFile(path.join(dir, `icon-${size}.png`), makePng(size));
  console.log(`wrote public/assets/icon-${size}.png`);
}
writeFile(path.join(dir, 'og-default.png'), makeOgPng());
console.log('wrote public/assets/og-default.png');
