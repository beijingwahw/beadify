'use strict';
const assert=require('node:assert/strict');
const H=require('../tools/bench-silhouette.js');

// Exhaustively exercise all 512 3×3 bit patterns against separate global
// component/holes measurements, embedded in multiple 5×5 borders.
for(const border of [0,1,2,3]){
  for(let bits=0;bits<512;bits++){
    const pat=new Uint8Array(25);
    for(let x=0;x<5;x++)for(let y=0;y<5;y++)if(x===0||x===4||y===0||y===4)
      pat[y*5+x]=border===3?(x+y)%2:border===2?Number(x<2):border;
    for(let j=0;j<9;j++)pat[(1+Math.floor(j/3))*5+1+j%3]=(bits>>j)&1;
    if(!H.simpleFlip(pat,5,5,12))continue;
    const before=H.signature(pat,5,5);
    pat[12]^=1;
    assert.deepEqual(H.signature(pat,5,5),before,`simple-point signature under ${bits} / ${border}`);
  }
}
function fixture(name,phase=0){
  const shape=H.shapes.find(item=>item[0]===name)[1];
  return H.compare(H.synthetic(name,shape,29,29,phase),29,29);
}
const bridge=fixture('thin-bridge');
assert.deepEqual(bridge.baseline.sig,[2,0]);
assert.deepEqual(bridge.holeGuard.s.sig,[1,0]);
assert.ok(bridge.holeGuard.flips<bridge.loose.s.beads-bridge.baseline.beads,'local repair changes fewer pegs');
const aperture=fixture('thin-aperture');
assert.deepEqual(aperture.holeGuard.s.sig,[1,1]);
assert.ok(aperture.localized.s.holeRecall<.12,'same topology alone can erase almost the entire hole');
assert.ok(aperture.holeGuard.s.holeRecall>.65,'extent guard keeps meaningful hole geometry');
const narrow=fixture('thin-ring');
assert.equal(narrow.holeGuard,null,'reject large occupancy swelling even if topology creates a closed ring');
const control=fixture('solid-ring');
assert.equal(control.holeGuard,null,'a good baseline remains untouched');
console.log('silhouette experiment: exhaustive local consistency; thin bridge repaired, long narrow hole retained, over-budget ring rejected.');
