'use strict';
const assert = require('node:assert');
// require(esm): public/js modules are real ESM (node >= 22)
const CM = require('../public/js/colormath.js');
const BP = require('../public/js/pipeline.js');
const PC = require('../public/js/perceptual.js');
const RA = require('../public/js/adaptive.js');

const hexes=['#000000','#ffffff','#545a61','#c7cbd0','#d6322f','#8e1f28','#f0665a','#f08a2c',
             '#d9a21b','#f6d743','#3a7d44','#2f5fd6','#7a4b32','#e3b48c','#eeafa9','#5b2d8e'];
const pal=CM.buildPaletteCtx(hexes.map(hex=>({hex})));
const palN=hexes.length;
const CSF=[0.13,0.24,0.30,0.33];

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

// independent reference regional crown: rebuild the linear-light pyramid from
// scratch (no frontier/perceptual internals), assign each block to the tile
// containing its top-left cell at the PHYSICAL scale, aggregate CSF-weighted
// ΔE2000 per tile with weight renormalization for tiny edge tiles.
function refRegional(result,src,pal,W,H,T){
  const total=W*H,n=pal.LAB instanceof Float64Array?pal.LAB.length/3:pal.LAB.length;
  const cols=Math.ceil(W/T),rows=Math.ceil(H/T),nT=cols*rows;
  const tSum=new Float64Array(nT*4),tCnt=new Int32Array(nT*4);
  if(!total)return new Float64Array(nT);
  let w=W,h=H,phys=0;
  let s=new Float64Array(total*3),b=new Float64Array(total*3),c=new Int32Array(total);
  for(let i=0;i<total;i++){
    const v=result[i];if(src[i*4+3]<128||v<0||v>=n)continue;
    const o=i*3;
    s[o]=CM.srgbToLinear(src[i*4]);s[o+1]=CM.srgbToLinear(src[i*4+1]);s[o+2]=CM.srgbToLinear(src[i*4+2]);
    const pr=pal.RGB[v];b[o]=CM.srgbToLinear(pr[0]);b[o+1]=CM.srgbToLinear(pr[1]);b[o+2]=CM.srgbToLinear(pr[2]);
    c[i]=1;
  }
  const levels=[];
  for(;;){
    const lab=[0,0,0],bl=[0,0,0],blocks=[];
    for(let by=0;by<h;by++)for(let bx=0;bx<w;bx++){
      const i=by*w+bx;if(!c[i])continue;const o=i*3;
      CM.linearToLabInto(lab,s[o]/c[i],s[o+1]/c[i],s[o+2]/c[i]);
      CM.linearToLabInto(bl,b[o]/c[i],b[o+1]/c[i],b[o+2]/c[i]);
      const de=CM.deltaE2000(lab[0],lab[1],lab[2],bl[0],bl[1],bl[2]);
      const x0=bx*(1<<phys),y0=by*(1<<phys);
      blocks.push({de,ti:((y0/T)|0)*cols+((x0/T)|0)});
    }
    levels.push(blocks);
    if(levels.length===4||(w===1&&h===1))break;
    const nw=Math.max(1,(w+1)>>1),nh=Math.max(1,(h+1)>>1);
    const ns=new Float64Array(nw*nh*3),nb=new Float64Array(nw*nh*3),nc=new Int32Array(nw*nh);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const si=y*w+x;if(!c[si])continue;const di=(y>>1)*nw+(x>>1),so=si*3,dd=di*3;
      ns[dd]+=s[so];ns[dd+1]+=s[so+1];ns[dd+2]+=s[so+2];
      nb[dd]+=b[so];nb[dd+1]+=b[so+1];nb[dd+2]+=b[so+2];nc[di]+=c[si];
    }
    w=nw;h=nh;s=ns;b=nb;c=nc;phys++;
  }
  while(levels.length<4)levels.push(levels[levels.length-1]);
  for(let li=0;li<4;li++)for(const blk of levels[li]){tSum[blk.ti*4+li]+=blk.de;tCnt[blk.ti*4+li]++}
  const regional=new Float64Array(nT);
  for(let t=0;t<nT;t++){
    let acc=0,wgt=0;
    for(let i=0;i<4;i++){const cc=tCnt[t*4+i];if(!cc)continue;acc+=CSF[i]*(tSum[t*4+i]/cc);wgt+=CSF[i]}
    regional[t]=wgt?acc/wgt:0;
  }
  return regional;
}

// ---- partition validation: power of two ≥ 8, else default 8 ----
{
  assert.strictEqual(RA.partition(30,20).T,8);
  assert.strictEqual(RA.partition(30,20,7).T,8);
  assert.strictEqual(RA.partition(30,20,12).T,8);
  assert.strictEqual(RA.partition(30,20,16).T,16);
  assert.strictEqual(RA.partition(30,20,32).T,32);
  assert.strictEqual(RA.partition(30,20,16).cols,2);
  assert.strictEqual(RA.partition(30,20,16).rows,2);
}

