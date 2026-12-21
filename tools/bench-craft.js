'use strict';
/* Compare exactly the same generated bead grid before three post-processing
   choices. All comparisons use real MARD color indices and fixed board/color
   budgets. No gallery data, service credentials or external network needed.
   node tools/bench-craft.js [--quick] [--photo] [--stock] [--out DIR]
   [--input FILE ...] [--only-input]
   --photo uses Python/Pillow to decode the already-shipped NASA JPEG. */
const {execFileSync}=require('node:child_process');
const {performance}=require('node:perf_hooks');
const fs=require('node:fs');
const path=require('node:path');
const CM=require('../public/js/colormath.js');
const PH=require('../public/js/physical.js');
const B=require('../public/js/brands.js');
const BP=require('../public/js/pipeline.js');
const A=require('../public/js/advisor.js');
const RS=require('../public/js/resample.js');
const {cleanCraft,CRAFT_BLOCK_SLACK}=require('../public/js/craft-clean.js');

function rng(seed){
  return ()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296};
}

function fixture(name,w,h,pixel){
  const rgba=new Uint8ClampedArray(w*h*4),rand=rng(3031715);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    rgba.set(pixel((x+.5)/w,(y+.5)/h,rand()),(x+y*w)*4);
  }
  return {name,w,h,rgba};
}
const dot=(x,y,xx,yy,r)=>Math.hypot(x-xx,y-yy)<r;
function examples(){
  return [
    fixture('portrait',174,174,(x,y,n)=>{
      const face=((x-.50)/.25)**2+((y-.54)/.36)**2<1;
      const hair=((x-.50)/.29)**2+((y-.44)/.33)**2<1&&(y<.40||Math.abs(x-.5)>.22);
      let rgb=face?[225+22*x,149+30*y,117+20*y]:[40+65*x,89+60*y,125+52*y];
      if(hair)rgb=[63,37+22*x,34];
      if(dot(x,y,.415,.480,.035)||dot(x,y,.585,.480,.035))rgb=[35,23,30];
      if(dot(x,y,.416,.473,.013)||dot(x,y,.585,.474,.013))rgb=[247,239,221];
      if(Math.abs(y-.656-.32*(x-.5)**2)<.013&&Math.abs(x-.5)<.10)rgb=[146,54,60];
      return [...rgb.map(v=>v+(n-.5)*7),255];
    }),
    fixture('transparent-lines',174,174,(x,y,n)=>{
      if(Math.hypot(x-.5,y-.5)>.43||dot(x,y,.71,.31,.055))return [0,0,0,0];
      if(Math.abs(y-(.26+.44*x))<.012||Math.abs(x-.31)<.010)return [34,43,79,255];
      if(dot(x,y,.48,.24,.021)||dot(x,y,.58,.59,.017))return [251,218,113,255];
      return [213+7*n,140+35*y,110+22*x,255];
    }),
    fixture('flat-gradients',174,174,(x,y,n)=>{
      const cutoff=.39+.11*Math.sin(x*11);
      const broad=x>.63?[191+42*y,159+39*y,135+65*y]:y<cutoff?[71,123,139]:[153,114+33*y,106];
      if(dot(x,y,.20,.19,.019)||dot(x,y,.49,.75,.018))return [233,219,177,255];
      return [...broad.map((v,i)=>v+(n-.5)*(i?12:8)),255];
    }),
    fixture('coast-structure',174,116,(x,y,n)=>{
      const slope=.30+.17*Math.sin(x*6)+.042*Math.sin(x*18);
      if(Math.abs(y-slope)<.016)return [215,190,144,255];
      const base=y<slope?[57+34*y,96+18*x,139+15*x]:[75+49*x,119+33*y,55+30*y];
      if(y>slope&&(dot(x,y,.49,.53,.018)||dot(x,y,.65,.49,.023)))return [226,160,69,255];
      return [...base.map(v=>v+(n-.5)*14),255];
    }),
  ];
}
function loadPhoto(name,file){
  const raw=execFileSync('python3',['-c',
    'from PIL import Image,ImageOps; import sys,struct; im=ImageOps.exif_transpose(Image.open(sys.argv[1])).convert("RGBA"); im.thumbnail((1024,1024)); sys.stdout.buffer.write(struct.pack("<II",*im.size)+im.tobytes())',file],
    {maxBuffer:5*1024*1024});
  const w=raw.readUInt32LE(0),h=raw.readUInt32LE(4);
  if(raw.length!==8+w*h*4)throw new Error('unexpected RGBA dimensions for '+name);
  return {name,w,h,rgba:new Uint8ClampedArray(raw.subarray(8))};
}

