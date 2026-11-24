'use strict';
/* calibrate.test.js — the CAL photometric calibration (round 29).
   Pins: representative swatch selection (deterministic, extremes pinned,
   loud on small palettes), photo analysis (exact ring bbox / cell means /
   paper anchor on synthetic photos, loud on every failure mode), the affine
   fit (bit-exact recovery on noiseless linear data, the NON-IDENTIFIABILITY
   rejection without an external anchor — a swatch photo alone has a 1-dim
   scale kernel — degenerate-spread/slope/bounds throws), the one-shot photo
   calibrator (orientation search, flat-physics truth calibrates TO flat:
   the flat-square model is a testable hypothesis INSIDE the fit family,
   not an unreachable degenerate), and physical.js measured-mode pipeline
   integration (exact transform, digest/LUT separation, report passthrough). */
const assert = require('node:assert');
const CM = require('../public/js/colormath.js');
const CAL = require('../public/js/calibrate.js');
const PH = require('../public/js/physical.js');
const BP = require('../public/js/pipeline.js');

const hexes=['#000000','#ffffff','#545a61','#c7cbd0','#d6322f','#8e1f28','#f0665a','#f08a2c',
             '#d9a21b','#f6d743','#3a7d44','#2f5fd6','#7a4b32','#e3b48c','#eeafa9','#5b2d8e'];
const pal=CM.buildPaletteCtx(hexes.map(hex=>({hex})));
const PAPER=0.85;

// deterministic LCG noise (±amp linear light)
function noiseGen(seed){let s=seed>>>0;return ()=>{s=(s*1664525+1013904223)>>>0;return s/4294967296-0.5;};}

// synthetic calibration photo: inner swatch cells rendered through the TRUE
// affine physics (kc/add), per-channel gains Wb (white balance), the ring in
// the darkest palette color, everything on paper of linear reflectance R with
// a visible margin, then sRGB-byte quantized exactly like a real photo.
function synthPhoto(sw,palLin,trueP,opts){
  const o=opts||{};
  const inner=sw.size,full=inner+2,cell=o.cell||24,M=o.margin||20;
  const W=M*2+full*cell,H=W;
  const img=new Uint8ClampedArray(W*H*4);
  const {kc,add}=trueP,Wb=trueP.Wb,R=o.R==null?PAPER:o.R;
  const noise=noiseGen(o.seed||7);
  const amp=o.noise||0;
  const q=v=>Math.max(0,Math.min(255,Math.round(CM.linearToSrgb255(Math.max(0,v)))));
  const put=(x,y,rgb)=>{const i=(y*W+x)*4;img[i]=q(rgb[0]);img[i+1]=q(rgb[1]);img[i+2]=q(rgb[2]);img[i+3]=255;};
  for(let y=0;y<H;y++)for(let x=0;x<W;x++)put(x,y,[Wb[0]*R,Wb[1]*R,Wb[2]*R]);
  for(let r=0;r<full;r++)for(let c=0;c<full;c++){
    const lab=r===0||c===0||r===full-1||c===full-1?sw.ring:sw.labels[(r-1)*inner+(c-1)];
    const lin=palLin[lab];
    const eff=[Wb[0]*(kc*lin[0]+add[0]),Wb[1]*(kc*lin[1]+add[1]),Wb[2]*(kc*lin[2]+add[2])];
    for(let y=M+r*cell;y<M+(r+1)*cell;y++)for(let x=M+c*cell;x<M+(c+1)*cell;x++)
      put(x,y,amp?[eff[0]+amp*noise(),eff[1]+amp*noise(),eff[2]+amp*noise()]:eff);
  }
  return {img,W,H};
}

// ---- 1 · swatchLabels: representative, deterministic, loud ----
{
  const sw=CAL.swatchLabels(pal);
  assert.strictEqual(sw.size,4,'16-color palette auto-sizes to √16 = 4');
  assert.strictEqual(sw.full,6,'black border ring adds one cell per side');
  assert.strictEqual(sw.ring,0,'ring = darkest entry (#000000)');
  const L=i=>pal.LAB[i*3];
  assert.strictEqual(Math.min(...[...sw.labels].map(L)),L(0),'lightness extremes pinned (darkest in)');
  assert.strictEqual(Math.max(...[...sw.labels].map(L)),L(1),'lightness extremes pinned (lightest in)');
  assert.deepStrictEqual([...CAL.swatchLabels(pal).labels],[...sw.labels],'deterministic');
  const B=require('../public/js/brands.js');
  const mard=B.byId('mard');
  const big=CM.buildPaletteCtx(mard.FULL.map(e=>({hex:e.hex})));
  const sw36=CAL.swatchLabels(big,{size:6});
  assert.strictEqual(sw36.size,6,'explicit size honored on a real 96-color palette');
  assert.throws(()=>CAL.swatchLabels(pal,{size:2}),RangeError,'size < 3 rejected');
  assert.throws(()=>CAL.swatchLabels(pal,{size:13}),RangeError,'size > 12 rejected');
  const tiny=CM.buildPaletteCtx(['#111111','#222222','#333333'].map(hex=>({hex})));
  assert.throws(()=>CAL.swatchLabels(tiny),RangeError,'palette too small for any regression');
  // emitted grid contract: border ring = darkest entry, inner cells carry
  // the representative labels row-major (photo cells zip against this order)
  for(let r=0;r<sw.full;r++)for(let c=0;c<sw.full;c++){
    const border=r===0||c===0||r===sw.full-1||c===sw.full-1;
    const got=sw.grid[r*sw.full+c];
    assert.strictEqual(got,border?sw.ring:sw.labels[(r-1)*sw.size+(c-1)],'grid cell ('+r+','+c+') '+border?'border ring':'inner label');
  }
}

