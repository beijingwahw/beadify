'use strict';
const assert = require('node:assert');
require('../public/js/colormath.js');
require('../public/js/pipeline.js');
const CM = global.ColorMath, P = global.BeadPipeline;
assert.ok(P, 'BeadPipeline exported');

function makePal(hexes){
  const RGB = hexes.map(h=>CM.hexToRgb(h));
  const LAB = RGB.map(([r,g,b])=>CM.rgbToLab(r,g,b));
  const C = LAB.map(p=>Math.sqrt(p[1]*p[1]+p[2]*p[2]));
  const LIN = RGB.map(([r,g,b])=>[CM.srgbToLinear(r),CM.srgbToLinear(g),CM.srgbToLinear(b)]);
  return {RGB,LAB,C,LIN};
}
// red / green / blue / white / black palette
const pal = makePal(['#ff0000','#00ff00','#0000ff','#ffffff','#101010']);

// 8x8 image: left half red, right half blue, bottom row transparent
const W=8,H=8,src=new Uint8ClampedArray(W*H*4);
for(let y=0;y<H;y++)for(let x=0;x<W;x++){
  const i=(y*W+x)*4;
  if(y===H-1){src[i+3]=0;continue}
  const c=x<W/2?[255,0,0]:[0,0,255];
  src[i]=c[0];src[i+1]=c[1];src[i+2]=c[2];src[i+3]=255;
}

for (const mode of ['basic','medium','perfect']) {
  const out = P.process({src,gridW:W,gridH:H,mode,maxColors:0,stock:null,pal,onProgress:null});
  assert.strictEqual(out.result.length, W*H, mode+': result length');
  for(let i=0;i<W*H;i++){
    const v=out.result[i];
    if(Math.floor(i/W)===H-1){ assert.strictEqual(v,-1,mode+': transparent row'); }
    else { assert.ok(v>=0&&v<5,mode+': valid index'); }
  }
  // left half should be red(0), right half blue(2) for the opaque rows
  for(let y=0;y<H-1;y++)for(let x=0;x<W;x++){
    const v=out.result[y*W+x];
    assert.strictEqual(v, x<W/2?0:2, `${mode}: cell (${x},${y}) -> ${v}`);
  }
  assert.ok(typeof out.dither==='number'&&out.dither>0&&out.dither<=1, mode+': dither in (0,1]');
  assert.strictEqual(out.out,0,mode+': no overflow');
  assert.strictEqual(out.swaps,0,mode+': no swaps');
}

// determinism
const a=P.process({src,gridW:W,gridH:H,mode:'perfect',maxColors:0,stock:null,pal,onProgress:null});
const b=P.process({src,gridW:W,gridH:H,mode:'perfect',maxColors:0,stock:null,pal,onProgress:null});
assert.deepStrictEqual(Array.from(a.result),Array.from(b.result),'perfect mode deterministic');

// color-count limiting: at most K distinct beads
const grad=new Uint8ClampedArray(W*H*4);
for(let i=0;i<W*H;i++){const g=Math.round(255*i/(W*H-1));grad[i*4]=g;grad[i*4+1]=g;grad[i*4+2]=g;grad[i*4+3]=255}
const sub=P.process({src:grad,gridW:W,gridH:H,mode:'medium',maxColors:2,stock:null,pal,onProgress:null});
const used=new Set(Array.from(sub.result).filter(v=>v>=0));
assert.ok(used.size<=2,'maxColors=2 respected, got '+used.size);
assert.strictEqual(sub.sub,2,'subset size reported');

// stock: all-white image, only 10 white beads in stock -> 54 overflow
const white=new Uint8ClampedArray(W*H*4).fill(255); // RGBA all 255 (opaque white)
const stock=[0,0,0,10,0]; // [red,green,blue,white,black]
const st=P.process({src:white,gridW:W,gridH:H,mode:'medium',maxColors:0,stock,pal,onProgress:null});
assert.strictEqual(st.out, W*H-10, 'overflow count = pixels - stock');
assert.strictEqual(st.swaps, 0, 'no swaps when unconstrained pick is in stock');
for(let i=0;i<W*H;i++)assert.strictEqual(st.result[i],3,'white bead everywhere (overflow falls back to unconstrained)');

// stock substitution: red image but red exhausted -> swap to nearest available
const red=new Uint8ClampedArray(W*H*4);
for(let i=0;i<W*H;i++){red[i*4]=255;red[i*4+1]=0;red[i*4+2]=0;red[i*4+3]=255}
const stock2=[0,-1,-1,-1,-1]; // red out, others unlimited
const st2=P.process({src:red,gridW:W,gridH:H,mode:'medium',maxColors:0,stock:stock2,pal,onProgress:null});
assert.strictEqual(st2.out,0,'no overflow while alternatives exist');
assert.strictEqual(st2.swaps,W*H,'every pixel substituted');
assert.ok(Array.from(st2.result).every(v=>v!==0),'no red bead used');

// pickSubset shape
const idxs=P.pickSubset(grad,W,H,3,pal.LAB,CM.createMatcher(pal.LAB,pal.C));
assert.ok(Array.isArray(idxs)&&idxs.length<=3,'pickSubset <=K');
assert.strictEqual(new Set(idxs).size,idxs.length,'pickSubset unique');
for(let i=1;i<idxs.length;i++)assert.ok(idxs[i-1]<idxs[i],'pickSubset sorted');

// progress callback reaches 1
let last=-1;
P.process({src,gridW:W,gridH:H,mode:'perfect',maxColors:0,stock:null,pal,onProgress:p=>{last=p}});
assert.strictEqual(last,1,'progress ends at 1');
console.log('   3 modes x correctness + determinism + maxColors + stock(overflow/swap) + pickSubset');