// ---- regional parity: production === independent reference (odd edges, tiny
// grids with coarsest-repeat aliasing, multiple tile sizes) ----
for(const [W,H] of [[24,24],[23,17],[5,3],[1,1],[2,2],[31,25]]){
  const src=texturedSrc(W,H);
  const seed=BP.process({src,gridW:W,gridH:H,mode:'perfect',pal}).result;
  for(const T of [8,16]){
    const prod=RA.regionalCrownOf(seed,src,pal,W,H,{tileSize:T});
    const ref=refRegional(seed,src,pal,W,H,prod.tiles.T);
    assert.strictEqual(prod.regional.length,ref.length);
    for(let t=0;t<ref.length;t++){
      assert.ok(Math.abs(prod.regional[t]-ref[t])<1e-6,`regional parity ${W}x${H} T${T} tile${t}: ${prod.regional[t]} vs ${ref[t]}`);
    }
    const g=PC.crownOf(seed,src,pal,W,H);
    assert.ok(Math.abs(prod.crown-g.crown)<1e-6,'global crown parity');
  }
}

// ---- THE EXACT INVARIANT: per-region dominance by construction. For every
// tile, the composite's regional crown equals the picked family's and is ≤
// EVERY candidate's (no scored block straddles aligned tiles). ----
{
  const W=32,H=32,src=texturedSrc(W,H);
  const base={src,gridW:W,gridH:H,mode:'perfect',pal};
  const candidates={};
  for(const d of ['none','bayer','blue','fs'])candidates[d]=BP.process({...base,dither:d}).result;
  const a=RA.adaptive(candidates,src,pal,W,H,{});
  const {T,cols,rows}=a.tiles;
  const refComp=refRegional(a.result,src,pal,W,H,T);
  const refCand={};
  for(const [name,grid] of Object.entries(candidates))refCand[name]=refRegional(grid,src,pal,W,H,T);
  for(let t=0;t<cols*rows;t++){
    const winner=a.picks[t];
    assert.ok(Math.abs(refComp[t]-refCand[winner][t])<1e-9,`tile ${t}: composite == winner ${winner}`);
    for(const [name,ref] of Object.entries(refCand)){
      assert.ok(refComp[t]<=ref[t]+1e-9,`tile ${t}: composite ≤ ${name} (${refComp[t]} <= ${ref[t]})`);
    }
  }
  // field crowns parity with perceptual.crownOf
  for(const f of a.field){
    const c=PC.crownOf(candidates[f.name],src,pal,W,H);
    assert.ok(Math.abs(f.crown-c.crown)<1e-9,`field crown parity ${f.name}`);
  }
}

// ---- INTELLIGENCE: a flat region and an out-of-palette mixed region choose
// DIFFERENT families, each the perceptually correct one. Left half = exact
// palette black (point sampling reproduces it with crown 0; dither pollutes).
// Right half = linear-light 50/50 black+white mean (sRGB 188, NOT in the
// 2-color palette): point sampling bands to white; a black/white checkerboard
// area-averages to the exact source at every coarse scale. Measurement must
// discover point→left, dither→right with no hand-coded rule. ----
{
  const pal2=CM.buildPaletteCtx([{hex:'#000000'},{hex:'#ffffff'}]);
  const W=32,H=32,T=8,cols=W/T;
  const mid=CM.linearToSrgb255(0.5); // sRGB byte of linear 0.5
  const src=new Uint8ClampedArray(W*H*4);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const i=(y*W+x)*4;
    const v=x<W/2?0:mid;
    src[i]=v;src[i+1]=v;src[i+2]=v;src[i+3]=255;
  }
  const point=new Int32Array(W*H),dither=new Int32Array(W*H);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const i=y*W+x;
    point[i]=x<W/2?0:(mid>127?1:0); // nearest: black left, white right
    dither[i]=(x+y)&1;              // checkerboard everywhere: exact mean right, pollution left
  }
  const a=RA.adaptive({point,dither},src,pal2,W,H,{margin:0});
  assert.strictEqual(a.picks.length,cols*(H/T));
  for(let t=0;t<a.picks.length;t++){
    const left=(t%cols)<cols/2;
    assert.strictEqual(a.picks[t],left?'point':'dither',`tile ${t} picks the region-optimal family`);
  }
  assert.ok(a.switches>0,'regions genuinely switch family');
  // and the composite beats BOTH global grids on the regional invariant
  const refComp=refRegional(a.result,src,pal2,W,H,T);
  const refPoint=refRegional(point,src,pal2,W,H,T);
  const refDither=refRegional(dither,src,pal2,W,H,T);
  for(let t=0;t<refComp.length;t++){
    assert.ok(refComp[t]<=Math.min(refPoint[t],refDither[t])+1e-9,'composite regional-optimal');
  }
  // hysteresis: a decisive margin keeps every tile on the global preference
  const ah=RA.adaptive({point,dither},src,pal2,W,H,{margin:1e6});
  assert.strictEqual(ah.switches,0,'huge margin → no switches');
  assert.ok(ah.picks.every(p=>p===ah.pref),'all tiles stay on global preference');
}

