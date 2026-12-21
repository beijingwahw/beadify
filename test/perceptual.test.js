'use strict';
const assert = require('node:assert');
// require(esm): public/js modules are real ESM (node >= 20.19)
const CM = require('../public/js/colormath.js');
const BP = require('../public/js/pipeline.js');
const AD = require('../public/js/advisor.js');
const PC = require('../public/js/perceptual.js');
const B = require('../public/js/brands.js');

const hexes=['#000000','#ffffff','#545a61','#c7cbd0','#d6322f','#8e1f28','#f0665a','#f08a2c',
             '#d9a21b','#f6d743','#3a7d44','#2f5fd6','#7a4b32','#e3b48c','#eeafa9','#5b2d8e'];
const pal=CM.buildPaletteCtx(hexes.map(hex=>({hex})));
const palN=hexes.length;
const CSF=[0.13,0.24,0.30,0.33];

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

// independent reference crown: linear-light box pyramid + ΔE2000 per scale +
// CSF weights. Built WITHOUT frontier/apex internals so it cross-checks the
// production crown's aggregation (odd edges, tiny-grid coarsest-repeat).
function refCrown(result,src,pal,W,H){
  const total=W*H,n=pal.LAB.length/3;
  if(!total)return 0;
  let w=W,h=H;
  let s=new Float64Array(total*3),b=new Float64Array(total*3),c=new Int32Array(total);
  for(let i=0;i<total;i++){
    const v=result[i];if(src[i*4+3]<128||v<0||v>=n)continue;
    const o=i*3;
    s[o]=CM.srgbToLinear(src[i*4]);s[o+1]=CM.srgbToLinear(src[i*4+1]);s[o+2]=CM.srgbToLinear(src[i*4+2]);
    const pr=pal.RGB[v];b[o]=CM.srgbToLinear(pr[0]);b[o+1]=CM.srgbToLinear(pr[1]);b[o+2]=CM.srgbToLinear(pr[2]);
    c[i]=1;
  }
  const scales=[];
  for(;;){
    const m=w*h,lab=[0,0,0],bl=[0,0,0];let sum=0,cnt=0;
    for(let i=0;i<m;i++){
      if(!c[i])continue;const o=i*3;
      CM.linearToLabInto(lab,s[o]/c[i],s[o+1]/c[i],s[o+2]/c[i]);
      CM.linearToLabInto(bl,b[o]/c[i],b[o+1]/c[i],b[o+2]/c[i]);
      sum+=CM.deltaE2000(lab[0],lab[1],lab[2],bl[0],bl[1],bl[2]);cnt++;
    }
    scales.push(cnt?sum/cnt:0);
    if(scales.length===4||(w===1&&h===1))break;
    const nw=Math.max(1,(w+1)>>1),nh=Math.max(1,(h+1)>>1);
    const ns=new Float64Array(nw*nh*3),nb=new Float64Array(nw*nh*3),nc=new Int32Array(nw*nh);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const si=y*w+x;if(!c[si])continue;const di=(y>>1)*nw+(x>>1),so=si*3,dd=di*3;
      ns[dd]+=s[so];ns[dd+1]+=s[so+1];ns[dd+2]+=s[so+2];
      nb[dd]+=b[so];nb[dd+1]+=b[so+1];nb[dd+2]+=b[so+2];nc[di]+=c[si];
    }
    w=nw;h=nh;s=ns;b=nb;c=nc;
  }
  while(scales.length<4)scales.push(scales[scales.length-1]);
  let crown=0;for(let i=0;i<4;i++)crown+=CSF[i]*scales[i];
  return crown;
}

