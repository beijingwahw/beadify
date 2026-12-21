'use strict';
const assert = require('node:assert');
// require(esm): public/js modules are real ESM (node >= 20.19)
const CM = require('../public/js/colormath.js');
const SV = require('../public/js/solver.js');
const HL = require('../public/js/hull.js');
const {beadComponents, cleanSingletons} = require('../public/js/pipeline.js');

// controlled 8-color palette; a smooth colorful gradient is the regime where
// convex-hull mixing helps (far-view, low-frequency tone bias between points).
const pal = CM.buildPaletteCtx(['#000000','#ffffff','#808080','#d6322f','#f08a2c','#f6d743','#3a7d44','#2f5fd6'].map(hex=>({hex})));
const n = pal.LAB.length/3;

function gradientSrc(W,H){
  const src=new Uint8ClampedArray(W*H*4);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const i=(y*W+x)*4;
    src[i]=Math.round(255*x/(W-1));
    src[i+1]=Math.round(255*y/(H-1));
    src[i+2]=Math.round(128+90*Math.sin((x+y)/7));
    src[i+3]=255;
  }
  return src;
}
function baseLabels(prep,W,H){
  const g=new Int32Array(W*H);
  for(let i=0;i<W*H;i++)g[i]=prep.cand[i*prep.kk]; // Oklab-nearest per cell
  return g;
}
const MS_SIG=[0.8,1.6,3.2],MS_W=[1/3,1/3,1/3];
function msOf(labels,prep,W,H){return SV.msObjective(prep.Tlab,labels,prep,W,H,MS_SIG,MS_W)}
const clamp=x=>x<1e-6?1e-6:x>1?1:x;
function physOf(src,labels,W,H){
  const total=W*H,Tlin=new Float64Array(total*3),Rlin=new Float64Array(total*3);
  for(let i=0;i<total;i++){const v=i*4,o=i*3;
    Tlin[o]=CM.srgbToLinear(src[v]);Tlin[o+1]=CM.srgbToLinear(src[v+1]);Tlin[o+2]=CM.srgbToLinear(src[v+2]);
    const lin=pal.LIN[labels[i]>=0?labels[i]:0];Rlin[o]=lin[0];Rlin[o+1]=lin[1];Rlin[o+2]=lin[2];
  }
  const la=[0,0,0],lb=[0,0,0];let e=0;
  for(const s of MS_SIG){
    const tb=SV.gaussBlur(Tlin,W,H,s),rb=SV.gaussBlur(Rlin,W,H,s);let acc=0;
    for(let i=0;i<total;i++){const o=i*3;
      CM.linearToLabInto(la,clamp(tb[o]),clamp(tb[o+1]),clamp(tb[o+2]));
      CM.linearToLabInto(lb,clamp(rb[o]),clamp(rb[o+1]),clamp(rb[o+2]));
      acc+=Math.abs(la[0]-lb[0])+Math.abs(la[1]-lb[1])+Math.abs(la[2]-lb[2]);
    }
    e+=acc/total;
  }
  return e/3;
}
// algorithm-free capacity: nearest discrete point vs nearest hull point (L1)
function capacity(prep,S){
  const Sa=Array.from(new Set(S)).sort((a,b)=>a-b),FLAB=pal.LAB,LIN=pal.LIN;
  const {V}=HL.mixDictionary(pal,Sa,'lab');
  const total=prep.total;let dp=0,dh=0;
  for(let i=0;i<total;i++){const o=i*3,m0=prep.Tlab[o],m1=prep.Tlab[o+1],m2=prep.Tlab[o+2];
    let bp=Infinity;for(const c of Sa){const p=c*3;const d=Math.abs(m0-FLAB[p])+Math.abs(m1-FLAB[p+1])+Math.abs(m2-FLAB[p+2]);if(d<bp)bp=d}
    let bh=Infinity;for(let q=0;q<V.length;q+=3){const d=Math.abs(m0-V[q])+Math.abs(m1-V[q+1])+Math.abs(m2-V[q+2]);if(d<bh)bh=d}
    dp+=bp;dh+=bh;
  }
  return {point:dp/total,hull:dh/total,gain:100*(dp-dh)/dp};
}