const catalog=B.byId('mard').buildPalette(96,true);
const physical=PH.params({});
const palette=CM.buildPaletteCtx(catalog);
const effective=PH.effectiveCtx(palette,physical);
const F=n=>+n.toFixed(3);
function delta(p,a,q,b){
  return CM.deltaE2000(p[a],p[a+1],p[a+2],q[b],q[b+1],q[b+2]);
}
function grade(grid,src,w,h,stock){
  const ref=new Float64Array(w*h*3),tmp=new Float64Array(3);
  const cuts=new Uint8Array(w*h),colors=new Uint32Array(catalog.length);
  for(let i=0;i<grid.length;i++){
    if(grid[i]<0)continue;
    colors[grid[i]]++;
    CM.rgbToLabInto(tmp,src[4*i],src[4*i+1],src[4*i+2]);ref.set(tmp,i*3);
  }
  let tp=0,fp=0,fn=0,edgeAbs=0,pairs=0;
  function pair(i,j){
    if(grid[i]<0||grid[j]<0)return;
    const r=delta(ref,3*i,ref,3*j);
    const g=delta(palette.LAB,3*grid[i],palette.LAB,3*grid[j]);
    edgeAbs+=Math.abs(r-g);pairs++;
    if(r>=9&&g>=9)tp++;
    else if(r<9&&g>=9)fp++;
    else if(r>=9){fn++}
    if(r>=6){cuts[i]=1;cuts[j]=1}
  }
  for(let i=0;i<grid.length;i++){
    if(i%w!==w-1)pair(i,i+1);
    if(i+w<grid.length)pair(i,i+w);
  }
  const f=A.fidelity(grid,src,palette,w,h),simple=BP.singletonStats(grid,w,h);
  const flat=BP.beadComponents(grid,w,h).cells.filter(i=>!cuts[i]).length;
  const debt=stock?colors.reduce((sum,n,i)=>sum+(stock[i]>=0?Math.max(0,n-stock[i]):0),0):0;
  return {colors:colors.reduce((sum,n)=>sum+Number(n>0),0),beads:simple.beads,singles:simple.singletons,
    flatSingles:flat,edgeF1:F(2*tp/(2*tp+fp+fn||1)),edgeRecall:F(tp/(tp+fn||1)),
    edgeError:F(edgeAbs/(pairs||1)),meanDE:F(f.mean),p95DE:F(f.p95),groupDE:F(f.blockMean),groupP95:F(f.blockP95),stockDebt:debt};
}

function toPPM(rows,folder,label){
  const steps=rows.map(r=>r.w),nCols=5,gap=7,pad=7;
  const step=Math.max(3,Math.floor(174/Math.max(...steps)));
  const widths=rows.map(r=>r.w*step),maxWidth=Math.max(...widths);
  const height=rows.reduce((sum,r)=>sum+r.h*step+gap,pad*2),width=nCols*maxWidth+(nCols-1)*gap+pad*2;
  const img=Buffer.alloc(height*width*3,37);
  let row=pad;
  for(const r of rows){
    const variants=[null,r.defaultGrid,r.old,r.guarded,r.budgeted];
    for(let v=0;v<variants.length;v++){
      const labels=variants[v];
      for(let j=0;j<r.w*r.h;j++){
        const x=j%r.w,y=Math.floor(j/r.w);
        const idx=j*4;
        const rgb=labels?(labels[j]>=0?palette.RGB[labels[j]]:null):r.src[idx+3]>=128?r.src.subarray(idx,idx+3):null;
        for(let dy=0;dy<step;dy++)for(let dx=0;dx<step;dx++){
          const pos=(row+y*step+dy)*width+pad+v*(maxWidth+gap)+x*step+dx;
          img.set(rgb||((x+y)%2?[56,56,56]:[71,71,71]),pos*3);
        }
      }
    }
    row+=r.h*step+gap;
  }
  fs.writeFileSync(path.join(folder,label+'.ppm'),Buffer.concat([Buffer.from('P6\n'+width+' '+height+'\n255\n'),img]));
}

