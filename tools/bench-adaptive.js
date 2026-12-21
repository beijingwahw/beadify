'use strict';
// Region-adaptive sampling benchmark: the per-region intelligence claim.
// A single sampler cannot be best everywhere (flat regions favor point
// sampling; mixed/gradient regions favor spatial dithering). ADAPTIVE partitions
// the grid into origin-aligned power-of-two tiles and, per tile, picks the
// family with the lowest measured CSF multi-scale ΔE2000 regional crown.
//
// Because aligned tiles never straddle a scored pyramid block, the composite's
// regional crown EQUALS the picked family's and is ≤ EVERY candidate's on EVERY
// tile — an exact per-region dominance invariant (gated below, exit 1 on any
// violation). Global crown is NOT guaranteed for standalone ADAPTIVE (the
// per-tile renormalized objective differs from the global aggregation); enabling
// crown too drops the composite into the champion pool, restoring GLOBAL crown
// dominance by construction (also gated).
// Run: node tools/bench-adaptive.js [--quick]
const CM = require('../public/js/colormath.js');
const BP = require('../public/js/pipeline.js');
const PC = require('../public/js/perceptual.js');
const RA = require('../public/js/adaptive.js');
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

// per-region dominance: composite ≤ family on EVERY tile (the invariant)
const regionDom = {};      // family -> {ok,total} tiles dominated
const globalWin = {};      // family -> {ok,total} standalone-adaptive global crown strictly lower
const champDom = {};       // family -> {ok,total} both-on champion global crown ≤ family
let cases = 0, switchedCases = 0, totalTiles = 0, totalSwitches = 0;
const pickHist = {};       // how often each family is chosen across all tiles

for (const [pname, pal] of Object.entries(palettes)) {
  for (const [iname, src] of Object.entries(images)) {
    const base = { src, gridW: W, gridH: H, mode: 'perfect', pal };
    // the raw dither family pool (matches the pipeline's adaptive pool)
    const pool = {
      nearest: BP.process({ ...base, dither: 'none' }).result,
      bayer: BP.process({ ...base, dither: 'bayer' }).result,
      blue: BP.process({ ...base, dither: 'blue' }).result,
      FS: BP.process({ ...base, dither: 'fs' }).result,
    };
    const a = RA.adaptive(pool, src, pal, W, H, {});
    const T = a.tiles.T;
    const compReg = RA.regionalCrownOf(a.result, src, pal, W, H, { tileSize: T }).regional;
    const nTiles = compReg.length;
    cases++; totalTiles += nTiles; totalSwitches += a.switches;
    if (a.switches > 0) switchedCases++;
    for (const p of a.picks) pickHist[p] = (pickHist[p] || 0) + 1;

    console.log(`\n== ${pname} / ${iname} (${W}x${H}, T=${T}, ${nTiles} tiles) == pref:${a.pref} switches:${a.switches}`);
    const compCrown = PC.crownOf(a.result, src, pal, W, H).crown;
    console.log('family       globalCrown   tilesDominated/by   pickedTiles');
    const pickCount = {};
    for (const p of a.picks) pickCount[p] = (pickCount[p] || 0) + 1;
    for (const [name, grid] of Object.entries(pool)) {
      const reg = RA.regionalCrownOf(grid, src, pal, W, H, { tileSize: T }).regional;
      let dom = 0;
      for (let t = 0; t < nTiles; t++) if (compReg[t] <= reg[t] + 1e-9) dom++;
      regionDom[name] = regionDom[name] || { ok: 0, total: 0 };
      regionDom[name].ok += dom; regionDom[name].total += nTiles;
      const gc = PC.crownOf(grid, src, pal, W, H).crown;
      globalWin[name] = globalWin[name] || { ok: 0, total: 0 };
      globalWin[name].total++;
      if (compCrown < gc - 1e-6) globalWin[name].ok++;
      console.log(`${name.padEnd(12)} ${gc.toFixed(3).padStart(9)}     ${String(dom).padStart(3)}/${nTiles}            ${pickCount[name] || 0}`);
    }
    console.log(`ADAPTIVE     ${compCrown.toFixed(3).padStart(9)}   (per-region optimal by construction)`);

    // both-on: composite joins the champion pool → GLOBAL crown dominance too
    const champ = PC.champion({ ...pool, adaptive: a.result }, src, pal, W, H, {});
    const champCrown = PC.crownOf(champ.result, src, pal, W, H).crown;
    for (const name of [...Object.keys(pool), 'adaptive']) {
      const grid = name === 'adaptive' ? a.result : pool[name];
      const gc = PC.crownOf(grid, src, pal, W, H).crown;
      champDom[name] = champDom[name] || { ok: 0, total: 0 };
      champDom[name].total++;
      if (champCrown <= gc + 1e-6) champDom[name].ok++;
    }
    console.log(`BOTH-ON      ${champCrown.toFixed(3).padStart(9)}   champion seed: ${champ.name} (global crown ≤ pool + adaptive)`);
  }
}

console.log(`\n== per-region dominance invariant (composite ≤ family on EVERY tile) ==`);
let regionFail = false;
for (const [name, d] of Object.entries(regionDom)) {
  const pass = d.ok === d.total;
  if (!pass) regionFail = true;
  console.log(`${name.padEnd(12)} ${d.ok}/${d.total} tiles  ${pass ? 'OK' : 'VIOLATION'}`);
}
console.log(`\n== intelligence: regions genuinely differentiate ==`);
console.log(`cases with ≥1 family switch: ${switchedCases}/${cases}; total switches ${totalSwitches}/${totalTiles} tiles`);
console.log('selection distribution:', Object.entries(pickHist).map(([k, v]) => `${k}:${v}`).join('  '));
console.log(`\n== standalone ADAPTIVE global crown strict win vs each family (informational, not gated) ==`);
for (const [name, w] of Object.entries(globalWin)) console.log(`${name.padEnd(12)} ${w.ok}/${w.total}`);
console.log(`\n== BOTH-ON champion global crown dominance (≤ every pool member + adaptive) ==`);
let champFail = false;
for (const [name, d] of Object.entries(champDom)) {
  const pass = d.ok === d.total;
  if (!pass) champFail = true;
  console.log(`${name.padEnd(12)} ${d.ok}/${d.total}  ${pass ? 'OK' : 'VIOLATION'}`);
}
process.exit(regionFail || champFail ? 1 : 0);