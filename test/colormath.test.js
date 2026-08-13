'use strict';
const assert = require('node:assert');
require('../public/js/colormath.js');
const CM = global.ColorMath;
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
// with an availability predicate
const availMask = LAB.map(()=>rnd()<0.5);
if (availMask.some(Boolean)) {
  const am = CM.createMatcher(LAB,CHR,i=>availMask[i]);
  for (let t=0;t<200;t++){
    const L=rnd()*100, a=rnd()*256-128, b=rnd()*256-128;
    const got = am(L,a,b);
    const ref = brute(L,a,b,i=>availMask[i]);
    if (ref.best<0){ assert.strictEqual(got,-1,'all-filtered returns -1'); continue; }
    const dGot = CM.deltaE2000(L,a,b,LAB[got][0],LAB[got][1],LAB[got][2]);
    assert.ok(Math.abs(dGot-ref.minD) < 1e-9, `filtered matcher distance match (t=${t})`);
    assert.ok(availMask[got], 'filtered matcher respects predicate');
  }
}
console.log(`   ${SHARMA.length} Sharma pairs + 600 matcher fuzz checks`);
