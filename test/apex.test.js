'use strict';
const assert = require('node:assert');
// require(esm): public/js modules are real ESM (node >= 20.19)
const CM = require('../public/js/colormath.js');
const BP = require('../public/js/pipeline.js');
const AX = require('../public/js/apex.js');
const AD = require('../public/js/advisor.js');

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
function texturedSrc(W,H){
  const src=new Uint8ClampedArray(W*H*4);let s=12345;
  const rnd=()=>{s=(s*1103515245+12345)&0x7fffffff;return s/0x7fffffff};
  const cl=v=>Math.max(0,Math.min(255,Math.round(v)));
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const i=(y*W+x)*4;
    src[i]=cl(120+90*Math.sin(x/5)*Math.cos(y/7)+(rnd()-.5)*16);
    src[i+1]=cl(90+70*Math.cos(x/8+1)+(rnd()-.5)*16);
    src[i+2]=cl(140+80*Math.sin((x+y)/6)+(rnd()-.5)*16);src[i+3]=255;
  }
  return src;
}
const validGrid=r=>{for(const v of r)assert.ok(v===-1||(v>=0&&v<palN),'label stays on the hard palette')};
const KEYS=[['wms','wms'],['ms','ms'],['blockMean','blockMean'],['mean','cellMean'],['singleton','singleton']];

// ---- metric parity: reported after === fresh advisor.fidelity on every scale,
// including odd edges and tiny grids where the pyramid aliases its coarsest level.
for(const [W,H] of [[24,24],[23,17],[5,3],[1,1],[2,2]]){
  const src=gradientSrc(W,H);
  const seed=BP.process({src,gridW:W,gridH:H,mode:'perfect',pal}).result;
  const r=AX.apex(seed,src,pal,W,H,{});
  const f=AD.fidelity(r.result,src,pal,W,H);
  for(const [fk,ak] of KEYS){
    assert.ok(Math.abs(f[fk]-r.after[ak])<1e-6,`metric parity ${fk} ${W}x${H}: advisor ${f[fk]} vs reported ${r.after[ak]}`);
  }
}

// ---- the core invariant: APEX dominates its seed on ALL five metrics, with
// strict far-view improvement. This is the construction guarantee (hard caps +
// monotone acceptance), pinned against bookkeeping regressions.
for(const mk of [gradientSrc,texturedSrc]){
  const W=32,H=32,src=mk(W,H);
  const seed=BP.process({src,gridW:W,gridH:H,mode:'perfect',pal}).result;
  const f0=AD.fidelity(seed,src,pal,W,H);
  const r=AX.apex(seed,src,pal,W,H,{});
  validGrid(r.result);
  const f1=AD.fidelity(r.result,src,pal,W,H);
  for(const [fk] of KEYS){
    assert.ok(f1[fk]<=f0[fk]+1e-6,`seed dominance ${fk}: ${f0[fk].toFixed(5)} -> ${f1[fk].toFixed(5)}`);
  }
  assert.ok(f1.wms<f0.wms-1e-6,`strict far-view gain (${f0.wms.toFixed(5)} -> ${f1.wms.toFixed(5)})`);
  assert.ok(r.gain>0,'reported gain positive');
}

// ---- HPR actually relocates lone beads: singleton rate strictly drops on a
// dithered gradient (the move class single-site search cannot express).
{
  const W=40,H=40,src=gradientSrc(W,H);
  const seed=BP.process({src,gridW:W,gridH:H,mode:'perfect',pal}).result;
  const f0=AD.fidelity(seed,src,pal,W,H);
  const r=AX.apex(seed,src,pal,W,H,{});
  const f1=AD.fidelity(r.result,src,pal,W,H);
  assert.ok(r.relocations>0,'HPR performed relocation swaps');
  assert.ok(f1.singleton<f0.singleton-1e-4,`singleton rate drops (${f0.singleton.toFixed(4)} -> ${f1.singleton.toFixed(4)})`);
}

// ---- determinism + input immutability ----
{
  const W=20,H=18,src=texturedSrc(W,H);
  const seed=BP.process({src,gridW:W,gridH:H,mode:'perfect',pal}).result;
  const copy=Int32Array.from(seed);
  const a=AX.apex(seed,src,pal,W,H,{});
  const b=AX.apex(seed,src,pal,W,H,{});
  assert.deepStrictEqual(Array.from(a.result),Array.from(b.result),'deterministic');
  assert.deepStrictEqual(Array.from(seed),Array.from(copy),'input never mutated');
}