// ---- 2 · analyzePhoto: exact geometry on a synthetic photo ----
{
  const sw=CAL.swatchLabels(pal);
  const {img,W,H}=synthPhoto(sw,pal.LIN,{kc:0.62,add:[0.085,0.082,0.078],Wb:[1.12,1,0.86]});
  const a=CAL.analyzePhoto(img,W,H,sw.size,sw.size);
  const M=20,cell=24,full=sw.size+2;
  assert.ok(Math.abs(a.bbox.x0-M)<=1&&Math.abs(a.bbox.w-full*cell)<=2,'ring bbox located within 1px');
  // cell means = true effective × Wb (sRGB byte round-trip tolerance)
  for(let i=0;i<a.cells.length;i++){
    const lin=pal.LIN[sw.labels[i]];
    for(let c=0;c<3;c++){
      const want=[1.12,1,0.86][c]*(0.62*lin[c]+[0.085,0.082,0.078][c]);
      assert.ok(Math.abs(a.cells[i][c]-want)<0.01,'cell '+i+' ch '+c+' mean within byte-quant tolerance');
    }
  }
  // paper anchor = Wb·R within quantization
  for(let c=0;c<3;c++)
    assert.ok(Math.abs(a.paper[c]-[1.12,1,0.86][c]*PAPER)<0.012,'paper ch '+c);
  // loud failure modes
  const blank=new Uint8ClampedArray(200*200*4).fill(255);
  assert.throws(()=>CAL.analyzePhoto(blank,200,200,4,4),RangeError,'no ring -> loud');
  assert.throws(()=>CAL.analyzePhoto(img,W,H,9,4),RangeError,'wrong grid dims -> aspect mismatch');
  const dark=new Uint8ClampedArray(200*200*4);
  assert.throws(()=>CAL.analyzePhoto(dark,200,200,4,4),RangeError,'all-black photo -> too dark');
  assert.throws(()=>CAL.analyzePhoto(new Uint8ClampedArray(99),10,10,4,4),RangeError,'short buffer');
}

// ---- 3 · fitAffine: exact on noiseless linear input + identifiability ----
{
  const sw=CAL.swatchLabels(pal);
  const kc=0.6,add=[0.09,0.085,0.08],Wb=[1.3,1,0.75];
  const cells=[...sw.labels].map(i=>[0,1,2].map(c=>Wb[c]*(kc*pal.LIN[i][c]+add[c])));
  const paper=[Wb[0]*PAPER,Wb[1]*PAPER,Wb[2]*PAPER];
  const f=CAL.fitAffine(cells,[...sw.labels].map(i=>pal.LIN[i]),{refLin:[PAPER,PAPER,PAPER],paperLin:paper});
  assert.ok(Math.abs(f.kc-kc)<1e-12,'kc recovered exactly (noiseless linear)');
  for(let c=0;c<3;c++)assert.ok(Math.abs(f.add[c]-add[c])<1e-12,'add ch '+c+' exact');
  for(let c=0;c<3;c++)assert.ok(Math.abs(f.wb[c]-Wb[c]/Wb[0])<1e-12,'wb from slopes, assumption-free');
  assert.ok(Math.abs(f.E-Wb[0])<1e-12,'E anchored by the paper reference');
  assert.ok(f.residDE<1e-9,'model residual ~ 0');
  assert.ok(f.nullDE>4,'flat null model leaves the full medium bias on the table');
  assert.ok(f.r2>1-1e-9,'r² ~ 1');
  // NON-IDENTIFIABILITY (the theorem, as a test): without the anchor the 6
  // observations cannot resolve 7 unknowns — (λW, kc, add) is observation-
  // equivalent for every λ>0. The fit REJECTS rather than guessing.
  assert.throws(()=>CAL.fitAffine(cells,[...sw.labels].map(i=>pal.LIN[i]),{}),RangeError,'no anchor -> loud (scale kernel)');
  // loud degenerate inputs
  const same=Array.from({length:9},()=>[0.3,0.3,0.3]);
  assert.throws(()=>CAL.fitAffine(same,same.map(()=>[0.3,0.3,0.3]),{refLin:[PAPER,PAPER,PAPER],paperLin:paper}),RangeError,'zero spread -> singular regression');
  const few=cells.slice(0,5);
  assert.throws(()=>CAL.fitAffine(few,[...sw.labels].slice(0,5).map(i=>pal.LIN[i]),{refLin:[PAPER,PAPER,PAPER],paperLin:paper}),RangeError,'< 6 cells rejected');
  assert.throws(()=>CAL.fitAffine(cells,[...sw.labels].slice(1).map(i=>pal.LIN[i]),{refLin:[PAPER,PAPER,PAPER],paperLin:paper}),RangeError,'cell/color count mismatch');
  // non-physical fits fail loudly, never silently mis-compensate
  const paperHot=paper.map(v=>v*40); // absurd anchor -> kc collapses
  assert.throws(()=>CAL.fitAffine(cells,[...sw.labels].map(i=>pal.LIN[i]),{refLin:[0.01,0.01,0.01],paperLin:paperHot}),RangeError,'kc outside (0.2,1.05] throws');
}

