'use strict';
const assert=require('node:assert/strict');
const B=require('../public/js/brands.js');
const CM=require('../public/js/colormath.js');
const BP=require('../public/js/pipeline.js');

const pal=CM.buildPaletteCtx(B.byId('mard').buildPalette(96,true));
const w=29,h=19,n=w*h;
const src=new Uint8ClampedArray(4*n);
for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const i=(x+w*y)*4;
  src.set([Math.round(26+220*x/(w-1)),Math.round(33+198*y/(h-1)),(11*x+13*y)%256,(x<2&&y>16)?0:255],i);
}
const settings={src,gridW:w,gridH:h,maxColors:12,mode:'perfect',metric:'hellwig',dither:'fs',pal};
const crown={sweeps:2,rounds:1,passes:1};
function check(out,k,stock=null){
  const histogram=new Int32Array(pal.RGB.length);
  for(let i=0;i<n;i++){
    const v=out.result[i];
    if(src[i*4+3]<128)assert.equal(v,-1,'transparent cell stays empty');
    else{
      assert.ok(v>=0&&v<histogram.length,'catalog indices stay valid');
      histogram[v]++;
    }
  }
  assert.ok(histogram.reduce((c,v)=>c+Number(v>0),0)<=k,'global hard color count');
  if(stock){
    const debt=histogram.reduce((sum,num,c)=>sum+(stock[c]>=0?Math.max(0,num-stock[c]):0),0);
    assert.equal(out.out,debt,'shortage is calculated from the final design');
  }
  return histogram;
}

const features=[
  {crown,phys:true},
  {adaptive:true,phys:true},
  {crown,adaptive:true,phys:true},
  {apex:{sweeps:2,rounds:1},pel:true,repair:{rounds:1},hull:true,crown,adaptive:true,phys:true},
  {jps:{rounds:1},crown,adaptive:true,phys:true}
];
for(const f of features)check(BP.process({...settings,...f}),12);
const exact=BP.process({...settings,crown,adaptive:true,phys:true});
assert.ok(new Set(exact.result).size>6,'keeps real color choices, not a monochrome fallback');
assert.deepEqual(BP.process({...settings,crown,adaptive:true,phys:true}).result,exact.result,'hard limits are deterministic');

const stock=new Int32Array(pal.RGB.length);
stock[0]=120;stock[3]=-1;stock[8]=-1;
const instock=check(BP.process({...settings,crown,adaptive:true,phys:true,stock,maxColors:3,clean:true}),3,stock);
assert.ok(instock[0]<=120,'finite stock respected after quantization, compositing and cleanup');
for(let i=0;i<stock.length;i++)if(stock[i]===0)assert.equal(instock[i],0,'never picks an unavailable color when stock suffices');
check(BP.process({...settings,crown,adaptive:true,jps:{rounds:1},phys:true,stock,maxColors:3}),3,stock);

const emptyStock=new Int32Array(pal.RGB.length);
const needs=BP.process({...settings,crown,adaptive:true,phys:true,stock:emptyStock,maxColors:1});
check(needs,1,emptyStock);
assert.equal(needs.out,src.filter((v,i)=>i%4===3&&v>=128).length,'infeasible stock stays an honest shopping shortage');
console.log('color and inventory budgets: physical/raw/adaptive/crown/JPS + cleanup preserve the final limit and count actual shortages.');
