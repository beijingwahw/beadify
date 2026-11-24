'use strict';
// PDS frontier benchmark: every shipped solver vs the new full-grid optimizer,
// across image classes × palettes. Scores with the advisor's own fidelity()
// (wms/ms far-view, blockMean 2×2, per-cell ΔE2000, singleton rate).
// Run: node tools/bench-frontier.js [--quick]
const CM = require('../public/js/colormath.js');
const BP = require('../public/js/pipeline.js');
const FR = require('../public/js/frontier.js');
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
  saturated: (()=>{const r=rng(777);return mk((s,i,x,y)=>{ // out-of-gamut art → gamut mapping engages
    s[i]=clamp(200+55*Math.sin(x/5)+(r()-.5)*20);s[i+1]=clamp(30+25*Math.cos(y/7));
    s[i+2]=clamp(220+35*Math.sin((x+y)/6));s[i+3]=255})})(),
  starfield: (()=>{const r=rng(42);return mk((s,i,x,y)=>{const v=r()<0.06?230+r()*25:8+r()*14;
    s[i]=v;s[i+1]=v;s[i+2]=clamp(v+10);s[i+3]=255})})(),
};
const palettes = {
  'MARD-96': CM.buildPaletteCtx(B.byId('mard').buildPalette(96, true).map(e => ({ hex: e.hex }))),
  'youken-408': CM.buildPaletteCtx(B.byId('youken').buildPalette(408, true).map(e => ({ hex: e.hex }))),
};

const wins = { wms: {}, ms: {}, block: {} };
let rows = 0;
for (const [pname, pal] of Object.entries(palettes)) {
  for (const [iname, src] of Object.entries(images)) {
    const base = { src, gridW: W, gridH: H, mode: 'perfect', pal };
    const fs = BP.process({ ...base });
    const variants = {
      FS: fs.result,
      'FS+PEL': BP.process({ ...base, pel: true }).result,
      'FS+DPP': BP.process({ ...base, repair: true }).result,
      'FS+PDS': BP.process({ ...base, pds: true }).result,
      'FS+PDS+cap': BP.process({ ...base, pds: { cellCap: true } }).result,
    };
    if (!quick) {
      variants['FS+JPS16'] = BP.process({ ...base, jps: true, maxColors: 16 }).result;
      const dpp = BP.process({ ...base, repair: true });
      variants['DPP+PDS'] = FR.pds(dpp.result, src, pal, W, H, { lambda: 0.3 }).result;
    }
    console.log(`\n== ${pname} / ${iname} (${W}x${H}) ==`);
    console.log('variant      wms      ms       block    cell     singleton');
    const scored = {};
    for (const [name, r] of Object.entries(variants)) {
      const f = AD.fidelity(r, src, pal, W, H);
      scored[name] = f;
      console.log(`${name.padEnd(12)} ${f.wms.toFixed(3).padStart(7)}  ${f.ms.toFixed(3).padStart(7)}  ${f.blockMean.toFixed(3).padStart(7)}  ${f.mean.toFixed(3).padStart(7)}  ${f.singleton.toFixed(3)}`);
    }
    for (const metric of ['wms', 'ms', 'block']) {
      const key = metric === 'block' ? 'blockMean' : metric;
      const pdsV = scored['FS+PDS'][key];
      for (const other of ['FS', 'FS+PEL', 'FS+DPP', ...(quick ? [] : ['FS+JPS16'])]) {
        rows++;
        if (pdsV < scored[other][key]) wins[metric][other] = (wins[metric][other] || 0) + 1;
      }
    }
  }
}
console.log(`\n== PDS win rate over ${rows} comparisons per metric ==`);
for (const metric of ['wms', 'ms', 'block']) {
  const total = Object.values(wins[metric]).reduce((a, b) => a + b, 0);
  console.log(`${metric}: ${total}/${rows} (${(100 * total / rows).toFixed(0)}%)`, JSON.stringify(wins[metric]));
}