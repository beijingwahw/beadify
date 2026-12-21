'use strict';
const assert = require('node:assert');
// require(esm): public/js modules are real ESM (node >= 20.19)
const CM = require('../public/js/colormath.js');
assert.ok(CM, 'ColorMath exported');

// ---- deltaE2000 against the Sharma et al. 2005 published test dataset ----
// (values as reproduced by colour-science's Sharma2004 test; pair 14 is
// excluded there too: at exactly |Δh'|=180° the result is ulp-sensitive in
// atan2 and legitimately differs between platforms — 4.7461 or 4.8045)
const SHARMA = [
  [50.0000,2.6772,-79.7751, 50.0000,0.0000,-82.7485, 2.0425],
  [50.0000,3.1571,-77.2803, 50.0000,0.0000,-82.7485, 2.8615],
  [50.0000,2.8361,-74.0200, 50.0000,0.0000,-82.7485, 3.4412],
  [50.0000,-1.3802,-84.2814, 50.0000,0.0000,-82.7485, 1.0000],
  [50.0000,-1.1848,-84.8006, 50.0000,0.0000,-82.7485, 1.0000],
  [50.0000,-0.9009,-85.5211, 50.0000,0.0000,-82.7485, 1.0000],
  [50.0000,0.0000,0.0000, 50.0000,-1.0000,2.0000, 2.3669],
  [50.0000,-1.0000,2.0000, 50.0000,0.0000,0.0000, 2.3669],
  [50.0000,2.4900,-0.0010, 50.0000,-2.4900,0.0009, 7.1792],
  [50.0000,2.4900,-0.0010, 50.0000,-2.4900,0.0010, 7.1792],
  [50.0000,2.4900,-0.0010, 50.0000,-2.4900,0.0011, 7.2195],
  [50.0000,2.4900,-0.0010, 50.0000,-2.4900,0.0012, 7.2195],
  [50.0000,-0.0010,2.4900, 50.0000,0.0009,-2.4900, 4.8045],
  [50.0000,-0.0010,2.4900, 50.0000,0.0011,-2.4900, 4.7461],
  [50.0000,2.5000,0.0000, 50.0000,0.0000,-2.5000, 4.3065],
  [50.0000,2.5000,0.0000, 73.0000,25.0000,-18.0000, 27.1492],
  [50.0000,2.5000,0.0000, 61.0000,-5.0000,29.0000, 22.8977],
  [50.0000,2.5000,0.0000, 56.0000,-27.0000,-3.0000, 31.9030],
  [50.0000,2.5000,0.0000, 58.0000,24.0000,15.0000, 19.4535],
  [50.0000,2.5000,0.0000, 50.0000,3.1736,0.5854, 1.0000],
  [50.0000,2.5000,0.0000, 50.0000,3.2972,0.0000, 1.0000],
  [50.0000,2.5000,0.0000, 50.0000,1.8634,0.5757, 1.0000],
  [50.0000,2.5000,0.0000, 50.0000,3.2592,0.3350, 1.0000],
  [60.2574,-34.0099,36.2677, 60.4626,-34.1751,39.4387, 1.2644],
  [63.0109,-31.0961,-5.8663, 62.8187,-29.7946,-4.0864, 1.2630],
  [61.2901,3.7196,-5.3901, 61.4292,2.2480,-4.9620, 1.8731],
  [35.0831,-44.1164,3.7933, 35.0232,-40.0716,1.5901, 1.8645],
  [22.7233,20.0904,-46.6940, 23.0331,14.9730,-42.5619, 2.0373],
  [36.4612,47.8580,18.3852, 36.2715,50.5065,21.2231, 1.4146],
  [90.8027,-2.0831,1.4410, 91.1528,-1.6435,0.0447, 1.4441],
  [90.9257,-0.5406,-0.9208, 88.6381,-0.8985,-0.7239, 1.5381],
  [6.7747,-0.2908,-2.4247, 5.8714,-0.0985,-2.2286, 0.6377],
  [2.0776,0.0795,-1.1350, 0.9033,-0.0636,-0.5514, 0.9082],
];
for (const [L1,a1,b1,L2,a2,b2,exp] of SHARMA) {
  const got = CM.deltaE2000(L1,a1,b1,L2,a2,b2);
  assert.ok(Math.abs(got-exp) < 5e-4, `deltaE2000(${L1},${a1},${b1}) vs (${L2},${a2},${b2}) = ${got}, expected ${exp}`);
}