// ---- validity / transparency / determinism / immutability ----
{
  const W=24,H=20,src=texturedSrc(W,H);
  for(let i=0;i<W*H;i+=5)src[i*4+3]=0;
  const base={src,gridW:W,gridH:H,mode:'perfect',pal};
  const candidates={none:BP.process({...base,dither:'none'}).result,fs:BP.process({...base,dither:'fs'}).result};
  const copies=Object.fromEntries(Object.entries(candidates).map(([k,v])=>[k,Int32Array.from(v)]));
  const a=RA.adaptive(candidates,src,pal,W,H,{});
  for(let i=0;i<W*H;i++){
    const v=a.result[i];
    assert.ok(v===-1||(v>=0&&v<palN),'label stays on the hard palette');
    if(src[i*4+3]<128)assert.strictEqual(v,-1,'transparent peg stays empty');
  }
  const b=RA.adaptive(candidates,src,pal,W,H,{});
  assert.deepStrictEqual(Array.from(a.result),Array.from(b.result),'deterministic');
  assert.deepStrictEqual(a.picks,b.picks,'picks deterministic');
  for(const [k,v] of Object.entries(candidates))assert.deepStrictEqual(Array.from(v),Array.from(copies[k]),`${k} never mutated`);
}

// ---- empty grid / empty pool ----
{
  const a=RA.adaptive({},new Uint8ClampedArray(0),pal,0,0,{});
  assert.strictEqual(a.result.length,0);
  assert.deepStrictEqual(a.picks,[]);
  assert.strictEqual(a.pref,null);
  const r=RA.regionalCrownOf(new Int32Array(0),new Uint8ClampedArray(0),pal,0,0,{});
  assert.strictEqual(r.regional.length,0);
  assert.strictEqual(r.crown,0);
}
// ---- pipeline opt-in: default bit-identical; diagnostics reported; per-region
// dominance holds through the product pipeline against every pooled family ----
{
  const W=32,H=32,src=texturedSrc(W,H);
  const base={src,gridW:W,gridH:H,mode:'perfect',pal};
  const off=BP.process({...base});
  const off2=BP.process({...base,adaptive:false});
  assert.deepStrictEqual(Array.from(off.result),Array.from(off2.result),'explicit-off === default');
  assert.strictEqual(off.adaptive,null,'default adaptive=null');
  const on=BP.process({...base,adaptive:true});
  assert.ok(on.adaptive&&typeof on.adaptive.pref==='string','diagnostics: pref');
  assert.ok(Array.isArray(on.adaptive.picks),'diagnostics: picks');
  assert.strictEqual(on.adaptive.picks.length,on.adaptive.tiles.cols*on.adaptive.tiles.rows,'one pick per tile');
  assert.ok(typeof on.adaptive.switches==='number','diagnostics: switches');
  const T=on.adaptive.tiles.T;
  const refComp=refRegional(on.result,src,pal,W,H,T);
  const fams={configured:off.result};
  for(const d of ['none','bayer','blue','fs'])fams[d]=BP.process({...base,dither:d}).result;
  for(const [name,grid] of Object.entries(fams)){
    const ref=refRegional(grid,src,pal,W,H,T);
    for(let t=0;t<ref.length;t++){
      assert.ok(refComp[t]<=ref[t]+1e-9,`pipeline adaptive ≤ ${name} on tile ${t} (${refComp[t]} <= ${ref[t]})`);
    }
  }
  const srcCopy=Uint8ClampedArray.from(src);
  const on2=BP.process({...base,adaptive:true});
  assert.deepStrictEqual(Array.from(on.result),Array.from(on2.result),'pipeline adaptive deterministic');
  assert.deepStrictEqual(on.adaptive.picks,on2.adaptive.picks,'picks deterministic');
  assert.deepStrictEqual(Array.from(src),Array.from(srcCopy),'src never mutated');
}

// ---- adaptive + crown together: shared pool, composite joins the champion
// pool → global crown dominance over every family AND the standalone composite ----
{
  const W=32,H=32,src=texturedSrc(W,H);
  const base={src,gridW:W,gridH:H,mode:'perfect',pal};
  const both=BP.process({...base,adaptive:true,crown:true});
  assert.ok(both.adaptive&&both.crown,'both diagnostics reported');
  const cBoth=PC.crownOf(both.result,src,pal,W,H);
  assert.ok(Math.abs(cBoth.crown-both.crown.crown)<1e-6,'reported crown parity');
  const fams={configured:BP.process({...base}).result,adaptive:BP.process({...base,adaptive:true}).result};
  for(const d of ['none','bayer','blue','fs'])fams[d]=BP.process({...base,dither:d}).result;
  for(const [name,grid] of Object.entries(fams)){
    const c=PC.crownOf(grid,src,pal,W,H);
    assert.ok(cBoth.crown<=c.crown+1e-6,`both-on crown ≤ ${name} (${cBoth.crown} <= ${c.crown})`);
  }
}
console.log('adaptive.test.js: all assertions passed');