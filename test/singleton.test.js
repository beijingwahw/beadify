'use strict';
/* L5 manufacturing post-process: singleton cleanup + metrics.
   The headline canary is the BOUNDARY FIX (handoff finish_v2): a corner/edge
   singleton must be cleanable. The naive neighbor vote padded out-of-bounds
   cells with the bead's OWN color, so a boundary singleton always saw >=2
   self-votes and survived forever. cleanSingletons tallies ONLY real in-bounds
   neighbors, so a corner lone bead is repainted exactly like an interior one.
   Acceptance is MONOTONE (a pass is kept only if it strictly reduces the count)
   and the input grid is never mutated. */
const assert = require('node:assert');
const BP = require('../public/js/pipeline.js');
const CM = require('../public/js/colormath.js');

// ---- boundary counterexample: corner singleton surrounded by one color ----
{
  // 3x3, index 1 at the (0,0) corner; every real neighbor is color 0.
  // pad-edge self-votes would give {1:2, 0:2} and keep the singleton; the
  // real-neighbor mode sees {0:2} and cleans it.
  const grid = Int32Array.from([1, 0, 0, 0, 0, 0, 0, 0, 0]);
  const before = BP.singletonStats(grid, 3, 3);
  assert.strictEqual(before.singletons, 1, 'corner lone bead is one singleton component');
  assert.strictEqual(before.beads, 9, 'all nine cells hold a bead');
  const c = BP.cleanSingletons(grid, 3, 3);
  assert.strictEqual(c.result[0], 0, 'BOUNDARY FIX: corner singleton repainted to neighbor mode');
  assert.strictEqual(c.before, 1);
  assert.strictEqual(c.after, 0);
  assert.strictEqual(c.removed, 1);
  assert.strictEqual(grid[0], 1, 'cleanSingletons returns a NEW grid; input untouched');
}

// ---- interior singleton (the easy case the naive version already handled) ----
{
  const grid = Int32Array.from([0, 0, 0, 0, 1, 0, 0, 0, 0]);
  assert.strictEqual(BP.singletonStats(grid, 3, 3).singletons, 1);
  const c = BP.cleanSingletons(grid, 3, 3);
  assert.strictEqual(c.result[4], 0, 'interior singleton repainted');
  assert.strictEqual(c.after, 0);
}

// ---- singletonRate vs isolatedRate: a lone bead with NO neighbor ----
{
  // 2x2 with a single bead and three empty pegs (-1). It is a size-1 component
  // (singleton) but has no real neighbor, so it is NOT "isolated/surrounded".
  const grid = Int32Array.from([5, -1, -1, -1]);
  const st = BP.singletonStats(grid, 2, 2);
  assert.strictEqual(st.beads, 1);
  assert.strictEqual(st.singletons, 1);
  assert.strictEqual(st.isolated, 0, 'no neighbor => not isolated');
  assert.strictEqual(st.singletonRate, 1);
  assert.strictEqual(st.isolatedRate, 0);
  // nothing to borrow from: the lone bead is left alone (no repaint target)
  const c = BP.cleanSingletons(grid, 2, 2);
  assert.strictEqual(c.result[0], 5, 'lone bead on an empty board is preserved');
  assert.strictEqual(c.removed, 0);
  assert.strictEqual(c.after, 1);
}

// ---- monotone acceptance: an all-different 2x2 must NOT oscillate ----
// A simultaneous repaint of [0,1,2,3] swaps it to [1,0,0,1] (still 4 size-1
// components: the equal-color pairs are diagonal, not 4-connected). That pass
// does not reduce the count, so monotone acceptance REJECTS it and returns the
// input unchanged — the guard that stops cleanup from ping-ponging forever.
{
  const grid = Int32Array.from([0, 1, 2, 3]);
  const before = BP.singletonStats(grid, 2, 2).singletons;
  assert.strictEqual(before, 4, 'four all-different cells = four singletons');
  const c = BP.cleanSingletons(grid, 2, 2);
  assert.ok(c.after <= c.before, 'monotone: never increases the singleton count');
  assert.strictEqual(c.removed, c.before - c.after, 'removed accounting is exact');
  assert.strictEqual(c.after, 4, 'non-reducing oscillating pass is rejected, count stays 4');
  assert.strictEqual(c.removed, 0, 'nothing removed when no pass strictly reduces');
  assert.deepStrictEqual(Array.from(c.result), [0, 1, 2, 3], 'input preserved when the pass is rejected');
  const c2 = BP.cleanSingletons(grid, 2, 2);
  assert.deepStrictEqual(Array.from(c2.result), Array.from(c.result), 'deterministic');
}

