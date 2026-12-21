'use strict';
const assert=require('node:assert/strict');
const {apex,makeCellCosts}=require('../public/js/apex.js');
const {champion}=require('../public/js/perceptual.js');
const {buildPaletteCtx}=require('../public/js/colormath.js');
const {byId}=require('../public/js/brands.js');
const {process:convert}=require('../public/js/pipeline.js');

const W=19,H=13,p=buildPaletteCtx(byId('mard').buildPalette(96,true));
const src=new Uint8ClampedArray(W*H*4);
for(let i=0;i<W*H;i++)src.set([(i*17)%255,(i*83)%255,(i*29)%255,i%7?255:0],i*4);
const shared={src,gridW:W,gridH:H,maxColors:12,metric:'hellwig',pal:p,mode:'perfect'};
const candidates={a:convert({...shared,dither:'fs'}).result,b:convert({...shared,dither:'blue'}).result};
const allColors=[...new Set([...candidates.a,...candidates.b].filter(x=>x>=0))];
const options={rounds:1,sweeps:2,k:4,radius:1,passes:1,colors:allColors};
const memo=makeCellCosts(src,p,W,H,allColors);
assert.equal(memo.values.length,W*H*allColors.length);
assert.equal(makeCellCosts(src,p,5000,4000,allColors),null,'allocation guard');
assert.equal(makeCellCosts(src,p,W,H,[...allColors,6578]),null,'unknown palette entry must bypass the memo');
const base=apex(candidates.a,src,p,W,H,options);
assert.deepEqual(apex(candidates.a,src,p,W,H,{...options,cellCosts:memo}),base);
const stored=memo.values.filter(x=>x>=0).length;
assert.ok(stored>0&&stored<memo.values.length);
assert.deepEqual(apex(candidates.b,src,p,W,H,{...options,cellCosts:memo}),apex(candidates.b,src,p,W,H,options));
const target=Uint8ClampedArray.from(src,v=>255-v);
assert.deepEqual(apex(candidates.a,target,p,W,H,{...options,cellCosts:memo}),apex(candidates.a,target,p,W,H,options),
  'a mismatched source is never read from the cache');
assert.deepEqual(champion(candidates,src,p,W,H,options),champion(candidates,src,p,W,H,{...options,memoCellCosts:false}),
  'exact benchmark switch preserves every metric, winner and peg');
console.log('CROWN/Apex cell-de memo: exact grids/reports across two seeds and alpha, stale-source guard, 4 MiB dense bound');
