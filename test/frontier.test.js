'use strict';
const assert = require('node:assert');
// require(esm): public/js modules are real ESM (node >= 20.19)
const CM = require('../public/js/colormath.js');
const BP = require('../public/js/pipeline.js');
const FR = require('../public/js/frontier.js');
const AD = require('../public/js/advisor.js');

// 16-color palette spanning hues/lightness (same family as solver-pipeline)
const hexes=['#000000','#ffffff','#545a61','#c7cbd0','#d6322f','#8e1f28','#f0665a','#f08a2c',
             '#d9a21b','#f6d743','#3a7d44','#2f5fd6','#7a4b32','#e3b48c','#eeafa9','#5b2d8e'];
const pal=CM.buildPaletteCtx(hexes.map(hex=>({hex})));
const palN=hexes.length;

function gradientSrc(W,H){
  const src=new Uint8ClampedArray(W*H*4);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const i=(y*W+x)*4;
    src[i]=Math.round(255*x/(W-1));src[i+1]=Math.round(255*y/(H-1));src[i+2]=128;src[i+3]=255;
  }
  return src;
}
const validGrid=r=>{for(const v of r)assert.ok(v===-1||(v>=0&&v<palN),'label stays on the hard palette')};

// ---- objective parity: pyramidObjective === advisor.multiScale().wms ----
// The whole PDS premise is optimizing EXACTLY the scored metric; parity must
// hold on odd edges and tiny grids (advisor repeats the coarsest scale there).
for(const [W,H] of [[24,24],[23,17],[5,3],[1,1],[2,2]]){
  const src=gradientSrc(W,H);
  const base=BP.process({src,gridW:W,gridH:H,mode:'perfect',pal});
  const P=FR.buildPyramid(src,base.result,pal,W,H);
  const wms=AD.multiScale(base.result,src,pal,W,H).wms;
  assert.ok(Math.abs(FR.pyramidObjective(P)-wms)<1e-9,`objective parity ${W}x${H}`);
}

// ---- monotonicity: the regularized objective never increases ----
// Measured-delta acceptance makes this hold by construction; the test pins it
// against regressions in the incremental pyramid bookkeeping (the two drift
// bugs found during development: cross-level index collision + flat-index
// ancestor coordinates).
{
  const W=24,H=24,src=gradientSrc(W,H);
  const seed=BP.process({src,gridW:W,gridH:H,mode:'perfect',pal,dither:'blue'}).result;
  const obj=ls=>{
    const P=FR.buildPyramid(src,ls,pal,W,H);
    let cell=0,n=0;
    for(let i=0;i<W*H;i++){
      const v=ls[i];if(v<0)continue;
      const lab=CM.rgbToLab(src[i*4],src[i*4+1],src[i*4+2]);
      cell+=CM.deltaE2000(lab[0],lab[1],lab[2],pal.LAB[v*3],pal.LAB[v*3+1],pal.LAB[v*3+2]);n++;
    }
    return FR.pyramidObjective(P)+0.3*cell/n;
  };
  const before=obj(seed);
  const r=FR.pds(seed,src,pal,W,H,{lambda:0.3});
  validGrid(r.result);
  const after=obj(r.result);
  assert.ok(after<=before+1e-9,`PDS monotone (${before.toFixed(6)} -> ${after.toFixed(6)})`);
  assert.ok(Math.abs(r.objective-after)<1e-9,'reported objective matches fresh recomputation');
  assert.ok(r.gain>=0,'gain non-negative');
  assert.ok(r.moves>0,'PDS actually relabels a dithered gradient');
}

// ---- determinism + input immutability ----
{
  const W=20,H=18,src=gradientSrc(W,H);
  const seed=BP.process({src,gridW:W,gridH:H,mode:'perfect',pal}).result;
  const copy=Int32Array.from(seed);
  const a=FR.pds(seed,src,pal,W,H,{});
  const b=FR.pds(seed,src,pal,W,H,{});
  assert.deepStrictEqual(Array.from(a.result),Array.from(b.result),'deterministic');
  assert.deepStrictEqual(Array.from(seed),Array.from(copy),'input never mutated');
}

