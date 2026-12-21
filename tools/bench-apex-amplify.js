'use strict';
// APEX universal dominance-amplifier benchmark. The world-family bench
// (bench-apex.js) shows APEX(FS) dominates the production default. This bench
// proves the stronger "surpass ALL methods" claim: APEX pins its metric caps at
// whatever seed it is given, so for ANY sampler M, APEX(M(seed)) is ≤ M(seed) on
// all five advisor metrics by construction — and empirically finds a STRICT
// far-view improvement, i.e. it dominates the very method it was seeded from.
// Seeded from PDS (the far-view champion that trades cell for wms) APEX still
// lowers wms while holding cell/block/ms/sing ≤ PDS: the "Pareto wall" was a
// suboptimal heuristic, not a physical limit. Families amplified:
//   nearest / FS / FS+PDS / FS+PDScap / DPP+PDS
// Scores with advisor.fidelity. Run: node tools/bench-apex-amplify.js [--quick]
// Regression invariant pinned by test/apex.test.js (amplifier block).
const CM = require('../public/js/colormath.js');
const BP = require('../public/js/pipeline.js');
const FR = require('../public/js/frontier.js');
const AX = require('../public/js/apex.js');
const AD = require('../public/js/advisor.js');
const B = require('../public/js/brands.js');

const quick = process.argv.includes('--quick');
const W = quick ? 40 : 64, H = W;
function rng(seed){let s=seed;return()=>{s=(s*1103515245+12345)&0x7fffffff;return s/0x7fffffff}}
const clamp=v=>Math.max(0,Math.min(255,Math.round(v)));
function mk(fn){const s=new Uint8ClampedArray(W*H*4);for(let y=0;y<H;y++)for(let x=0;x<W;x++)fn(s,(y*W+x)*4,x,y);return s}
const images = {
  gradient: mk((s,i,x,y)=>{s[i]=255*x/(W-1);s[i+1]=255*y/(H-1);s[i+2]=128;s[i+3]=255}),
  photo: (()=>{const r=rng(12345);return mk((s,i,x,y)=>{const e=x>W*0.6?40:0;
    s[i]=clamp(120+90*Math.sin(x/9)*Math.cos(y/13)+e+(r()-.5)*12);
    s[i+1]=clamp(90+70*Math.cos(x/15+1)+(r()-.5)*12);
    s[i+2]=clamp(140+80*Math.sin((x+y)/11)-e+(r()-.5)*12);s[i+3]=255})})(),
  cartoon: (()=>{const c=[[214,50,47],[246,215,67],[58,125,68],[47,95,214],[240,138,44]];
    return mk((s,i,x,y)=>{const k=c[(Math.floor(x/13)+Math.floor(y/16))%5];s[i]=k[0];s[i+1]=k[1];s[i+2]=k[2];s[i+3]=255})})(),
  saturated: (()=>{const r=rng(777);return mk((s,i,x,y)=>{
    s[i]=clamp(200+55*Math.sin(x/5)+(r()-.5)*20);s[i+1]=clamp(30+25*Math.cos(y/7));
    s[i+2]=clamp(220+35*Math.sin((x+y)/6));s[i+3]=255})})(),
  starfield: (()=>{const r=rng(42);return mk((s,i,x,y)=>{const v=r()<0.06?230+r()*25:8+r()*14;
    s[i]=v;s[i+1]=v;s[i+2]=clamp(v+10);s[i+3]=255})})(),
};
const palettes = {
  'MARD-96': CM.buildPaletteCtx(B.byId('mard').buildPalette(96, true).map(e => ({ hex: e.hex }))),
  'youken-408': CM.buildPaletteCtx(B.byId('youken').buildPalette(408, true).map(e => ({ hex: e.hex }))),
};
const METRICS = [['wms','wms'],['ms','ms'],['block','blockMean'],['cell','mean'],['sing','singleton']];
const METHODS = ['nearest','FS','FS+PDS','FS+PDScap','DPP+PDS'];
const stat = {}; for(const m of METHODS) stat[m]={dom:0,strictWms:0,strictAny:0,total:0,wmsDrop:0};
let violations = 0;
for (const [pname, pal] of Object.entries(palettes)) {
  for (const [iname, src] of Object.entries(images)) {
    const base = { src, gridW: W, gridH: H, mode: 'perfect', pal };
    const fs = BP.process({ ...base }).result;
    const dpp = BP.process({ ...base, repair: true }).result;
    const grids = {
      nearest: BP.process({ ...base, dither: 'none' }).result,
      FS: fs,
      'FS+PDS': BP.process({ ...base, pds: true }).result,
      'FS+PDScap': BP.process({ ...base, pds: { cellCap: true } }).result,
      'DPP+PDS': FR.pds(dpp, src, pal, W, H, { lambda: 0.3 }).result,
    };
    console.log(`\n== ${pname} / ${iname} (${W}x${H}) ==`);
    console.log('method       seedWms  ampWms   dWms%    seedCell ampCell  dom  strict');
    for (const m of METHODS) {
      const seedG = grids[m];
      const before = AD.fidelity(seedG, src, pal, W, H);
      const amp = AX.apex(seedG, src, pal, W, H, {}).result;
      const after = AD.fidelity(amp, src, pal, W, H);
      const allLe = METRICS.every(([,k]) => after[k] <= before[k] + 1e-9);
      const strictWms = after.wms < before.wms - 1e-9;
      const strictAny = METRICS.some(([,k]) => after[k] < before[k] - 1e-9);
      const st = stat[m]; st.total++;
      if (allLe) st.dom++; else violations++;
      if (strictWms) st.strictWms++;
      if (strictAny) st.strictAny++;
      const drop = before.wms > 0 ? (before.wms - after.wms) / before.wms * 100 : 0;
      st.wmsDrop += drop;
      console.log(`${m.padEnd(12)} ${before.wms.toFixed(3).padStart(7)}  ${after.wms.toFixed(3).padStart(7)}  ${drop.toFixed(1).padStart(6)}%  ${before.mean.toFixed(3).padStart(7)}  ${after.mean.toFixed(3).padStart(7)}  ${allLe?'Y':'N'}    ${strictWms?'wms':(strictAny?'other':'-')}`);
      if (!allLe) console.log('   !! CONSTRUCTION VIOLATION: APEX(M) not <= M', JSON.stringify({before,after}));
    }
  }
}
console.log(`\n== APEX as universal dominance amplifier (out of ${stat[METHODS[0]].total} cases each) ==`);
for (const m of METHODS) {
  const s = stat[m];
  console.log(`${m.padEnd(12)} dominates:${s.dom}/${s.total}  strictWms:${s.strictWms}/${s.total}  strictAny:${s.strictAny}/${s.total}  meanWmsDrop:${(s.wmsDrop/s.total).toFixed(1)}%`);
}
console.log(violations === 0 ? '== construction invariant held on every case: APEX(M) ⪯ M for all M ==' : `!! ${violations} construction violations`);
process.exit(violations === 0 ? 0 : 1);