// ---- metric parity: production crown === independent reference on every scale,
// including odd edges and tiny grids where the pyramid aliases its coarsest level.
for(const [W,H] of [[24,24],[23,17],[5,3],[1,1],[2,2]]){
  const src=gradientSrc(W,H);
  const seed=BP.process({src,gridW:W,gridH:H,mode:'perfect',pal}).result;
  const c=PC.crownOf(seed,src,pal,W,H);
  const ref=refCrown(seed,src,pal,W,H);
  assert.ok(Math.abs(c.crown-ref)<1e-6,`crown parity ${W}x${H}: prod ${c.crown} vs ref ${ref}`);
  assert.ok(Math.abs(c.far-(c.scales[1]+c.scales[2]+c.scales[3])/3)<1e-12,'far is the mean of the 3 low-pass scales');
}

// ---- THE INNOVATION: the per-cell proxy and the perceptual crown rank the
// family in OPPOSITE directions. The TRUE raw-ΔE2000 argmin (the separable
// floor) wins the proxy yet LOSES the crown to FS dithering — what the eye sees
// at distance. (The pipeline's perfect-tier nearest routes through gamut/linear
// light, so we compute the exact argmin here to pin the floor precisely.)
{
  const W=40,H=40,src=gradientSrc(W,H);
  // a real production palette: the inversion is robust at 96/408 colors (the
  // coarse-scale gain outweighs the 0.13-weighted per-cell scale); a 16-color
  // toy palette is too sparse for the effect, so pin it on MARD-96.
  const mpal=CM.buildPaletteCtx(B.byId('mard').buildPalette(96,true).map(e=>({hex:e.hex})));
  const mn=mpal.LAB.length/3;
  const base={src,gridW:W,gridH:H,mode:'perfect',pal:mpal};
  const near=new Int32Array(W*H),lab=[0,0,0];
  for(let i=0;i<W*H;i++){
    CM.rgbToLabInto(lab,src[i*4],src[i*4+1],src[i*4+2]);
    let best=Infinity,bi=0;
    for(let p=0;p<mn;p++){const o=p*3;
      const d=CM.deltaE2000(lab[0],lab[1],lab[2],mpal.LAB[o],mpal.LAB[o+1],mpal.LAB[o+2]);
      if(d<best){best=d;bi=p}}
    near[i]=bi;
  }
  const fs=BP.process({...base}).result;
  const cn=PC.crownOf(near,src,mpal,W,H),cf=PC.crownOf(fs,src,mpal,W,H);
  const fn=AD.fidelity(near,src,mpal,W,H),ff=AD.fidelity(fs,src,mpal,W,H);
  assert.ok(fn.mean<ff.mean-1e-6,'true nearest wins the separable per-cell proxy (the floor)');
  assert.ok(cf.crown<cn.crown-1e-6,'FS wins the perceptual crown — proxy/perception inversion');
}

// ---- champion dominance invariant: the crown-optimal meta-sampler's crown is
// ≤ EVERY candidate's crown (the pool contains every raw grid → construction).
{
  const W=32,H=32,src=texturedSrc(W,H);
  const base={src,gridW:W,gridH:H,mode:'perfect',pal};
  const candidates={
    nearest:BP.process({...base,dither:'none'}).result,
    FS:BP.process({...base}).result,
    PDS:BP.process({...base,pds:true}).result,
    DPP:BP.process({...base,repair:true}).result,
  };
  const copies=Object.fromEntries(Object.entries(candidates).map(([k,v])=>[k,Int32Array.from(v)]));
  const ch=PC.champion(candidates,src,pal,W,H,{});
  validGrid(ch.result);
  for(const [name,grid] of Object.entries(candidates)){
    const c=PC.crownOf(grid,src,pal,W,H);
    assert.ok(ch.crown<=c.crown+1e-9,`champion dominates ${name}: ${ch.crown} <= ${c.crown}`);
  }
  // champion strictly beats the perceptually-worst (nearest) on this texture
  const cn=PC.crownOf(candidates.nearest,src,pal,W,H);
  assert.ok(ch.crown<cn.crown-1e-6,'champion strictly beats nearest on the crown');
  // inputs never mutated
  for(const [name,grid] of Object.entries(candidates)){
    assert.deepStrictEqual(Array.from(grid),Array.from(copies[name]),`input ${name} never mutated`);
  }
}