// ---- cellCap: per-cell mean ΔE2000 never exceeds the seed's ----
{
  const W=24,H=24,src=gradientSrc(W,H);
  const seed=BP.process({src,gridW:W,gridH:H,mode:'perfect',pal}).result;
  const f0=AD.fidelity(seed,src,pal,W,H);
  const r=FR.pds(seed,src,pal,W,H,{lambda:0.3,cellCap:true});
  validGrid(r.result);
  const f1=AD.fidelity(r.result,src,pal,W,H);
  assert.ok(f1.mean<=f0.mean+1e-6,`cellCap keeps close-view fidelity (${f0.mean.toFixed(4)} -> ${f1.mean.toFixed(4)})`);
  assert.ok(f1.wms<=f0.wms+1e-9,`cellCap still improves far-view (${f0.wms.toFixed(4)} -> ${f1.wms.toFixed(4)})`);
}

// ---- transparency: empty pegs untouched, no NaN ----
{
  const W=12,H=12,src=gradientSrc(W,H);
  for(let i=0;i<W*H;i+=5)src[i*4+3]=0;
  const seed=BP.process({src,gridW:W,gridH:H,mode:'perfect',pal}).result;
  const r=FR.pds(seed,src,pal,W,H,{});
  for(let i=0;i<W*H;i+=5)assert.strictEqual(r.result[i],-1,'transparent peg stays empty');
  assert.ok(Number.isFinite(r.objective),'objective finite with transparency');
}

// ---- empty grid ----
{
  const r=FR.pds(new Int32Array(0),new Uint8ClampedArray(0),pal,0,0,{});
  assert.strictEqual(r.result.length,0);
  assert.strictEqual(r.gain,0);
}

// ---- pipeline opt-in: default bit-identical, pds improves the scored metric ----
{
  const W=32,H=32,src=gradientSrc(W,H);
  const base={src,gridW:W,gridH:H,mode:'perfect',pal};
  const off=BP.process({...base});
  const off2=BP.process({...base,pds:false});
  assert.deepStrictEqual(Array.from(off.result),Array.from(off2.result),'explicit-off === default');
  assert.strictEqual(off.pds,0,'default pds gain=0');
  const on=BP.process({...base,pds:true});
  validGrid(on.result);
  assert.ok(on.pds>0,'pipeline reports a positive PDS gain');
  const fOff=AD.fidelity(off.result,src,pal,W,H);
  const fOn=AD.fidelity(on.result,src,pal,W,H);
  assert.ok(fOn.wms<fOff.wms,`pipeline PDS improves wms (${fOff.wms.toFixed(4)} -> ${fOn.wms.toFixed(4)})`);
}

// ---- benchmark: PDS beats every existing solver on the far-view objective ----
// FS / PEL / DPP are the shipped alternatives; PDS seeds from the SAME FS grid
// and directly minimizes the scored metric, so it must win on wms AND ms.
// (Per-cell ΔE is the honest trade: spatial mixing deliberately moves single
// beads off nearest-color — the cellCap variant pins that metric instead.)
{
  const W=40,H=40,src=gradientSrc(W,H);
  const base={src,gridW:W,gridH:H,mode:'perfect',pal};
  const fs=BP.process({...base});
  const variants={
    FS:fs.result,
    PEL:BP.process({...base,pel:true}).result,
    DPP:BP.process({...base,repair:true}).result,
    PDS:BP.process({...base,pds:true}).result,
  };
  const scores={};
  for(const [name,r] of Object.entries(variants)){
    const f=AD.fidelity(r,src,pal,W,H);
    scores[name]={wms:f.wms,ms:f.ms};
  }
  for(const name of ['FS','PEL','DPP']){
    assert.ok(scores.PDS.wms<scores[name].wms,`PDS wms beats ${name} (${scores.PDS.wms.toFixed(4)} vs ${scores[name].wms.toFixed(4)})`);
    assert.ok(scores.PDS.ms<scores[name].ms,`PDS ms beats ${name} (${scores.PDS.ms.toFixed(4)} vs ${scores[name].ms.toFixed(4)})`);
  }
}
console.log('frontier.test.js: all assertions passed');