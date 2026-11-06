/* Beadify · zero-dependency PNG encoder (filter-0 RGB rows + zlib IDAT)
   Shared by tools/gen-icons.js (PWA icons) and lib/ogimage.js (OG previews). */
'use strict';
const zlib = require('node:zlib');

// CRC lookup table built once at module load (it used to be rebuilt inside
// every chunk() call — 3× per encoded PNG, ~2k iterations each)
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (const b of buf) crc = CRC_TABLE[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

// rows: prebuilt Buffer of h scanlines, each (w*3 + 1) bytes, filter byte 0
function encodePng(width, height, rows) {
  // 尺寸先断言:宽×高与 rows 长度不符时写出的 PNG 结构性损坏(IDAT 的
  // 行数/行长对不上 IHDR,要到解码端才炸)——在编码入口大声 throw
  const want = height * (width * 3 + 1);
  if (!Buffer.isBuffer(rows) || rows.length !== want) {
    throw new Error('png: rows must be a Buffer of height*(width*3+1)=' + want
      + ' bytes for ' + width + 'x' + height + ', got '
      + (Buffer.isBuffer(rows) ? rows.length + ' bytes' : typeof rows));
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 2;   // color type: RGB
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    // level 6 is zlib's quality/speed knee: same ballpark size as 9 but far
    // less thread time per render. Deliberately kept synchronous: OG renders
    // run on worker_threads (lib/ogpool.js), so this bills a render thread,
    // not the event loop — see lib/ogimage.js renderRows for the split.
    chunk('IDAT', zlib.deflateSync(rows, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

module.exports = { crc32, chunk, encodePng };