function run(){
  const args=process.argv.slice(2),quick=args.includes('--quick');
  const pics=args.includes('--only-input')?[]:examples();
  if(args.includes('--photo'))pics.push(loadPhoto('nasa-earth',path.join(__dirname,'../public/assets/sample-earth.jpg')));
  for(let i=0;i<args.length;i++)if(args[i]==='--input'){
    const file=args[++i];if(!file)throw new Error('--input needs an image path');
    pics.push(loadPhoto(path.parse(file).name,file));
  }
  if(!pics.length)throw new Error('no benchmark fixtures selected');
  const sizes=quick?[29]:[29,58],caps=quick?[12]:[12,24],results=[],contact=[];
  const stockMode=args.includes('--stock');
  const stock=stockMode?catalog.map((e,i)=>i%7===0?-1:i%11===0?115:0):null;
  for(const pic of pics)for(const w of sizes)for(const cap of caps){
    const h=Math.max(1,Math.round(w*pic.h/pic.w)),src=RS.resampleLinear(pic.rgba,pic.w,pic.h,w,h);
    const start=performance.now();
    const out=BP.process({src,gridW:w,gridH:h,maxColors:cap,pal:palette,metric:'hellwig',dither:'fs',
      mode:'perfect',crown:true,adaptive:true,phys:true,stock});
    const pipelineMs=F(performance.now()-start);
    const seed=out.result;
    const old=BP.cleanSingletons(seed,w,h).result;
    const startGuard=performance.now();
    const guard=cleanCraft(seed,src,w,h,effective,{stock});
    const cleanMs=F(performance.now()-startGuard);
    const startBudget=performance.now();
    const budget=cleanCraft(seed,src,w,h,effective,{stock,nominal:palette,blockSlack:CRAFT_BLOCK_SLACK});
    const budgetMs=F(performance.now()-startBudget);
    const row={fixture:pic.name,dimensions:[w,h],cap,pipelineMs,cleanMs,budgetMs,seed:grade(seed,src,w,h,stock),
      classic:grade(old,src,w,h,stock),guarded:grade(guard.result,src,w,h,stock),budgeted:grade(budget.result,src,w,h,stock)};
    results.push(row);
    if(w===29&&cap===12)contact.push({w,h,src,defaultGrid:seed,old,guarded:guard.result,budgeted:budget.result});
  }
  const i=args.indexOf('--out');
  if(i>=0){
    const folder=args[i+1];if(!folder)throw new Error('--out needs a directory');
    fs.mkdirSync(folder,{recursive:true});
    toPPM(contact,folder,stockMode?'craft-stock':'craft-comparison');
    fs.writeFileSync(path.join(folder,stockMode?'craft-stock.json':'craft-comparison.json'),JSON.stringify(results,null,2)+'\n');
  }
  for(const r of results){
    const a=r.seed,b=r.classic,c=r.guarded,d=r.budgeted;
    console.log(r.fixture.padEnd(19),r.dimensions.join('x').padEnd(7),'K='+r.cap,
      '孤珠 '+a.singles+'→'+b.singles+'/'+c.singles+'/'+d.singles,
      '平坦 '+a.flatSingles+'→'+b.flatSingles+'/'+c.flatSingles+'/'+d.flatSingles,
      'F1 '+a.edgeF1+'→'+b.edgeF1+'/'+c.edgeF1+'/'+d.edgeF1,
      '组 ΔE '+a.groupDE+'→'+b.groupDE+'/'+c.groupDE+'/'+d.groupDE,
      '颜色 '+a.colors+'→'+b.colors+'/'+c.colors+'/'+d.colors,
      '缺料 '+a.stockDebt+'→'+b.stockDebt+'/'+c.stockDebt+'/'+d.stockDebt);
  }
}
if(require.main===module)run();

module.exports={loadPhoto,palette};
