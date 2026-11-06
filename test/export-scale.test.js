'use strict';
/* exportCanvas area-cap regression: the device-pixel cap used to shrink ONLY
   the bitmap while the painter kept drawing at the full sc× user-space scale,
   so oversized exports were silently clipped at the old bitmap edge instead
   of being scaled down whole (pattern and legend cut off mid-way). The fix
   folds the cap factor into ctx.scale; this test pins the invariant
   scale × user-space extent == bitmap size on both capped and uncapped paths.
   The user-space extent (tw,th) is captured from the legend background
   fillRect; the bitmap-space base fillRect is asserted to cover the whole
   bitmap (the opacity fix: round() can overshoot tw*sc by a fraction and a
   user-space-only fill left that fraction of the last column translucent). */
const assert = require('node:assert');

const hadWindow = global.window, hadDocument = global.document;
global.window = { devicePixelRatio: 1 };
class Mock2D {
  constructor(cv) {
    this.cv = cv; this.scales = []; this.fillRects = []; this.circles = 0; this.texts = 0;
    this.fillStyle = '#000'; this.strokeStyle = '#000'; this.font = '10px sans-serif';
    this.textAlign = 'start'; this.textBaseline = 'alphabetic'; this.lineWidth = 1;
  }
  measureText(t) { return { width: String(t).length * 6 } }
  scale(x, y) { this.scales.push([x, y]) }
  fillRect(x, y, w, h) { this.fillRects.push([x, y, w, h]) }
  fill() { this.circles++ }
  fillText() { this.texts++ }
  beginPath() {} moveTo() {} lineTo() {} stroke() {} arc() {} strokeRect() {}
}
class MockCanvas {
  constructor() { this.width = 300; this.height = 150; this.ctx = new Mock2D(this) }
  getContext() { return this.ctx }
}
global.document = { createElement: () => new MockCanvas() };

try {
  const { BeadRenderer } = require('../public/js/renderer.js');
  const { getPalette } = require('../public/js/colorscience.js');
  assert.ok(getPalette().length > 1, 'default palette present (MARD 96)');

  const MAX = BeadRenderer.MAX_BACK_PX;
  const renderer = new BeadRenderer(new MockCanvas(), {});

  function buildExport(gridW, gridH, cellSize) {
    renderer.cellSize = cellSize;
    // mostly-transparent grid keeps the paint loop cheap while cs × grid sizes
    // the canvas; two real beads exercise the bead + legend painters
    const data = new Int16Array(gridW * gridH).fill(-1);
    data[0] = 0; data[1] = 1;
    return renderer.exportCanvas({ counts: [[0, 2], [1, 5]] }, { data, w: gridW, h: gridH });
  }

  {
    // uncapped: scale is exactly (sc, sc) and the bitmap is sc× the user extent
    const exp = buildExport(12, 9, 14);
    const e = exp.ctx;
    assert.strictEqual(e.scales.length, 1, 'one scale call');
    assert.deepStrictEqual(e.scales[0], [2, 2], 'uncapped scale = (sc, sc)');
    // the pHYs stash (device px per bead cell — exportPngBlob turns it into the
    // PNG's physical print resolution) must be exactly cs×sc with NO cap factor
    assert.strictEqual(exp._pxPerCell, 14 * 2, 'uncapped _pxPerCell = cellSize × sc');
    // base fill paints the FULL bitmap in device px (pre-transform opacity fix)
    assert.deepStrictEqual(e.fillRects[0], [0, 0, exp.width, exp.height],
      'base fillRect covers the whole bitmap in device pixels');
    const [, ly, , lh] = e.fillRects[1]; // legend bg fillRect(0,bh+20,tw,legendH)
    const tw = e.fillRects[1][2], th = ly + lh;
    assert.ok(Math.abs(2 * tw - exp.width) <= 1, 'bitmap = scale × user width');
    assert.ok(Math.abs(2 * th - exp.height) <= 1, 'bitmap = scale × user height');
    assert.ok(exp.width * exp.height < MAX, 'precondition: small export is uncapped');
  }

  {
    // capped: 300×300 at cs=200 wants a ~120000² bitmap; the cap must shrink
    // the drawing TOO — the old code scaled (2,2) over a ~4100px bitmap and
    // silently clipped ~96% of the pattern
    const exp = buildExport(300, 300, 200);
    const e = exp.ctx;
    assert.strictEqual(e.scales.length, 1, 'one scale call');
    const [sx, sy] = e.scales[0];
    assert.strictEqual(sx, sy, 'uniform scale');
    assert.deepStrictEqual(e.fillRects[0], [0, 0, exp.width, exp.height],
      'base fillRect covers the whole bitmap in device pixels');
    const [, ly, , lh] = e.fillRects[1]; // legend bg: user extent = (w, y+h)
    const tw = e.fillRects[1][2], th = ly + lh;
    assert.ok(tw * 2 * th * 2 > MAX, 'precondition: uncapped extent would exceed the cap');
    assert.ok(exp.width * exp.height <= MAX, 'bitmap respects the area cap EXACTLY (floor post-cap dims)');
    assert.ok(Math.abs(sx * tw - exp.width) <= 1, 'scale folds the cap: scale × user width == bitmap width');
    assert.ok(Math.abs(sy * th - exp.height) <= 1, 'scale folds the cap: scale × user height == bitmap height');
    // the cap factor must reach the pHYs stash too: forgetting ks here made the
    // exported PNG claim its ORIGINAL (uncapped) physical resolution — the
    // print size comes out ks× too large on capped exports
    assert.ok(Math.abs(exp._pxPerCell - 200 * sx) < 1e-9, 'capped _pxPerCell = cellSize × sc × cap-factor (tracks the folded scale)');
    assert.ok(exp._pxPerCell < 200 * 2, 'the cap really shrank the per-cell resolution');
    assert.ok(e.circles > 0 && e.texts > 0, 'beads and legend actually painted');
  }

  console.log('   export scale: area cap folds into ctx.scale (capped + uncapped invariants)');
} finally {
  // restore globals for later suites in this shared process even on failure
  if (hadWindow === undefined) delete global.window; else global.window = hadWindow;
  if (hadDocument === undefined) delete global.document; else global.document = hadDocument;
}