const W=32,H=32,src=gradientSrc(W,H);
const prep=SV.prepare(src,pal,W,H,8);
const base=baseLabels(prep,W,H);
const S=[...Array(n).keys()];

// ---- f<=0 is a bit-identical copy (opt-in protects the default grid) ----
{
  const r=HL.hybGate(base,src,pal,W,H,{f:0});
  assert.deepStrictEqual(Array.from(r.result),Array.from(base),'f=0 must equal base');
  assert.strictEqual(r.mixed,0);
  assert.notStrictEqual(r.result,base,'returns a new array');
}

// ---- capacity: the hull feasible set strictly contains the discrete points ----
{
  const cap=capacity(prep,S);
  assert.ok(cap.gain>0,`capacity gain must be positive, got ${cap.gain}`);
  assert.ok(cap.hull<cap.point,'nearest-hull L1 < nearest-point L1');
}

// ---- causal separation: mixing beats same-granularity FLAT (single color) ----
{
  const mix=HL.hybGate(base,src,pal,W,H,{f:1,tau:0,model:'lab'}).result;
  // FLAT: each 4×4 block one nearest color to its Lab mean
  const bm=HL.blockMean(prep.Tlab,prep.valid,W,H,4);
  const flat=new Int32Array(W*H);
  for(let by=0;by<bm.nbY;by++)for(let bx=0;bx<bm.nbX;bx++){
    const b=by*bm.nbX+bx,o=b*3;let bc=S[0],bd=Infinity;
    for(const c of S){const p=c*3;const d=Math.abs(bm.mb[o]-pal.LAB[p])+Math.abs(bm.mb[o+1]-pal.LAB[p+1])+Math.abs(bm.mb[o+2]-pal.LAB[p+2]);if(d<bd){bd=d;bc=c}}
    for(let dy=0;dy<4;dy++)for(let dx=0;dx<4;dx++)flat[(by*4+dy)*W+(bx*4+dx)]=bc;
  }
  const mMix=msOf(mix,prep,W,H),mFlat=msOf(flat,prep,W,H);
  assert.ok(mMix<mFlat,`mix MS ${mMix} must beat flat MS ${mFlat} (gain is from hull, not downsampling)`);
}

// ---- manufacturability: b=4 / 2×2 connected sub-tiles → singleton rate 0 ----
{
  const mix=HL.hybGate(base,src,pal,W,H,{f:1,tau:0}).result;
  const singles=beadComponents(mix,W,H).cells.length;
  assert.strictEqual(singles,0,'full b=4 mix has no singleton (2×2 connected sub-tiles)');
  // every mixed cell is a real palette index in S
  for(let i=0;i<W*H;i++)assert.ok(mix[i]>=0&&mix[i]<n&&S.includes(mix[i]),'labels stay real palette colors');
}

// ---- E25 root cause: evaluation vs physical mixing caliber mismatch > 0 ----
{
  let sum=0,cnt=0;const la=[0,0,0];
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){
    const oi=i*3,oj=j*3,li=pal.LIN[i],lj=pal.LIN[j];
    CM.linearToLabInto(la,0.5*(li[0]+lj[0]),0.5*(li[1]+lj[1]),0.5*(li[2]+lj[2]));
    const ex=0.5*(pal.LAB[oi]+pal.LAB[oj]),ey=0.5*(pal.LAB[oi+1]+pal.LAB[oj+1]),ez=0.5*(pal.LAB[oi+2]+pal.LAB[oj+2]);
    sum+=Math.abs(ex-la[0])+Math.abs(ey-la[1])+Math.abs(ez-la[2]);cnt++;
  }
  assert.ok(sum/cnt>0,'Lab-average vs linear-light-average mismatch must be positive (caliber reversal root cause)');
}

