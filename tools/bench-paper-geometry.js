'use strict';
/* Exact A/B against a local checkout, no user files nor browser state. */
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs');
const {performance}=require('node:perf_hooks');
const {byId}=require('../public/js/brands.js');
const {loadPhoto}=require('./bench-craft.js');
const {buildPatternPDF:after}=require('../public/js/pdfwriter.js');
const {makePortableChart}=require('../public/js/portable-chart.js');
const C=require('../public/js/colormath.js');
const {process:solve}=require('../public/js/pipeline.js');
const {resampleLinear}=require('../public/js/resample.js');
const root=process.argv[2]&&path.resolve(process.argv[2]);
const input=process.argv[3]||path.join(__dirname,'../public/assets/sample-earth.jpg');
assert.ok(root,'usage: node tools/bench-paper-geometry.js ORIGINAL_CHECKOUT [PHOTO]');
const {buildPatternPDF:before}=require(path.join(root,'public/js/pdfwriter.js'));
const token={brand:'mard',tier:96,nospec:true};
const palette=byId(token.brand).buildPalette(token.tier,token.nospec),pal=C.buildPaletteCtx(palette);
const q=x=>+x.toFixed(2);
const mid=a=>a.slice().sort((x,y)=>x-y)[a.length>>1];
async function one(fn,o,order){
  const t=performance.now();const out=await fn(o);
  order.push(performance.now()-t);return out;
}
function jsonOptions(dims,photo){
  const [gridW,gridH]=dims,src=resampleLinear(photo.rgba,photo.w,photo.h,gridW,gridH);
  const {result:data}=solve({src,gridW,gridH,pal,mode:'basic'});
  return {name:'蓝色弹珠 · NASA',gridW,gridH,data,palette,paperLanguage:'zh-CN'};
}
async function run(){
  let checks=0;
  const cases=[[1,1,29],[29,29,29],[30,29,29],[33,40,29],[48,48,29],[58,48,29],[14,30,7],[29,64,29],[80,93,29]];
  for(const [w,h,boardSize] of cases)for(const type of [{}, {paperLanguage:'zh-CN',paperFormat:'letter',paperInk:'mono',paperPitchMm:6},
    {paperLanguage:'zh-CN',paperPitchMm:2.6}]){
    const o={gridW:w,gridH:h,boardSize,name:'精确等效',palette,
      data:Int32Array.from({length:w*h},(_,i)=>((Math.imul(i,13031)^i>>>3)%11===0)?-1:i%palette.length),deflate:null,...type};
    assert.deepEqual(await after(o),await before(o),w+'x'+h+' '+JSON.stringify(type));
    checks++;
  }
  const photo=loadPhoto(path.basename(input),input);
  if(process.env.BEADIFY_PAPER_PORTABLE){
    const o=jsonOptions([256,256],photo);
    fs.writeFileSync(process.env.BEADIFY_PAPER_PORTABLE,makePortableChart({indices:o.data,w:o.gridW,h:o.gridH,mode:'basic',token,palette}));
  }
  const rows=[];
  for(const [dims,paper,tag] of [
    [[48,48],{},'48×48 A4 color default'],
    [[128,96],{paperFormat:'letter',paperInk:'mono',paperPitchMm:6},'128×96 Letter 6mm mono'],
    [[256,256],{},'256×256 A4 color'],
    [[256,256],{deflate:null},'256×256 A4 raw vectors'],
    [[256,256],{paperFormat:'letter',paperInk:'mono',paperPitchMm:6,boardSubset:[1,2,3,10,11]},'256×256 Letter replacements (five boards)'],
  ]){
    const o={...jsonOptions(dims,photo),...paper};const old=[],fresh=[];
    assert.deepEqual(await before(o),await after(o),tag+' warm exact');
    let size=0;
    for(let i=0;i<5;i++){
      const original=i%2?null:await one(before,o,old);
      const current=await one(after,o,fresh);
      assert.deepEqual(original||await one(before,o,old),current,tag+' paired exact bytes');size=current.length;
    }
    const row={tag,bytes:size,oldMs:q(mid(old)),newMs:q(mid(fresh)),old:old.map(q),fresh:fresh.map(q)};
    rows.push(row);console.error(JSON.stringify(row));
  }
  console.log(JSON.stringify({node:process.version,syntheticExact:checks,rows},null,2));
}
run().catch(e=>{console.error(e);process.exitCode=1});