// ---- sRGB <-> Lab sanity ----
const white = CM.rgbToLab(255,255,255), black = CM.rgbToLab(0,0,0);
assert.ok(Math.abs(white[0]-100) < 0.5, 'white L*≈100');
assert.ok(Math.abs(black[0]) < 0.5, 'black L*≈0');
for (let v=0; v<=255; v+=5) {
  const rt = CM.linearToSrgb255(CM.srgbToLinear(v));
  assert.ok(Math.abs(rt-v) <= 1, `linear roundtrip ${v} -> ${rt}`);
}

// ---- srgbToLinear LUT contract: every 8-bit entry BIT-EQUALS the formula ----
// (the LUT is a hot-path optimization for integer channel inputs; a table
// built from anything but the exact formula would drift every Lab value
// downstream. Fractional inputs keep the formula path — the inverse stays a
// formula because its input is continuous and no table can represent it.)
{
  const formula = c => { c/=255; return c<=0.04045?c/12.92:Math.pow((c+0.055)/1.055,2.4) };
  for (let i=0; i<256; i++)
    assert.strictEqual(CM.srgbToLinear(i), formula(i), `LUT[${i}] === formula(${i})`);
  for (const v of [0.5, 17.25, 127.875, 200.3, 254.9])
    assert.strictEqual(CM.srgbToLinear(v), formula(v), `fractional input ${v} stays formula-exact`);
  assert.strictEqual(CM.srgbToLinear(-0.5), formula(-0.5), 'out-of-range input stays formula-exact');
}

// ---- Lab -> sRGB inverse: full-cube roundtrip must be exact ----
// (regression: the inverse first shipped with the D65 white point missing AND
// the linear-branch constant wrong — every color collapsed to near-black,
// which the metric+gamut-map pipeline path turned into a single-bead output)
// 【覆盖意图（P3 采样缝隙）】16.7M 全立方在测试时间内不可遍历；旧的固定
// 步长（r+=3/g+=7/b+=7）让每轴都漏掉大部分取值。改为互质轮转步长
// （i×5/11/17 mod 256：gcd=1 时 256 步取遍 0..255）——每轴全值覆盖、
// 组合分布均匀，总量保持在旧循环同一量级
{
  let worst = 0, wc = null;
  for (let i = 0; i < 256 * 48; i++) {
    const r = (i * 5) % 256, g = (i * 11) % 256, b = (i * 17) % 256;
    const lab = CM.rgbToLab(r, g, b);
    const back = CM.labToSrgb255(lab[0], lab[1], lab[2]);
    const d = Math.max(Math.abs(back[0]-r), Math.abs(back[1]-g), Math.abs(back[2]-b));
    if (d > worst) { worst = d; wc = [r, g, b, back]; }
  }
  assert.ok(worst === 0, `labToSrgb255 roundtrip exact (worst ${worst} at ${JSON.stringify(wc)})`);
  // 每轴取值必须被轮转步长取遍（覆盖声明成立的自检）
  for (const [step, label] of [[5, 'r'], [11, 'g'], [17, 'b']]) {
    const vals = new Set();
    for (let i = 0; i < 256; i++) vals.add((i * step) % 256);
    assert.strictEqual(vals.size, 256, `rotating stride ${step} covers every ${label} value 0..255`);
  }
}