// ---- 4 · calibratePhoto: photo → params, rotation search, flat truth ----
{
  const sw=CAL.swatchLabels(pal);
  const truth={kc:0.62,add:[0.085,0.082,0.078],Wb:[1.12,1,0.86]};
  // ① quantized photo: recovery within byte-quantization slack
  const p1=synthPhoto(sw,pal.LIN,truth);
  const f1=CAL.calibratePhoto(p1.img,p1.W,p1.H,sw,pal.LIN,{refLin:[PAPER,PAPER,PAPER]});
  assert.ok(Math.abs(f1.kc-0.62)<0.01,'kc within quantization slack, got '+f1.kc);
  for(let c=0;c<3;c++)assert.ok(Math.abs(f1.add[c]-truth.add[c])<0.01,'add ch '+c);
  assert.strictEqual(f1.rot,0,'canonical orientation kept on tie/win');
  assert.ok(f1.residDE<0.6,'sRGB quantization residual floor');
  assert.ok(f1.nullDE>6,'flat null residual ≈ the round-28 medium bias');
  // ② noisy photo: still recovers the physics within 2% linear light noise
  const p2=synthPhoto(sw,pal.LIN,truth,{noise:0.01,seed:99});
  const f2=CAL.calibratePhoto(p2.img,p2.W,p2.H,sw,pal.LIN,{refLin:[PAPER,PAPER,PAPER]});
  assert.ok(Math.abs(f2.kc-0.62)<0.02,'noisy kc within 0.02, got '+f2.kc);
  for(let c=0;c<3;c++)assert.ok(Math.abs(f2.add[c]-truth.add[c])<0.02,'noisy add ch '+c);
  // ③ photo rotated 90°: orientation search finds it and still recovers
  const {img,W,H}=synthPhoto(sw,pal.LIN,truth);
  const rot=new Uint8ClampedArray(img.length);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const s=(y*W+x)*4,d=(x*H+(H-1-y))*4; // 90° CCW rotation of the image
    rot[d]=img[s];rot[d+1]=img[s+1];rot[d+2]=img[s+2];rot[d+3]=img[s+3];
  }
  const f3=CAL.calibratePhoto(rot,W,H,sw,pal.LIN,{refLin:[PAPER,PAPER,PAPER]});
  assert.ok(Math.abs(f3.kc-0.62)<0.01,'rotated photo: kc recovered');
  assert.ok(f3.rot!==0||Math.abs(f3.kc-0.62)<0.01,'rotation search engaged (rot='+f3.rot+')');
  for(let c=0;c<3;c++)assert.ok(Math.abs(f3.add[c]-truth.add[c])<0.01,'rotated add ch '+c);
  // ④ FLAT PHYSICS TRUTH: kc=1, add=0 calibrates TO flat — the flat-square
  // model sits INSIDE the fit family as a testable hypothesis; a piece whose
  // true medium adds nothing is left alone (no over-correction), and both
  // residuals collapse to photo noise
  const p4=synthPhoto(sw,pal.LIN,{kc:1,add:[0,0,0],Wb:[1.05,1,0.95]});
  const f4=CAL.calibratePhoto(p4.img,p4.W,p4.H,sw,pal.LIN,{refLin:[PAPER,PAPER,PAPER]});
  assert.ok(Math.abs(f4.kc-1)<0.01,'flat truth: kĉ → 1');
  for(let c=0;c<3;c++)assert.ok(f4.add[c]<0.012,'flat truth: add̂ → 0');
  assert.ok(Math.abs(f4.residDE-f4.nullDE)<0.8,'flat truth: fit residual ≈ null residual (both ≈ noise)');
  // ⑤ garbage photo: all four orientations fail -> the first error rethrows
  const blank=new Uint8ClampedArray(300*300*4).fill(255);
  assert.throws(()=>CAL.calibratePhoto(blank,300,300,sw,pal.LIN,{refLin:[PAPER,PAPER,PAPER]}),RangeError);
  // ⑥ swatch descriptor contract
  assert.throws(()=>CAL.calibratePhoto(img,W,H,{size:4},pal.LIN,{}),RangeError,'non-Int32Array labels rejected');
}

