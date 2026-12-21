'use strict';
/* Physical-forward-model benchmark (round 28).
   Measures the bead-artwork "dot gain" and what compensating it buys:
     (1) MEDIUM BIAS — how far the effective (artwork-space) palette sits
         from the catalog colors it will actually produce (mean ΔE2000
         pal→palPhys, per preset): the systematic darkening/desaturation
         every flat-square tool ignores;
     (2) SPACE RACE — flat-space vs artwork-space sampling, judged under the
         PHYSICAL crown (crownOf with the effective palette = the WYSIWYG
         gold standard). On real palettes artwork-space wins the measured
         10/10 here — but that is NOT a theorem: on tiny palettes flat-space
         FS can win (diffusion converges in the finer un-compressed palette
         before the physical map; probe: 16-color palette, smooth textured
         content). No space provably dominates → hence:
     (3) DUAL-SPACE CHAMPION — phys+crown pools BOTH spaces and emits the
         physical-crown minimum: dominance over every family in either space
         BY CONSTRUCTION, verified 10/10 here;
     (4) PRE-COMPENSATION MAGNITUDE — how many beads the artwork-space run
         re-picks vs the flat run (the visible behavior change).
   Honest framing: all phys-space judgments are conditional on the stated
   forward model (nominal geometry, no human validation yet). The flat model
   is the coverage=1/hole=0 degenerate — strictly less physical.
   Run: node tools/bench-physical.js [--quick] */
const CM = require('../public/js/colormath.js');
const BP = require('../public/js/pipeline.js');
const PC = require('../public/js/perceptual.js');
const PH = require('../public/js/physical.js');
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

// ---- (1) medium bias: catalog color vs the color the artwork will show ----
// (PH.biasOf is the same math the product's PHYS report panel shows — one source)
console.log('== (1) medium bias: mean ΔE2000(catalog, effective) per preset ==');
for (const pname of ['ironed','board','mini']) {
  const p = PH.params(pname);
  let sum = 0, dl = 0, dc = 0, tot = 0;
  for (const [, pal] of Object.entries(palettes)) {
    if (quick && pal.LAB.length / 3 > 96) continue; // --quick: MARD-96 only
    const b = PH.biasOf(pal, p);
    tot += b.n; sum += b.de * b.n; dl += b.dl * b.n; dc += b.dc * b.n;
  }
  console.log(`  ${pname.padEnd(7)} meanΔE=${(sum/tot).toFixed(2)}  ΔL=${(dl/tot).toFixed(2)} (darker)  ΔC=${(dc/tot).toFixed(2)} (desaturated)`);
}

// ---- (2)+(3): the space race and the dual-space champion ----
console.log('\n== (2) space race under both crowns · (3) dual-space champion dominance ==');
const fams = ['none','bayer','blue','fs'];
let champWins = 0, cases = 0;
let physSpaceWins = 0, flatSpaceWins = 0, ties = 0;
let repickSum = 0, repickN = 0;
for (const [paname, pal] of Object.entries(palettes)) {
  const e = PH.effectiveCtx(pal, PH.params({}));
  for (const [iname, src] of Object.entries(images)) {
    const base = { src, gridW: W, gridH: H, mode: 'perfect', pal };
    // both spaces, default FS kernel + each space's family set
    const flatFS = BP.process({ ...base }).result;
    const physFS = BP.process({ ...base, phys: true }).result;
    const cPhysFlat = PC.crownOf(flatFS, src, e, W, H).crown;
    const cPhysPhys = PC.crownOf(physFS, src, e, W, H).crown;
    if (cPhysPhys < cPhysFlat - 1e-9) physSpaceWins++;
    else if (cPhysFlat < cPhysPhys - 1e-9) flatSpaceWins++;
    else ties++;
    let diff = 0; for (let i = 0; i < W*H; i++) if (flatFS[i] !== physFS[i]) diff++;
    repickSum += diff / (W*H); repickN++;
    // (3) the product form: phys+crown = dual-space pool + physical-crown min
    const run = BP.process({ ...base, phys: true, crown: true });
    const champ = PC.crownOf(run.result, src, e, W, H).crown;
    let dom = true;
    for (const [, pctx] of [['artwork', e], ['flat', pal]]) {
      for (const d of fams) {
        const g = BP.process({ src, gridW: W, gridH: H, mode: 'perfect', pal: pctx, dither: d }).result;
        const fc = PC.crownOf(g, src, e, W, H).crown;
        if (champ > fc + 1e-9) dom = false;
      }
    }
    // also dominate the flat DEFAULT (production FS) and the phys default
    if (champ > cPhysFlat + 1e-9 || champ > cPhysPhys + 1e-9) dom = false;
    if (dom) champWins++;
    cases++;
    console.log(`  ${paname} ${iname.padEnd(10)} physCrown: flat-FS=${cPhysFlat.toFixed(3)} phys-FS=${cPhysPhys.toFixed(3)} ` +
      `(${cPhysPhys < cPhysFlat ? 'artwork-space wins' : 'flat-space wins'})  champion=${champ.toFixed(3)} dom=${dom ? 'YES' : 'NO'} ` +
      `repick=${(100*diff/(W*H)).toFixed(1)}%`);
  }
}
console.log(`\n  space race: artwork-space wins ${physSpaceWins}/${cases}, flat-space wins ${flatSpaceWins}/${cases}, ties ${ties}`);
console.log(`  dual-space champion dominance (physical crown, both spaces × 4 families + both defaults): ${champWins}/${cases}`);
console.log(`  mean beads re-picked by pre-compensation: ${(100*repickSum/repickN).toFixed(1)}%`);

console.log(`
  HONEST NOTES
  - all phys-space judgments are conditional on the stated forward model
    (nominal 5mm-family geometry, adjustable; no human validation yet);
  - artwork-space won the physical crown ${physSpaceWins}/${cases} HERE, on
    real palettes — but that is a measurement, not a theorem: on a tiny
    (e.g. 16-color) palette flat-space FS wins smooth textured content.
    No space provably dominates the WYSIWYG crown, which is exactly why the
    product form is a dual-space champion pool, not a space monopoly;
  - the flat model is the coverage=1/hole=0 degenerate: strictly less
    physical than any preset here.`);
