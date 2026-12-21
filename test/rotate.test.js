'use strict';
const assert = require('node:assert');
const { BeadRenderer } = require('../public/js/renderer.js');

// ---- rotateGrid: view rotation for the pattern renderer ----
// fixture: 3×2 row-major grid
//   0 1 2
//   3 4 5
const W = 3, H = 2;
const grid = () => new Int16Array([0, 1, 2, 3, 4, 5]);

{
  // 0° / 360° / null data → identity, input array returned unchanged
  const g = grid();
  assert.strictEqual(BeadRenderer.rotateGrid(g, W, H, 0).data, g);
  assert.strictEqual(BeadRenderer.rotateGrid(g, W, H, 360).data, g);
  assert.strictEqual(BeadRenderer.rotateGrid(g, W, H, -360).data, g);
  assert.strictEqual(BeadRenderer.rotateGrid(null, W, H, 90).data, null);
}

{
  // non-quarter-turn angles must throw instead of silently rendering a 270°
  // view (the old else-branch ate 45 and 90.5 as "270")
  for (const bad of [45, 90.5, -45, 1, 359.9]) {
    assert.throws(() => BeadRenderer.rotateGrid(grid(), W, H, bad),
      err => err instanceof RangeError && /multiple of 90, got -?\d/.test(err.message),
      `rot ${bad} -> RangeError`);
  }
  // negative multiples stay legal (normalized modulo 360)
  for (const ok of [-90, -180, -270, 450]) {
    const r = BeadRenderer.rotateGrid(grid(), W, H, ok);
    assert.strictEqual(r.data.length, W * H, `rot ${ok} normalized to a quarter turn`);
  }
}

{
  // 90° clockwise: the left column becomes the top row (dims swap → 2×3):
  //   3 0
  //   4 1
  //   5 2
  const r = BeadRenderer.rotateGrid(grid(), W, H, 90);
  assert.deepStrictEqual([...r.data], [3, 0, 4, 1, 5, 2]);
  assert.strictEqual(r.w, H); assert.strictEqual(r.h, W);
}

{
  // 180°:  5 4 3
  //        2 1 0   (dims unchanged)
  const r = BeadRenderer.rotateGrid(grid(), W, H, 180);
  assert.deepStrictEqual([...r.data], [5, 4, 3, 2, 1, 0]);
  assert.strictEqual(r.w, W); assert.strictEqual(r.h, H);
}

{
  // 270° (90° ccw): the right column becomes the top row (dims swap → 2×3):
  //   2 5
  //   1 4
  //   0 3
  const r = BeadRenderer.rotateGrid(grid(), W, H, 270);
  assert.deepStrictEqual([...r.data], [2, 5, 1, 4, 0, 3]);
  assert.strictEqual(r.w, H); assert.strictEqual(r.h, W);
}

{
  // typed-array kind is preserved (heatmap is Float32Array, grid Int16Array)
  const f = BeadRenderer.rotateGrid(new Float32Array([0, 0.5, 1, 1.5, 2, 2.5]), W, H, 90);
  assert.ok(f.data instanceof Float32Array);
  const i = BeadRenderer.rotateGrid(grid(), W, H, 90);
  assert.ok(i.data instanceof Int16Array);
}

{
  // every value maps 1:1 (permutation) under each quarter turn
  for (const rot of [90, 180, 270]) {
    const r = BeadRenderer.rotateGrid(grid(), W, H, rot);
    assert.deepStrictEqual([...r.data].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5], `rot ${rot} lost cells`);
    assert.strictEqual(r.data.length, W * H);
  }
}

{
  // four 90° turns (and 90+270) restore the original layout
  let r = { data: grid(), w: W, h: H };
  for (let k = 0; k < 4; k++) r = BeadRenderer.rotateGrid(r.data, r.w, r.h, 90);
  assert.deepStrictEqual([...r.data], [0, 1, 2, 3, 4, 5]);
  assert.strictEqual(r.w, W); assert.strictEqual(r.h, H);
  let a = BeadRenderer.rotateGrid(grid(), W, H, 90);
  a = BeadRenderer.rotateGrid(a.data, a.w, a.h, 270);
  assert.deepStrictEqual([...a.data], [0, 1, 2, 3, 4, 5]);
}

{
  // non-square grids keep per-cell correspondence: cell (x,y) lands where the
  // quarter-turn puts it — verify a single tracked cell for each rotation
  // (grid value 4 sits at real (1,1))
  const where = (arr, w, val) => { const i = [...arr].indexOf(val); return [i % w, Math.floor(i / w)]; };
  assert.deepStrictEqual(where(BeadRenderer.rotateGrid(grid(), W, H, 90).data, H, 4), [0, 1]);   // (1,1)→(h-1-y,x)=(0,1)
  assert.deepStrictEqual(where(BeadRenderer.rotateGrid(grid(), W, H, 180).data, W, 4), [1, 0]); // (1,1)→(w-1-x,h-1-y)=(1,0)
  assert.deepStrictEqual(where(BeadRenderer.rotateGrid(grid(), W, H, 270).data, H, 4), [1, 1]); // (1,1)→(y,w-1-x)=(1,1)
}

{
  // rot 的 NaN/±Infinity（P3 未钉）：NaN 是 falsy，`rot||0` 归一为 0 → 恒等
  // （与 undefined 同路径——视图层把「无值」当「不转」）；±Infinity 的
  // %360 是 NaN，落进非 90 倍数门，必须抛而不是静默成某个视图
  const g = grid();
  assert.strictEqual(BeadRenderer.rotateGrid(g, W, H, NaN).data, g, 'rot=NaN normalizes to identity (falsy || 0)');
  assert.strictEqual(BeadRenderer.rotateGrid(g, W, H, undefined).data, g, 'rot=undefined -> identity');
  for (const inf of [Infinity, -Infinity]) {
    assert.throws(() => BeadRenderer.rotateGrid(grid(), W, H, inf),
      err => err instanceof RangeError && /multiple of 90/.test(err.message),
      `rot ${inf} -> RangeError (NaN % 360 fails the quarter-turn gate)`);
  }
}

{
  // 零尺寸与非法维度（P3 未钉）：退化网格是合法输入——90° 的轴交换照常
  // 发生（(w,h) -> (h,w)），数据零长度、不抛；NaN/分数/负维度旧行为是
  // 循环零迭代后静默返回全零网格（自信的错数据），必须响亮失败
  const r0 = BeadRenderer.rotateGrid(new Int16Array(0), 0, 0, 90);
  assert.strictEqual(r0.data.length, 0, '0x0 rot 90: empty data, no throw');
  assert.strictEqual(r0.w, 0, '0x0 keeps w 0');
  assert.strictEqual(r0.h, 0, '0x0 keeps h 0');
  const rz = BeadRenderer.rotateGrid(new Int16Array(0), 3, 0, 90);
  assert.strictEqual(rz.w, 0, 'zero-area rot: w <- h');
  assert.strictEqual(rz.h, 3, 'zero-area rot: h <- w (axis swap still happens)');
  for (const [bw, bh] of [[NaN, NaN], [2.5, 1], [1, 2.5], [-1, 1], [1, -1]]) {
    assert.throws(() => BeadRenderer.rotateGrid(new Int16Array(0), bw, bh, 90),
      err => err instanceof RangeError && /non-negative integers/.test(err.message),
      `dims ${bw}x${bh} -> RangeError`);
  }
}

console.log('rotate.test.js: BeadRenderer.rotateGrid ok');
