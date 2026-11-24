'use strict';
const assert = require('node:assert');
// require(esm): public/js modules are real ESM (node >= 20.19)
const CM = require('../public/js/colormath.js');
const AP = require('../public/js/appearance.js');
const S = require('../public/js/solver.js');

// small controlled palette (8 colors) — enough to exercise every code path
const pal = CM.buildPaletteCtx(['#000000','#ffffff','#808080','#d6322f','#f08a2c','#f6d743','#3a7d44','#2f5fd6'].map(hex=>({hex})));
const FLAB = pal.LAB, n = FLAB.length/3;

function gradientSrc(W,H){
  const src=new Uint8ClampedArray(W*H*4);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const i=(y*W+x)*4,g=Math.round(255*x/(W-1));
    src[i]=g;src[i+1]=Math.round(255*y/(H-1));src[i+2]=128;src[i+3]=255;
  }
  return src;
}

// ---- viewing weights: σ²/(1+σ²) normalized, low-frequency dominant ----
{
  const w=S.viewingWeights(S.WMS_SIGMAS);
  assert.strictEqual(w.length,4);
  assert.ok(Math.abs(w.reduce((a,b)=>a+b,0)-1)<1e-12,'weights sum to 1');
  // monotone increasing with σ (far-view/low-freq error weighs more)
  for(let i=1;i<w.length;i++)assert.ok(w[i]>w[i-1],'low-frequency weight dominates');
  // pinned to the reference's rounded CSF weights [.13,.24,.30,.33]
  const rounded=w.map(x=>Math.round(x*100)/100);
  assert.deepStrictEqual(rounded,[0.13,0.24,0.30,0.33],'viewing weights ≈ CSF [.13,.24,.30,.33]');
  assert.deepStrictEqual(S.WMS_SIGMAS,[0.8,1.6,3.2,6.4]);
}

// ---- verify_impulse: outer(resp1d_y,resp1d_x) == gaussBlur(unit impulse) ----
// The exact edge-folded impulse response is the foundation of the incremental
// residual update; if this fails at a boundary, DPP's monotonicity is a lie.
{
  const W=13,H=11;
  const pts=[[5,6],[0,0],[0,W-1],[H-1,0],[H-1,W-1],[2,9]];
  for(const sigma of S.WMS_SIGMAS){
    for(const [y,x] of pts){
      const imp=new Float64Array(W*H*3);imp[(y*W+x)*3]=1;
      const ref=S.gaussBlur(imp,W,H,sigma);
      const ry=S.resp1d(H,y,sigma),rx=S.resp1d(W,x,sigma);
      let worst=0;
      for(let qy=0;qy<H;qy++)for(let qx=0;qx<W;qx++){
        const got=ry[qy]*rx[qx],r=ref[(qy*W+qx)*3];
        worst=Math.max(worst,Math.abs(got-r));
      }
      assert.ok(worst<1e-12,`impulse response σ=${sigma} @(${y},${x}) max|diff|=${worst}`);
    }
  }
}

// ---- verify_linearity: G(T)-G(rec) == G(T-rec) == residualScales ----
{
  const W=12,H=10,src=gradientSrc(W,H);
  const P=S.prepare(src,pal,W,H,8);
  const labels=new Int32Array(W*H);
  for(let i=0;i<W*H;i++)labels[i]=i%n;
  const rec=S.recField(labels,P);
  for(const sigma of S.WMS_SIGMAS){
    const a=S.gaussBlur(P.Tlab,W,H,sigma),b=S.gaussBlur(rec,W,H,sigma);
    const E=S.residualScales(P.Tlab,rec,W,H,[sigma])[0];
    let worst=0;for(let i=0;i<W*H*3;i++)worst=Math.max(worst,Math.abs((a[i]-b[i])-E[i]));
    assert.ok(worst<1e-9,`linearity σ=${sigma} max|diff|=${worst}`);
  }
}