// ---- hexToRgb 直接契约（P3）：3 位展开 / 6 位大小写 / null 全家桶 ----
// （此前本套件对 hexToRgb 只有 buildPaletteCtx 结构测试里的间接引用）
{
  assert.deepStrictEqual(CM.hexToRgb('#f00'), [255, 0, 0], '3-digit #f00 expands each nibble');
  assert.deepStrictEqual(CM.hexToRgb('abc'), [170, 187, 204], 'bare 3-digit expands (no # prefix)');
  assert.deepStrictEqual(CM.hexToRgb('#A0B0C0'), [160, 176, 192], '6-digit uppercase parses');
  assert.deepStrictEqual(CM.hexToRgb('#000000'), [0, 0, 0], 'black exact');
  for (const bad of ['#12345', '#ffff', '#1234567', 'ff 0000', '#gggggg', '', '#', '0xff0000', null, undefined, 123, NaN, {}, []])
    assert.strictEqual(CM.hexToRgb(bad), null, `malformed hex -> null: ${String(bad)}`);
  // 3 位展开必须逐分量等于 6 位写法（不是 parseInt 截断）
  for (const [s3, s6] of [['#0f8', '#00ff88'], ['#71c', '#7711cc']])
    assert.deepStrictEqual(CM.hexToRgb(s3), CM.hexToRgb(s6), `3-digit ${s3} === 6-digit ${s6} per channel`);
}