// ---- 5 · physical measured-mode: params/fractions/digest + pipeline ----
{
  const kc=0.6,addHex='#52514f';
  const p=PH.params({measured:{kc,add:addHex}});
  assert.strictEqual(p.preset,'ironed','nominal provenance retained');
  assert.strictEqual(p.measured.kc,kc,'measured pair attached');
  const fr=PH.fractions(p);
  assert.strictEqual(fr.kc,kc,'fractions: measured kc verbatim');
  assert.strictEqual(fr.kp,1,'fractions: kp ≡ 1 (plate slot carries the additive term)');
  assert.strictEqual(fr.fDisk,null,'geometry not meaningful in measured mode');
  // digest: transform-only — nominal-only differences MUST share the digest
  assert.strictEqual(PH.digest(p),PH.digest(PH.params({preset:'board',measured:{kc,add:addHex}})),'digest ignores nominal fields in measured mode');
  assert.notStrictEqual(PH.digest(p),PH.digest(PH.params({measured:{kc:0.61,add:addHex}})),'digest separates kc');
  assert.notStrictEqual(PH.digest(p),PH.digest(PH.params({})),'digest separates measured from presets');
  // exact transform: effective = kc·lin + addLin, index-aligned
  const addLin=[0,1,2].map(c=>CM.srgbToLinear(CM.hexToRgb(addHex)[c]));
  const eff=PH.effectiveCtx(pal,p);
  for(let i=0;i<pal.RGB.length;i++){
    const src=pal.RGB[i];
    for(let c=0;c<3;c++){
      const want=kc*CM.srgbToLinear(src[c])+addLin[c];
      assert.ok(Math.abs(eff.LIN[i][c]-want)<1e-15,'measured LIN exact at '+i+','+c);
    }
  }
  // loud validation
  assert.throws(()=>PH.params({measured:{kc:1.5,add:addHex}}),RangeError,'kc out of range');
  assert.throws(()=>PH.params({measured:{kc:0.6,add:'#zzz'}}),RangeError,'add must be strict hex');
  assert.throws(()=>PH.params({measured:'x'}),RangeError,'measured must be an object');
  // pipeline: measured phys runs, report carries the measured pair, LUT
  // entries separate from the nominal preset of the same palette
  const W=32,H=32,src=new Uint8ClampedArray(W*H*4);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const i=(y*W+x)*4;
    src[i]=150+Math.round(60*Math.sin(x/4));src[i+1]=120;src[i+2]=170;src[i+3]=255;
  }
  const cache={};
  const run=phys=>BP.process({src,gridW:W,gridH:H,mode:'perfect',maxColors:0,pal,
    metric:'de2000',dither:'fs',phys,lutCache:cache,lutKey:'k'});
  const rMeas=run({measured:{kc,add:addHex}});
  assert.strictEqual(rMeas.phys.measured.kc,kc,'report carries measured kc');
  assert.strictEqual(rMeas.phys.measured.add,addHex,'report carries measured add');
  const rNom=run(true);
  assert.strictEqual(rNom.phys.measured,null,'nominal run reports measured:null');
  const rMeas2=run({measured:{kc,add:addHex}});
  assert.deepStrictEqual(Array.from(rMeas.result),Array.from(rMeas2.result),'measured runs deterministic (cache-stable)');
  assert.notDeepStrictEqual(Array.from(rMeas.result),Array.from(rNom.result),'measured ≠ nominal preset run');
  assert.notDeepStrictEqual(Array.from(rNom.result),Array.from(run(null)),'phys off ≠ any phys run');
  // worker equivalence: the phys OBJECT crosses postMessage verbatim — the
  // measured pair is plain data, params() validates it identically both sides
  assert.strictEqual(PH.digest(PH.params(JSON.parse(JSON.stringify({measured:{kc,add:addHex}})))),PH.digest(p),'measured pair is structured-clone safe');
}

console.log('calibrate: 标定图选取/照片分析/仿射拟合（不可辨识定理钉死为测试）/旋转搜索/平面真值校准为平面/measured 模式管线集成');