// ---- determinism ----
{
  const W=20,H=18,src=texturedSrc(W,H);
  const seed=BP.process({src,gridW:W,gridH:H,mode:'perfect',pal}).result;
  const a=PC.crownOf(seed,src,pal,W,H),b=PC.crownOf(seed,src,pal,W,H);
  assert.strictEqual(a.crown,b.crown,'crown deterministic');
  const c1=PC.champion({FS:seed},src,pal,W,H,{});
  const c2=PC.champion({FS:seed},src,pal,W,H,{});
  assert.deepStrictEqual(Array.from(c1.result),Array.from(c2.result),'champion deterministic');
}

// ---- transparency: empty pegs contribute nothing, crown finite + parity ----
{
  const W=14,H=12,src=gradientSrc(W,H);
  for(let i=0;i<W*H;i+=4)src[i*4+3]=0;
  const seed=BP.process({src,gridW:W,gridH:H,mode:'perfect',pal}).result;
  const c=PC.crownOf(seed,src,pal,W,H);
  assert.ok(Number.isFinite(c.crown),'crown finite with transparency');
  assert.ok(Math.abs(c.crown-refCrown(seed,src,pal,W,H))<1e-6,'parity holds with transparency');
}

// ---- empty grid ----
{
  const c=PC.crownOf(new Int32Array(0),new Uint8ClampedArray(0),pal,0,0);
  assert.strictEqual(c.crown,0);
  const ch=PC.champion({},new Uint8ClampedArray(0),pal,0,0,{});
  assert.strictEqual(ch.result.length,0);
  assert.strictEqual(ch.crown,0);
}

// ---- pipeline opt-in wiring (o.crown): default bit-identical; the champion
// stage pools the configured grid + the four raw dither families and emits the
// crown-minimum, so the output crown is ≤ EVERY family's crown by construction.
{
  const W=32,H=32,src=texturedSrc(W,H);
  const srcCopy=Uint8ClampedArray.from(src);
  const base={src,gridW:W,gridH:H,mode:'perfect',pal};
  const off=BP.process({...base});
  const off2=BP.process({...base,crown:false});
  assert.deepStrictEqual(Array.from(off.result),Array.from(off2.result),'explicit-off === default');
  assert.strictEqual(off.crown,null,'default crown info null');
  const on=BP.process({...base,crown:true});
  validGrid(on.result);
  assert.ok(on.crown&&typeof on.crown.name==='string'&&on.crown.name.length>0,'pipeline reports the winning candidate');
  assert.ok(Number.isFinite(on.crown.crown)&&Number.isFinite(on.crown.far),'crown diagnostics finite');
  // reported crown === fresh crownOf on the emitted grid (no post-stage drift)
  const fresh=PC.crownOf(on.result,src,pal,W,H);
  assert.ok(Math.abs(on.crown.crown-fresh.crown)<1e-9,'reported crown parity with emitted grid');
  // dominance over every pooled raw family AND the configured default
  const families={configured:off.result};
  for(const d of ['none','bayer','blue','fs'])families[d]=BP.process({...base,dither:d}).result;
  for(const [name,grid] of Object.entries(families)){
    const c=PC.crownOf(grid,src,pal,W,H);
    assert.ok(fresh.crown<=c.crown+1e-9,`pipeline champion ≤ ${name}: ${fresh.crown} <= ${c.crown}`);
  }
  // determinism + source immutability
  const on2=BP.process({...base,crown:true});
  assert.deepStrictEqual(Array.from(on.result),Array.from(on2.result),'pipeline crown deterministic');
  assert.deepStrictEqual(Array.from(src),Array.from(srcCopy),'source never mutated');
}
console.log('perceptual.test.js: all assertions passed');