// ---- two-stage matcher == brute force (provable-bound correctness) ----
function mulberry32(seed){return function(){seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
const rnd = mulberry32(42);
const N = 120;
const LAB=[], CHR=[];
for (let i=0;i<N;i++){
  const lab=[rnd()*100, rnd()*256-128, rnd()*256-128];
  LAB.push(lab); CHR.push(Math.sqrt(lab[1]*lab[1]+lab[2]*lab[2]));
}
const matcher = CM.createMatcher(LAB,CHR);
function brute(L,a,b,allow){
  let best=-1,minD=Infinity;
  for(let i=0;i<N;i++){
    if(allow&&!allow(i))continue;
    const d=CM.deltaE2000(L,a,b,LAB[i][0],LAB[i][1],LAB[i][2]);
    if(d<minD){minD=d;best=i}
  }
  return {best,minD};
}
for (let t=0;t<400;t++){
  const L=rnd()*100, a=rnd()*256-128, b=rnd()*256-128;
  const got = matcher(L,a,b);
  const ref = brute(L,a,b,null);
  const dGot = CM.deltaE2000(L,a,b,LAB[got][0],LAB[got][1],LAB[got][2]);
  assert.ok(Math.abs(dGot-ref.minD) < 1e-9, `matcher tie-safe distance match (t=${t})`);
}
// with an availability predicate. The some(Boolean) guard keeps >=1 entry
// available, so brute always answers a candidate in here — the matcher's -1
// route has its own dedicated block below (it used to hide as a dead
// `ref.best<0` branch inside this loop: 120 coin flips never all land false)
const availMask = LAB.map(()=>rnd()<0.5);
if (availMask.some(Boolean)) {
  const am = CM.createMatcher(LAB,CHR,i=>availMask[i]);
  for (let t=0;t<200;t++){
    const L=rnd()*100, a=rnd()*256-128, b=rnd()*256-128;
    const got = am(L,a,b);
    const ref = brute(L,a,b,i=>availMask[i]);
    const dGot = CM.deltaE2000(L,a,b,LAB[got][0],LAB[got][1],LAB[got][2]);
    assert.ok(Math.abs(dGot-ref.minD) < 1e-9, `filtered matcher distance match (t=${t})`);
    assert.ok(availMask[got], 'filtered matcher respects predicate');
  }
}
// ---- matcher -1 contract: nothing available (P2-30) ----
// the old assertion was dead (see above); the -1 path IS reachable through
// the public API by passing an all-false allow() directly: the two-pointer
// seed walk skips every rejected candidate until both sides hit their L*
// boundary and the Infinity>=Infinity stop fires with seed still -1.
// pipeline's takeAt/takeRgb depend on exactly this answer to detect total
// exhaustion and fall back to OVERFLOW counting. The zero-entry palette
// (n===0 short-circuit) is the other -1 route.
{
  const none = CM.createMatcher(LAB,CHR,()=>false);
  for (let t=0;t<20;t++){
    const L=rnd()*100, a=rnd()*256-128, b=rnd()*256-128;
    assert.strictEqual(brute(L,a,b,()=>false).best,-1,`brute agrees nothing is available (t=${t})`);
    assert.strictEqual(none(L,a,b),-1,`all-filtered matcher answers -1 (t=${t})`);
  }
  const empty = CM.createMatcher([],[]);
  assert.strictEqual(empty(50,0,0),-1,'empty palette matcher answers -1');
}
console.log(`   ${SHARMA.length} Sharma pairs + 600 matcher fuzz checks + matcher -1 contract`);

// ---- buildPaletteCtx structure contract (regression guard) ----
// LAB is the only FLAT member (Float64Array n*3). RGB/LIN stay arrays of
// [r,g,b] triples INDEXED BY PALETTE ENTRY. The flat-LAB refactor once
// reindexed a consumer to RGB[v*3], read past the palette end for v>=n/3
// and silently killed saveLocal/doSave/restoreState (_resultAsSource).
const ENTRIES = ['#ff0000', '#00ff00', '#0000ff', '#804000', '#ffffff'].map((hex, i) => ({
  hex, code: 'C' + i, name: 'c' + i,
}));
const CTX = CM.buildPaletteCtx(ENTRIES);
assert.strictEqual(CTX.RGB.length, ENTRIES.length, 'RGB has one entry per palette color');
for (let i = 0; i < ENTRIES.length; i++) {
  assert.ok(Array.isArray(CTX.RGB[i]) && CTX.RGB[i].length === 3, `RGB[${i}] is a [r,g,b] triple`);
  assert.deepStrictEqual(CTX.RGB[i], CM.hexToRgb(ENTRIES[i].hex), `RGB[${i}] matches entry hex`);
}
assert.ok(CTX.LAB instanceof Float64Array && CTX.LAB.length === ENTRIES.length * 3, 'LAB is flat n*3');
// the exact consumer pattern that broke: every index (incl. >= n/3) must resolve
for (let v = 0; v < ENTRIES.length; v++) {
  const triple = CTX.RGB[v];
  assert.ok(triple && triple[0] !== undefined, `entry-indexed lookup RGB[${v}] resolves`);
}
console.log('   palette ctx structure: RGB triples / flat LAB pinned');

// ---- Into twins ≡ boxed forms, bit-identical (P1-8) ----
// pipeline.js's hot paths call ONLY the Into variants (rgbToLabInto in the
// sampler/gamut/medium tiers, linearToLabInto in the perfect tier's dither
// loop) while every reference/oracle test pins the boxed forms — an edit to
// one side of a twin pair used to sail through green. Strict === per
// component over a grid that exercises BOTH branches of the shared
// f(t)=cbrt/linear split (values below EPS_T≈0.008856 live on the grey ramp
// near black: srgbToLinear(10)≈0.003).
{
  const out = [0, 0, 0];
  const same = (label, args, boxed, into) => {
    into(out, ...args);
    const b = boxed(...args);
    assert.ok(out[0] === b[0] && out[1] === b[1] && out[2] === b[2],
      `${label} bit-identical at (${args.join(',')}) — got [${out}] vs [${b}]`);
  };
  const pts = [];
  for (let r = 0; r <= 255; r += 51) for (let g = 0; g <= 255; g += 51) for (let b = 0; b <= 255; b += 51) pts.push([r, g, b]);
  for (let v = 0; v <= 255; v += 17) pts.push([v, v, v]); // grey ramp crosses the cbrt/linear boundary
  pts.push([4, 4, 4], [10, 3, 2], [0, 0, 0], [255, 255, 255]);
  for (const p of pts) same('rgbToLabInto≡rgbToLab', p, CM.rgbToLab, CM.rgbToLabInto);
  // linearToLab receives Float64 block means from the advisor — those can
  // exceed [0,1] and the linear branch region needs coverage too
  const lins = pts.map(([r, g, b]) => [CM.srgbToLinear(r), CM.srgbToLinear(g), CM.srgbToLinear(b)]);
  lins.push([1.4, 0.02, -0.03], [0.005, 1.2, 0.9], [0.001, 0.002, 0.003]);
  for (const l of lins) same('linearToLabInto≡linearToLab', l, CM.linearToLab, CM.linearToLabInto);
  console.log(`   Into≡boxed: ${pts.length + lins.length} grid points, strict === all 3 components (rgbToLab/linearToLab pairs)`);
}
