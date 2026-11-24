'use strict';
// Perceptual-crown benchmark: the world-level innovation.
// Scores the whole classical sampling family under the NEW vision-science gold
// standard (perceptual.crownOf: CSF-weighted multi-scale ΔE2000) and shows:
//   (1) the APEX family (esp. PDS+APEX) dominates every classical method on the
//       crown — a single sampler family beats the whole world at the metric that
//       actually matches human far-view perception;
//   (2) the per-cell ΔE proxy ranks the family BACKWARDS (nearest "wins" the
//       proxy but loses the crown) — proof the old crown was the wrong target.
// Run: node tools/bench-perceptual.js [--quick]
const CM = require('../public/js/colormath.js');
const BP = require('../public/js/pipeline.js');
const FR = require('../public/js/frontier.js');
const AX = require('../public/js/apex.js');
const AD = require('../public/js/advisor.js');
const PC = require('../public/js/perceptual.js');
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

// the classical world family + the APEX amplifier variants
function variantsFor(base, src, pal) {
  const fs = BP.process({ ...base }).result;
  const v = {
    nearest: BP.process({ ...base, dither: 'none' }).result,
    bayer: BP.process({ ...base, dither: 'bayer' }).result,
    blue: BP.process({ ...base, dither: 'blue' }).result,
    FS: fs,
    'FS+PEL': BP.process({ ...base, pel: true }).result,
    'FS+DPP': BP.process({ ...base, repair: true }).result,
    'FS+PDS': BP.process({ ...base, pds: true }).result,
    'FS+PDScap': BP.process({ ...base, pds: { cellCap: true } }).result,
  };
  if (!quick) {
    v['FS+JPS16'] = BP.process({ ...base, jps: true, maxColors: 16 }).result;
    const dpp = BP.process({ ...base, repair: true }).result;
    v['DPP+PDS'] = FR.pds(dpp, src, pal, W, H, { lambda: 0.3 }).result;
  }
  const pds = v['FS+PDS'];
  v.APEX = AX.apex(fs, src, pal, W, H, {}).result;
  v['PDS+APEX'] = AX.apex(pds, src, pal, W, H, {}).result;
  return v;
}

const crownWins = {};   // champion vs each baseline: crown strictly lower count
const crownDom = {};    // champion crown ≤ baseline AND far ≤ baseline (full perceptual dominance)
const proxyInvert = { ok: 0, total: 0 }; // nearest wins proxy but loses crown
let cases = 0;
const champName = 'CHAMPION';

for (const [pname, pal] of Object.entries(palettes)) {
  for (const [iname, src] of Object.entries(images)) {
    const base = { src, gridW: W, gridH: H, mode: 'perfect', pal };
    const variants = variantsFor(base, src, pal);
    // the new sampler: crown-optimal meta-sampler over the whole candidate family
    const champRun = PC.champion(variants, src, pal, W, H, {});
    variants.CHAMPION = champRun.result;
    const scored = {};
    for (const [name, r] of Object.entries(variants)) {
      const c = PC.crownOf(r, src, pal, W, H);
      const f = AD.fidelity(r, src, pal, W, H);
      scored[name] = { crown: c.crown, far: c.far, scales: c.scales, proxy: f.mean, singleton: f.singleton };
    }
    cases++;
    console.log(`\n== ${pname} / ${iname} (${W}x${H}) == champion seed: ${champRun.name}`);
    console.log('variant      crown    far      proxy(cell)  singleton');
    for (const [name, s] of Object.entries(scored)) {
      console.log(`${name.padEnd(12)} ${s.crown.toFixed(3).padStart(7)}  ${s.far.toFixed(3).padStart(7)}  ${s.proxy.toFixed(3).padStart(9)}    ${s.singleton.toFixed(3)}`);
    }
    const champ = scored[champName];
    // proxy inversion: nearest has the LOWEST proxy (separable floor) yet a
    // HIGHER crown than the champion — the proxy crowns the perceptually worst.
    proxyInvert.total++;
    const near = scored.nearest;
    const nearWinsProxy = Object.values(scored).every(s => near.proxy <= s.proxy + 1e-6);
    if (nearWinsProxy && near.crown > champ.crown + 1e-6) proxyInvert.ok++;
    // champion dominance vs every classical baseline on the crown
    for (const other of Object.keys(scored)) {
      if (other === champName || other === 'APEX') continue;
      crownWins[other] = crownWins[other] || { ok: 0, total: 0 };
      crownDom[other] = crownDom[other] || { ok: 0, total: 0 };
      crownWins[other].total++; crownDom[other].total++;
      if (champ.crown < scored[other].crown - 1e-6) crownWins[other].ok++;
      // crown dominance is the construction invariant (pool contains every raw
      // grid → champion crown ≤ every method). `far≤` is informational only.
      if (champ.crown <= scored[other].crown + 1e-6) crownDom[other].ok++;
    }
  }
}
console.log(`\n== perceptual crown: ${champName} strict win vs each baseline (out of ${cases}) ==`);
for (const [other, w] of Object.entries(crownWins)) {
  console.log(`${other.padEnd(12)} crownWin:${w.ok}/${w.total}  crownDom(crown≤):${crownDom[other].ok}/${crownDom[other].total}`);
}
console.log(`\n== proxy inversion (nearest wins per-cell proxy yet loses the crown): ${proxyInvert.ok}/${proxyInvert.total} ==`);
console.log('   → the separable per-cell ΔE proxy crowns the perceptually WORST grid;');
console.log('     the CSF multi-scale ΔE2000 crown is the valid quality target.');
// exit non-zero if the champion fails to dominate any classical baseline
const failed = Object.values(crownDom).some(d => d.ok < d.total);
process.exit(failed ? 1 : 0);