// ---- a genuinely collapsible grid DOES reduce: one odd cell among three ----
{
  // [0,0,0,1]: cell3's real neighbors are cell1(0) and cell2(0) -> mode 0.
  // The repaint yields [0,0,0,0] (one size-4 component), a strict reduction.
  const grid = Int32Array.from([0, 0, 0, 1]);
  assert.strictEqual(BP.singletonStats(grid, 2, 2).singletons, 1);
  const c = BP.cleanSingletons(grid, 2, 2);
  assert.deepStrictEqual(Array.from(c.result), [0, 0, 0, 0], 'odd cell repainted to the neighbor mode');
  assert.strictEqual(c.before, 1);
  assert.strictEqual(c.after, 0);
  assert.strictEqual(c.removed, 1, 'a reducing pass is kept and accounted');
}

// ---- a same-color pair is NOT a singleton (component size 2) ----
{
  const grid = Int32Array.from([7, 7, -1, -1]);
  const st = BP.singletonStats(grid, 2, 2);
  assert.strictEqual(st.components, 1, 'the two adjacent 7s form one component');
  assert.strictEqual(st.singletons, 0, 'size-2 component is not a singleton');
  const c = BP.cleanSingletons(grid, 2, 2);
  assert.deepStrictEqual(Array.from(c.result), [7, 7, -1, -1], 'nothing to clean');
  assert.strictEqual(c.removed, 0);
}

// ---- empty grid is sane (no NaN rates) ----
{
  const st = BP.singletonStats(new Int32Array(0), 0, 0);
  assert.strictEqual(st.beads, 0);
  assert.strictEqual(st.singletonRate, 0);
  assert.strictEqual(st.isolatedRate, 0);
}

// ---- process({clean}) integration: opt-in, default off, bit-identical default ----
{
  const mkPal = rgb => {
    const RGB = rgb, n = RGB.length, LAB = new Float64Array(n * 3), LIN = [], C = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const [r, g, b] = RGB[i], l = CM.rgbToLab(r, g, b);
      LAB[i * 3] = l[0]; LAB[i * 3 + 1] = l[1]; LAB[i * 3 + 2] = l[2];
      LIN.push([CM.srgbToLinear(r), CM.srgbToLinear(g), CM.srgbToLinear(b)]);
      C[i] = Math.hypot(l[1], l[2]);
    }
    return { LAB, RGB, LIN, C };
  };
  const pal = mkPal([[255, 255, 255], [0, 0, 0], [255, 0, 0], [0, 0, 255], [0, 255, 0], [128, 128, 128]]);
  // noisy color source likely to leave singleton beads after matching
  const W = 12, H = 12, src = new Uint8ClampedArray(W * H * 4);
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let i = 0; i < W * H; i++) {
    const k = Math.floor(rnd() * 6), c = pal.RGB[k];
    src[i * 4] = c[0]; src[i * 4 + 1] = c[1]; src[i * 4 + 2] = c[2]; src[i * 4 + 3] = 255;
  }
  const off = BP.process({ src, gridW: W, gridH: H, mode: 'medium', pal });
  const off2 = BP.process({ src, gridW: W, gridH: H, mode: 'medium', pal, clean: false });
  assert.strictEqual(off.cleaned, 0, 'default reports zero cleaned');
  assert.deepStrictEqual(Array.from(off.result), Array.from(off2.result), 'clean:false === default (bit-identical)');
  const on = BP.process({ src, gridW: W, gridH: H, mode: 'medium', pal, clean: true });
  assert.ok(Number.isInteger(on.cleaned) && on.cleaned >= 0, 'clean:true reports a cleaned count');
  assert.strictEqual(on.result.length, W * H);
  const sOff = BP.singletonStats(off.result, W, H).singletons;
  const sOn = BP.singletonStats(on.result, W, H).singletons;
  assert.ok(sOn <= sOff, `cleanup never increases singletons (${sOn} <= ${sOff})`);
  assert.strictEqual(on.cleaned, sOff - sOn, 'cleaned count equals the singleton reduction');
  assert.ok(Array.from(on.result).every(v => v >= -1 && v < 6), 'all indices address the palette');
}

console.log('   singleton cleanup: boundary fix / monotone / lone-bead preserve / rates / process opt-in');