// ---- verify_gain: analytic gain/(3HW) == actual objective change ----
// The single most important correctness pin: the incremental residual math must
// predict the TRUE objective delta exactly (interior AND boundary positions).
{
  const W=14,H=12,src=gradientSrc(W,H);
  const P=S.prepare(src,pal,W,H,8);
  const labels=new Int32Array(W*H);
  for(let i=0;i<W*H;i++)labels[i]=(i*7+3)%n;
  const sigmas=S.WMS_SIGMAS,weights=S.viewingWeights(sigmas);
  const E=S.residualScales(P.Tlab,S.recField(labels,P),W,H,sigmas);
  const L0=S.msObjective(P.Tlab,labels,P,W,H,sigmas,weights);
  const prep=sigmas.map(s=>{const {r}=S.gaussKernel(s);const ry=[],rx=[];for(let y=0;y<H;y++)ry.push(S.resp1d(H,y,s));for(let x=0;x<W;x++)rx.push(S.resp1d(W,x,s));return {r,ry,rx}});
  const pts=[[6,7],[0,0],[0,W-1],[H-1,0],[H-1,W-1],[3,10],[11,2]];
  let checked=0,worst=0;
  for(const [y,x] of pts){
    const i=y*W+x,cur=labels[i],po=cur*3;
    for(let c=0;c<n;c++){
      if(c===cur)continue;
      const q3=c*3,d0=FLAB[q3]-FLAB[po],d1=FLAB[q3+1]-FLAB[po+1],d2=FLAB[q3+2]-FLAB[po+2];
      let gain=0;
      for(let s=0;s<sigmas.length;s++){
        const {r,ry,rx}=prep[s],Es=E[s],w=weights[s];
        const y0=Math.max(0,y-r),y1=Math.min(H-1,y+r),x0=Math.max(0,x-r),x1=Math.min(W-1,x+r);
        let old=0,nw=0;
        for(let qy=y0;qy<=y1;qy++)for(let qx=x0;qx<=x1;qx++){
          const kv=ry[y][qy]*rx[x][qx];if(kv===0)continue;const o3=(qy*W+qx)*3;
          old+=Math.abs(Es[o3])+Math.abs(Es[o3+1])+Math.abs(Es[o3+2]);
          nw+=Math.abs(Es[o3]-d0*kv)+Math.abs(Es[o3+1]-d1*kv)+Math.abs(Es[o3+2]-d2*kv);
        }
        gain+=w*(old-nw);
      }
      const trial=Int32Array.from(labels);trial[i]=c;
      const actual=L0-S.msObjective(P.Tlab,trial,P,W,H,sigmas,weights);
      const pred=gain/(3*W*H);
      worst=Math.max(worst,Math.abs(pred-actual));checked++;
    }
  }
  assert.ok(checked>=30,'gain checks cover interior + boundaries');
  assert.ok(worst<1e-9,`analytic gain == actual objective change (max|err|=${worst}, n=${checked})`);
}

// ---- repairMask: isolated ∪ singleton, empty pegs excluded ----
{
  const W=5,H=5,valid=new Uint8Array(W*H).fill(1);
  // uniform color 0 with one scattered color-1 singleton at center
  const labels=new Int32Array(W*H).fill(0);labels[12]=1;
  const R=S.repairMask(labels,W,H,valid);
  assert.strictEqual(R[12],1,'the lone different-color bead is in R');
  assert.strictEqual(R[0],0,'a uniform interior bead is not in R');
  // transparent cell never in R
  const v2=new Uint8Array(W*H).fill(1);v2[12]=0;labels[12]=-1;
  const R2=S.repairMask(labels,W,H,v2);
  assert.strictEqual(R2[12],0,'empty peg (-1) is never repaired');
}

// ---- DPP: strict monotonicity + objective decrease + input immutability ----
{
  const W=16,H=16,src=gradientSrc(W,H);
  // a labeling peppered with isolated singletons → R is non-empty
  const labels=new Int32Array(W*H);
  for(let i=0;i<W*H;i++)labels[i]=0;
  for(let k=0;k<40;k++){const i=(k*97+13)%(W*H);labels[i]=1+(k%(n-1))}
  const before=Int32Array.from(labels);
  const P=S.prepare(src,pal,W,H,8);
  const obj0=S.msObjective(P.Tlab,labels,P,W,H,S.WMS_SIGMAS,S.WMS_WEIGHTS);
  const out=S.dppSolve(labels,src,pal,W,H,{rounds:4,track:true});
  assert.ok(out.hist.length>=2,'track records the objective per round');
  for(let i=1;i<out.hist.length;i++)assert.ok(out.hist[i]<=out.hist[i-1]+1e-9,`DPP monotone non-increasing at round ${i} (${out.hist[i]} <= ${out.hist[i-1]})`);
  assert.ok(out.objective<=obj0+1e-9,'DPP never raises the objective');
  assert.deepStrictEqual(Array.from(labels),Array.from(before),'DPP does not mutate the input grid');
  // determinism: same seed → identical output
  const out2=S.dppSolve(before,src,pal,W,H,{rounds:4,seed:0});
  assert.deepStrictEqual(Array.from(out.result),Array.from(out2.result),'DPP is deterministic for a fixed seed');
}

