'use strict';
const assert = require('node:assert');
const CM = require('../public/js/colormath.js');
const BP = require('../public/js/pipeline.js');

// 16-color synthetic palette spanning hues/lightness — enough colors for JPS to
// trim and enough variety for dithering to scatter singletons.
const hexes=['#000000','#ffffff','#545a61','#c7cbd0','#d6322f','#8e1f28','#f0665a','#f08a2c',
             '#d9a21b','#f6d743','#3a7d44','#2f5fd6','#7a4b32','#e3b48c','#eeafa9','#5b2d8e'];
const pal=CM.buildPaletteCtx(hexes.map(hex=>({hex})));
const palN=hexes.length;

const W=24,H=24;
const src=new Uint8ClampedArray(W*H*4);
for(let y=0;y<H;y++)for(let x=0;x<W;x++){
  const i=(y*W+x)*4;
  // smooth gradient (natural-ish): blue-noise dither scatters singletons in the
  // flat regions, which PEL's neighborhood cooperation then absorbs. A checker-
  // board would be adversarial — its perceptual term legitimately fights the
  // island penalty, so singleton reduction is not a PEL-alone invariant there.
  src[i]=Math.round(255*x/(W-1));src[i+1]=Math.round(255*y/(H-1));
  src[i+2]=128;src[i+3]=255;
}
const base={src,gridW:W,gridH:H,mode:'perfect',maxColors:0,dither:'blue',pal};
const uniq=r=>{const s=new Set();for(const v of r)if(v>=0)s.add(v);return s};
const validGrid=r=>{for(const v of r)assert.ok(v===-1||(v>=0&&v<palN),'label stays on the hard palette')};

// ---- default path: solvers off, metadata zero, bit-identical & deterministic ----
{
  const a=BP.process({...base});
  const b=BP.process({...base,pel:false,repair:false,jps:false,feas:false});
  assert.strictEqual(a.repaired,0,'default repaired=0');
  assert.strictEqual(a.jps,null,'default jps=null');
  assert.deepStrictEqual(Array.from(a.result),Array.from(b.result),'explicit-off === default (bit-identical)');
  const c=BP.process({...base});
  assert.deepStrictEqual(Array.from(a.result),Array.from(c.result),'default deterministic');
  validGrid(a.result);
}

// ---- B1 PEL opt-in: changes the grid, stays on palette, reduces singletons ----
{
  const off=BP.process({...base});
  const on=BP.process({...base,pel:true});
  validGrid(on.result);
  assert.strictEqual(on.jps,null,'pel alone does not set jps');
  const sOff=BP.singletonStats(off.result,W,H).singletons;
  const sOn=BP.singletonStats(on.result,W,H).singletons;
  assert.ok(sOn<=sOff,`PEL does not increase singletons (${sOff} -> ${sOn})`);
  assert.notDeepStrictEqual(Array.from(off.result),Array.from(on.result),'PEL actually relabels on a dithered grid');
}

// ---- B2 DPP repair opt-in: repaired gain >= 0, grid valid ----
{
  const on=BP.process({...base,repair:true});
  validGrid(on.result);
  assert.ok(on.repaired>=0,'repair reports a non-negative objective gain');
  assert.strictEqual(on.jps,null,'repair alone does not set jps');
  // FEAS20 variant runs and stays feasible-oriented
  const feas=BP.process({...base,repair:true,feas:true});
  validGrid(feas.result);
  assert.ok(feas.repaired>=0,'FEAS repair reports a gain');
}

// ---- B3 JPS opt-in: trims to <= maxColors, reports the chosen subset ----
{
  const K=5;
  const on=BP.process({...base,jps:true,maxColors:K});
  validGrid(on.result);
  const used=uniq(on.result);
  assert.ok(used.size<=K,`JPS keeps at most K=${K} colors (got ${used.size})`);
  assert.ok(Array.isArray(on.jps)&&on.jps.length<=K,'jps metadata is the chosen color subset');
  assert.strictEqual(on.sub,on.jps.length,'sub reports the JPS color count');
  // every used color is in the reported subset
  for(const v of used)assert.ok(on.jps.includes(v),'used color belongs to the JPS subset');
  // default maxColors path (pickSubset) is unchanged when jps is off
  const greedy=BP.process({...base,maxColors:K});
  assert.ok(uniq(greedy.result).size<=K,'greedy pickSubset still caps colors');
  assert.strictEqual(greedy.jps,null,'greedy path does not set jps');
}

// ---- combined L4 stack: pel + repair + jps compose without breaking palette ----
{
  const on=BP.process({...base,pel:true,repair:true,feas:true,jps:true,maxColors:6,clean:true});
  validGrid(on.result);
  assert.ok(uniq(on.result).size<=6,'combined stack respects the K cap');
  assert.ok(on.jps.length<=6,'combined jps subset <= K');
}

// ---- B4 VDS opt-in (round 32): the observer energy becomes the objective ----
{
  const OB=require('../public/js/observer.js');
  const off=BP.process({...base});
  assert.strictEqual(off.vds,null,'default vds metadata is null');
  const GEO={pitch:5,dist:2300};
  const on=BP.process({...base,vds:GEO});
  validGrid(on.result);
  assert.ok(on.vds&&Number.isInteger(on.vds.swaps)&&on.vds.swaps>0,'vds metadata reports positive swaps');
  assert.ok(on.vds.before>on.vds.after,'vds metadata reports the energy drop');
  assert.notDeepStrictEqual(Array.from(off.result),Array.from(on.result),'VDS actually relabels the dithered grid');
  // END-TO-END DOMINANCE: the refined grid is never worse than its seed under
  // the PUBLIC judge at the SAME geometry (the whole point of round 32 — the
  // generator now provably descends the judge's own metric through the pipe)
  const vis=r=>{
    const err=OB.errorFieldOf(r,pal.LIN,src,W,H);
    const v=OB.visibility(err,W,H,GEO);
    return v.lum.vrms**2+v.rg.vrms**2+v.by.vrms**2;
  };
  assert.ok(vis(on.result)<=vis(off.result)+1e-15*vis(off.result),
    `pipeline VDS output dominates its seed under the observer (${vis(off.result).toExponential(3)} -> ${vis(on.result).toExponential(3)})`);
  assert.ok(Math.abs(on.vds.after-vis(on.result))<=1e-12*vis(on.result),'reported after = the judge\'s number');
  // deterministic through the pipe
  const on2=BP.process({...base,vds:GEO});
  assert.deepStrictEqual(Array.from(on.result),Array.from(on2.result),'pipeline VDS deterministic');
  // geometry is REQUIRED and loud — a bare `true` carries no distance to
  // optimize for and must not silently default one
  assert.throws(()=>BP.process({...base,vds:true}),RangeError,'vds without pitch/dist is loud');
  // near view changes the outcome too (the optimum moves with D)
  const near=BP.process({...base,vds:{pitch:5,dist:300}});
  assert.notDeepStrictEqual(Array.from(on.result),Array.from(near.result),'different distance → different refined grid');
}

console.log('   solver-pipeline: default bit-identical + PEL singleton↓ + DPP/FEAS gain + JPS ≤K subset + composed stack + VDS 观视者能量支配');