// ---- E25 caliber reversal on this gradient: Lab dict wins MS, phys wins PHYS ----
{
  const lab=HL.hybGate(base,src,pal,W,H,{f:1,tau:0,model:'lab'}).result;
  const phys=HL.hybGate(base,src,pal,W,H,{f:1,tau:0,model:'phys'}).result;
  const msLab=msOf(lab,prep,W,H),msPhys=msOf(phys,prep,W,H);
  const phLab=physOf(src,lab,W,H),phPhys=physOf(src,phys,W,H);
  assert.ok(msLab<msPhys,`Lab dictionary should win MS: ${msLab} < ${msPhys}`);
  assert.ok(phPhys<phLab,`physical dictionary should win PHYS: ${phPhys} < ${phLab}`);
}

// ---- gate shields edge blocks: higher λ selects lower-edge blocks ----
{
  const edge=HL.structureEdge(prep.Tlab,W,H);
  const nbY=H/4,nbX=W/4,nb=nbY*nbX;
  const Eb=new Float64Array(nb);
  for(let by=0;by<nbY;by++)for(let bx=0;bx<nbX;bx++){let s=0;for(let dy=0;dy<4;dy++)for(let dx=0;dx<4;dx++)s+=edge[(by*4+dy)*W+(bx*4+dx)];Eb[by*nbX+bx]=s/16}
  function meanEdgeOfSel(lambda){
    const {R}=HL.blockResidual(prep.Tlab,base,prep,W,H,4);
    let rM=0,eM=0;for(let b=0;b<nb;b++){rM+=R[b];eM+=Eb[b]}rM=rM/nb+1e-9;eM=eM/nb+1e-9;
    const score=Array.from({length:nb},(_,b)=>R[b]/rM-lambda*(Eb[b]/eM));
    const idx=Array.from({length:nb},(_,b)=>b).sort((a,b)=>score[b]-score[a]||a-b);
    const nSel=Math.max(1,Math.round(0.30*nb));let s=0;for(let i=0;i<nSel;i++)s+=Eb[idx[i]];return s/nSel;
  }
  const e0=meanEdgeOfSel(0),e2=meanEdgeOfSel(2);
  assert.ok(e2<e0,`λ=2 selects lower-edge blocks (${e2}) than λ=0 (${e0})`);
}

// ---- determinism + immutability ----
{
  const snap=Array.from(base);
  const a=HL.hybGate(base,src,pal,W,H,{f:0.3,tau:25,lambda:0.5,model:'phys'});
  const b=HL.hybGate(base,src,pal,W,H,{f:0.3,tau:25,lambda:0.5,model:'phys'});
  assert.deepStrictEqual(Array.from(a.result),Array.from(b.result),'deterministic');
  assert.deepStrictEqual(Array.from(base),snap,'input not mutated');
  assert.ok(a.mixed>0&&a.mixed<=a.blocks,'mixed block count in range');
}

// ---- cleanup after splice drives boundary singletons to 0 (v6 always cleans) ----
{
  const raw=HL.hybGate(base,src,pal,W,H,{f:0.3,tau:25}).result;
  const cleaned=cleanSingletons(raw,W,H).result;
  assert.strictEqual(beadComponents(cleaned,W,H).cells.length,0,'cleanup removes splice-boundary singletons');
}

// ---- transparency: empty pegs never produce NaN labels ----
{
  const ts=gradientSrc(W,H);
  for(let i=0;i<W*H;i+=5)ts[i*4+3]=0; // some empty pegs
  const tp=SV.prepare(ts,pal,W,H,8);
  const tb=baseLabels(tp,W,H);
  const r=HL.hybGate(tb,ts,pal,W,H,{f:0.5,tau:25,model:'phys'}).result;
  for(let i=0;i<W*H;i++)assert.ok(Number.isInteger(r[i])&&r[i]>=-1&&r[i]<n,'no NaN/out-of-range label');
}

console.log('hull.test.js: all assertions passed');