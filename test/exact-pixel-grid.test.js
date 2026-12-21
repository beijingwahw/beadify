'use strict';
const assert=require('node:assert/strict');
const {compatibleUnit,pixelGrid,EXACT_PIXEL_LIMIT}=require('../public/js/exact-pixel-grid.js');

const colors=[[0,0,0,0],[18,102,219,255],[222,249,173,255],[92,125,32,255],[23,38,84,255]];
let seed=25101;
function rand(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed>>>16}
for(let q=0;q<64;q++){
  const gw=12+rand()%24,gh=12+rand()%18,k=2+rand()%6,w=gw*k,h=gh*k;
  const small=new Uint8ClampedArray(gw*gh*4),big=new Uint8ClampedArray(w*h*4);
  for(let i=0;i<gw*gh;i++)small.set(colors[(i<5?i:rand()%5)],i*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const j=(Math.floor(y/k)*gw+Math.floor(x/k))*4,p=(y*w+x)*4;
    big.set(small.subarray(j,j+4),p);
    if(!big[p+3])big.set([x%256,y%256,x^y],p);
  }
  const opaque=small.filter((v,i)=>i%4===3&&v===255).length;
  assert.deepEqual(compatibleUnit(big,w,h),{unit:k,columns:gw,rows:gh,opaqueCells:opaque});
  assert.deepEqual(pixelGrid(big,w,h,k),small,'fully transparent padding has no visible RGB information');
  const bad=big.slice();bad[7]=128;
  assert.equal(compatibleUnit(bad,w,h),null,'partial alpha is not simplified');
  const edge=big.slice();edge.set([3,229,44,255],4);assert.equal(compatibleUnit(edge,w,h),null,'an off-block opaque pixel defeats the proof');
  assert.equal(compatibleUnit(big,w,h-1),null,'reject incomplete shapes');
}
assert.equal(compatibleUnit(new Uint8ClampedArray(16*16*4),16,16),null,'fully transparent/flat has no grid structure');
assert.equal(compatibleUnit(new Uint8ClampedArray(30*30*4).fill(255),30,30),null,'do not suggest reducing a uniform patch to one pixel');
assert.equal(compatibleUnit({length:(EXACT_PIXEL_LIMIT+1)*4},1,EXACT_PIXEL_LIMIT+1),null,'large frames are declined before touching pixel bytes');
console.log('pixel grid: exact normalized tile reconstruction, no proposal for phase, alpha, shape or size violations');