// ---- FEAS20: feasibility violations drop, still monotone ----
{
  const W=16,H=16,src=gradientSrc(W,H);
  const labels=new Int32Array(W*H);
  for(let i=0;i<W*H;i++)labels[i]=(i*5)%n; // many off-nearest → δ>20 violations
  const P=S.prepare(src,pal,W,H,8);
  const countViol=lab=>{let c=0;for(let i=0;i<W*H;i++){const v=lab[i];if(v<0)continue;const t=i*3,p=v*3;if(CM.hybridDeltaE(P.Tlab[t],P.Tlab[t+1],P.Tlab[t+2],FLAB[p],FLAB[p+1],FLAB[p+2])>20)c++}return c};
  const v0=countViol(labels);
  const out=S.dppSolve(labels,src,pal,W,H,{rounds:4,tau:20,track:true});
  const v1=countViol(out.result);
  assert.ok(v1<=v0,`FEAS20 reduces feasibility violations (${v0} -> ${v1})`);
  for(let i=1;i<out.hist.length;i++)assert.ok(out.hist[i]<=out.hist[i-1]+1e-9,'FEAS monotone');
}

// ---- PEL: singleton reduction, zero-mean feedback, input immutability ----
{
  const W=16,H=16,src=gradientSrc(W,H);
  const labels=new Int32Array(W*H).fill(0);
  for(let k=0;k<50;k++){const i=(k*89+7)%(W*H);labels[i]=1+(k%(n-1))} // lots of singletons
  const before=Int32Array.from(labels);
  const countSingle=lab=>{const P=S.prepare(src,pal,W,H,8);const R=S.repairMask(lab,W,H,P.valid);let c=0;for(let i=0;i<R.length;i++)c+=R[i];return c};
  const s0=countSingle(labels);
  const out=S.pel(labels,src,pal,W,H,{iters:3});
  const s1=countSingle(out.result);
  assert.ok(s1<s0,`PEL reduces isolated/singleton beads (${s0} -> ${s1})`);
  assert.deepStrictEqual(Array.from(labels),Array.from(before),'PEL does not mutate the input grid');
  // every output label is a valid palette index (or -1)
  for(const v of out.result)assert.ok(v===-1||(v>=0&&v<n),'PEL output stays on the hard palette');
}

// ---- JPS: keeps ≤ K colors, finite objective, input immutability ----
{
  const W=16,H=16,src=gradientSrc(W,H);
  const labels=new Int32Array(W*H);
  for(let i=0;i<W*H;i++)labels[i]=i%n; // uses all 8 colors
  const before=Int32Array.from(labels);
  const K=4;
  const out=S.jps(labels,src,pal,W,H,{K,rounds:2});
  const used=new Set();for(const v of out.result)if(v>=0)used.add(v);
  assert.ok(used.size<=K,`JPS keeps at most K=${K} colors (got ${used.size})`);
  assert.ok(out.colors.length<=K,'reported color set ≤ K');
  assert.ok(Number.isFinite(out.objective),'JPS objective is finite');
  assert.deepStrictEqual(Array.from(labels),Array.from(before),'JPS does not mutate the input grid');
  // deletion costs were computed with λ=0 and are finite for every used color
  if(out.costs)for(const v of out.costs.values())assert.ok(Number.isFinite(v),'deletion cost finite');
}

// ---- transparency: all-empty source solves without NaN ----
{
  const W=8,H=8,src=new Uint8ClampedArray(W*H*4); // alpha 0 everywhere
  const labels=new Int32Array(W*H).fill(-1);
  const p=S.pel(labels,src,pal,W,H,{});
  const d=S.dppSolve(labels,src,pal,W,H,{rounds:2});
  for(const v of p.result)assert.strictEqual(v,-1,'PEL leaves empty pegs empty');
  for(const v of d.result)assert.strictEqual(v,-1,'DPP leaves empty pegs empty');
  assert.ok(Number.isFinite(d.objective),'objective finite on an empty grid');
}

console.log('   solver: impulse/linearity/gain kernels exact + DPP/FEAS monotone + PEL singleton↓ + JPS ≤K + immutable/deterministic');