// ---- transparency: empty pegs untouched, metrics finite ----
{
  const W=14,H=12,src=gradientSrc(W,H);
  for(let i=0;i<W*H;i+=4)src[i*4+3]=0;
  const seed=BP.process({src,gridW:W,gridH:H,mode:'perfect',pal}).result;
  const r=AX.apex(seed,src,pal,W,H,{});
  for(let i=0;i<W*H;i+=4)assert.strictEqual(r.result[i],-1,'transparent peg stays empty');
  assert.ok(Number.isFinite(r.after.wms)&&Number.isFinite(r.after.cellMean),'metrics finite with transparency');
  const f=AD.fidelity(r.result,src,pal,W,H);
  assert.ok(Math.abs(f.wms-r.after.wms)<1e-6,'parity holds with transparency');
}

// ---- empty grid ----
{
  const r=AX.apex(new Int32Array(0),new Uint8ClampedArray(0),pal,0,0,{});
  assert.strictEqual(r.result.length,0);
  assert.strictEqual(r.gain,0);
}

// ---- pipeline opt-in: default bit-identical; apex improves every metric ----
{
  const W=32,H=32,src=gradientSrc(W,H);
  const base={src,gridW:W,gridH:H,mode:'perfect',pal};
  const off=BP.process({...base});
  const off2=BP.process({...base,apex:false});
  assert.deepStrictEqual(Array.from(off.result),Array.from(off2.result),'explicit-off === default');
  assert.strictEqual(off.apex,0,'default apex gain=0');
  const on=BP.process({...base,apex:true});
  validGrid(on.result);
  assert.ok(on.apex>0,'pipeline reports a positive APEX gain');
  const fOff=AD.fidelity(off.result,src,pal,W,H);
  const fOn=AD.fidelity(on.result,src,pal,W,H);
  for(const [fk] of KEYS){
    assert.ok(fOn[fk]<=fOff[fk]+1e-6,`pipeline APEX dominates default on ${fk}`);
  }
  assert.ok(fOn.wms<fOff.wms,'pipeline APEX strictly improves far-view');
}

// ---- world-family benchmark claim: APEX beats the production FS default on
// all five metrics (the unique all-metric improver; PDS trades cell for wms,
// PEL trades wms for singleton, nearest trades far-view for cell).
{
  const W=40,H=40,src=gradientSrc(W,H);
  const base={src,gridW:W,gridH:H,mode:'perfect',pal};
  const fs=BP.process({...base}).result;
  const variants={
    FS:fs,
    PEL:BP.process({...base,pel:true}).result,
    DPP:BP.process({...base,repair:true}).result,
    PDS:BP.process({...base,pds:true}).result,
    APEX:AX.apex(fs,src,pal,W,H,{}).result,
  };
  const sc={};
  for(const [name,r] of Object.entries(variants))sc[name]=AD.fidelity(r,src,pal,W,H);
  for(const [fk] of KEYS){
    assert.ok(sc.APEX[fk]<=sc.FS[fk]+1e-6,`APEX ≤ FS on ${fk}`);
  }
  assert.ok(sc.APEX.wms<sc.FS.wms-1e-6,'APEX strictly improves far-view over FS');
  // comparative win-rates vs the whole solver family are recorded empirically
  // by tools/bench-apex.js (they depend on palette size / image class, so they
  // are not pinned as a fragile unit-test invariant here).
}

// ---- APEX is a universal dominance amplifier: seeded from ANY method's output
// it returns a grid ≤ that output on all five metrics (caps pin at the seed).
// The headline: seeded from PDS — the far-view champion that trades cell for
// wms — APEX STILL strictly improves wms while holding cell/block/ms/sing ≤ PDS,
// i.e. it dominates the method the "Pareto wall" argument said was unbeatable.
{
  const W=40,H=40,src=gradientSrc(W,H);
  const base={src,gridW:W,gridH:H,mode:'perfect',pal};
  const fs=BP.process({...base}).result;
  const seeds={
    FS:fs,
    PDS:BP.process({...base,pds:true}).result,
    DPP:BP.process({...base,repair:true}).result,
    PEL:BP.process({...base,pel:true}).result,
    nearest:BP.process({...base,dither:'none'}).result,
  };
  for(const [name,seed] of Object.entries(seeds)){
    const f0=AD.fidelity(seed,src,pal,W,H);
    const amp=AX.apex(seed,src,pal,W,H,{}).result;
    validGrid(amp);
    const f1=AD.fidelity(amp,src,pal,W,H);
    for(const [fk] of KEYS){
      assert.ok(f1[fk]<=f0[fk]+1e-6,`amplifier ${name}: APEX(seed) ≤ seed on ${fk} (${f0[fk].toFixed(5)} -> ${f1[fk].toFixed(5)})`);
    }
    // dither/search seeds always leave far-view headroom; nearest may already be
    // at a cap-respecting local optimum (dominance can be non-strict there).
    if(name!=='nearest')assert.ok(f1.wms<f0.wms-1e-6,`amplifier ${name}: strict wms gain (${f0.wms.toFixed(5)} -> ${f1.wms.toFixed(5)})`);
  }
}
console.log('apex.test.js: all assertions passed');