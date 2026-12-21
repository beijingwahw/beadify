'use strict';
/* Offline opt-in research. Exercise *occupancy*, not color quantization;
   the current application outputs a bead only for alpha >= 128.
   node tools/bench-silhouette.js [--pipeline] [--out display.ppm] [extra-photo.jpg ...] */
const path=require('node:path');
const fs=require('node:fs');
const {performance}=require('node:perf_hooks');
const {resampleLinear}=require('../public/js/resample.js');
const {analyzeCutout,applyCutoutAlpha,DEFAULT_TOLERANCE}=require('../public/js/cutout.js');
const {loadPhoto}=require('./bench-craft.js');

const clamp=(a,lo,hi)=>Math.max(lo,Math.min(hi,a));
const disc=(x,y,cx,cy,r)=>(x-cx)**2+(y-cy)**2<r*r;
const dseg=(x,y,ax,ay,bx,by)=>{
  const dx=bx-ax,dy=by-ay,t=clamp(((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy),0,1);
  return Math.hypot(x-ax-dx*t,y-ay-dy*t);
};
const box=(x,y,x0,x1,y0,y1)=>x>x0&&x<x1&&y>y0&&y<y1;
const shapes=[
  ['thin-bridge',(x,y)=>disc(x,y,.25,.51,.15)||disc(x,y,.75,.51,.15)||dseg(x,y,.27,.51,.73,.51)<.007],
  ['slanted-bridge',(x,y)=>disc(x,y,.27,.25,.145)||disc(x,y,.73,.73,.145)||dseg(x,y,.27,.25,.73,.73)<.008],
  ['thin-aperture',(x,y)=>disc(x,y,.50,.49,.35)&&dseg(x,y,.5,.30,.5,.68)>=.009],
  ['separate-edges',(x,y)=>box(x,y,.15,.488,.22,.75)||box(x,y,.507,.84,.22,.75)],
  ['thin-ring',(x,y)=>Math.abs(Math.hypot(x-.50,y-.50)-.295)<.012],
  ['solid-ring',(x,y)=>disc(x,y,.50,.50,.38)&&!disc(x,y,.51,.49,.19)],
  ['fork-and-holes',(x,y)=>(disc(x,y,.49,.50,.32)&&!disc(x,y,.37,.52,.053)&&!disc(x,y,.60,.42,.06))
    ||dseg(x,y,.73,.56,.93,.80)<.013||dseg(x,y,.77,.45,.93,.31)<.013],
  ['competing-thin',(x,y)=>((disc(x,y,.28,.28,.12)||disc(x,y,.72,.28,.12)||dseg(x,y,.28,.28,.72,.28)<.009)
    ||(box(x,y,.24,.76,.54,.80)&&dseg(x,y,.3,.667,.69,.667)>=.008))],
];
function synthetic(name,shape,w,h,phase){
  const s=8,sw=w*s,sh=h*s,rgba=new Uint8ClampedArray(sw*sh*4);
  for(let y=0;y<sh;y++)for(let x=0;x<sw;x++){
    const xx=(x+.5+phase*s)/sw,yy=(y+.5+phase*s*.81)/sh;
    const p=(x+y*sw)*4;
    if(shape(xx,yy)){
      rgba[p]=66+155*xx;rgba[p+1]=170-80*yy;rgba[p+2]=136+42*yy;rgba[p+3]=255;
    }
  }
  return {name:name+':'+phase,w:sw,h:sh,rgba};
}
const {alphaOf,regions,signature,score,simpleFlip,analyzeSilhouette}=require('../public/js/silhouette-analysis.js');
function compare(pic,w,h){
  const alpha=alphaOf(resampleLinear(pic.rgba,pic.w,pic.h,w,h));
  const fine=alphaOf(resampleLinear(pic.rgba,pic.w,pic.h,w*4,h*4));
  return {name:pic.name,...analyzeSilhouette(alpha,fine,w,h,true)};
}

function createSheet(rows,file){
  const sz=146,gap=8,width=sz*6+gap*7,height=rows.length*(sz+gap)+gap;
  const data=Buffer.alloc(width*height*3,242);
  for(let r=0;r<rows.length;r++){
    const row=rows[r],masks=[row.alpha,row.base,row.loose?.mask||row.base,row.guarded?.mask||row.base,row.localized?.mask||row.base,row.holeGuard?.mask||row.base];
    for(let col=0;col<masks.length;col++){
      const mask=masks[col],left=gap+(sz+gap)*col,top=gap+(sz+gap)*r;
      for(let y=0;y<sz;y++)for(let x=0;x<sz;x++){
        const ix=Math.floor(row.w*x/sz),iy=Math.floor(row.h*y/sz),i=ix+iy*row.w,p=((top+y)*width+left+x)*3;
        const on=col===0?mask[i]/255:mask[i];
        const changed=col>=2&&mask[i]!==row.base[i];
        const bg=((ix>>1)+(iy>>1))%2?225:245;
        const color=changed?[201,99,21]:[25,84,103];
        for(let c=0;c<3;c++)data[p+c]=changed&&!mask[i]?[240,187,128][c]:bg*(1-on)+color[c]*on;
      }
    }
  }
  fs.writeFileSync(file,Buffer.concat([Buffer.from(`P6\n${width} ${height}\n255\n`),data]));
}

function fullPipeline(comparison,pic){
  const {w,h,base}=comparison,candidate=comparison.holeGuard;
  if(!candidate)return null;
  const {process:solve}=require('../public/js/pipeline.js');
  const {palette}=require('./bench-craft.js');
  const src=resampleLinear(pic.rgba,pic.w,pic.h,w,h);
  const effective=new Uint8ClampedArray(src);
  for(let i=0;i<base.length;i++)if(candidate.mask[i]!==base[i])effective[4*i+3]=candidate.mask[i]?128:127;
  const setup={gridW:w,gridH:h,maxColors:12,pal:palette,metric:'hellwig',mode:'perfect',phys:true,crown:true,adaptive:true};
  const result=rgba=>solve({...setup,src:rgba}).result;
  const a=result(src),b=result(effective);
  const used=m=>new Set(m.filter(n=>n>=0)).size;
  let same=0,shared=0,different=0;
  for(let i=0;i<a.length;i++){
    if(a[i]>=0&&b[i]>=0){shared++;if(a[i]===b[i])same++}
    if(Number(b[i]>=0)!==candidate.mask[i])different++;
  }
  if(different||used(a)>12||used(b)>12)throw new Error('pipeline diverged from planned mask or color ceiling');
  const {repairFixedPalette}=require('../public/js/fixed-palette-matte.js');
  const PH=require('../public/js/physical.js');
  const pal=PH.effectiveCtx(palette,PH.params(true)),n=pal.LAB.length/3;
  const stock=new Int32Array(n);
  for(const bead of a)if(bead>=0)stock[bead]++;
  const fixedOptions={result:a,mask:candidate.mask,src,w,h,pal};
  const summarize=z=>{
    let recolored=0,mismatch=0;
    for(let i=0;i<a.length;i++){
      if(a[i]>=0&&z.grid[i]>=0&&a[i]!==z.grid[i])recolored++;
      if(Number(z.grid[i]>=0)!==candidate.mask[i])mismatch++;
    }
    if(recolored||used(z.grid)>used(a)||z.applied&&mismatch||!z.applied&&z.grid!==a)throw new Error('fixed repair violated invariants');
    return {applied:z.applied,reason:z.reason,added:z.added,removed:z.removed,maxDE:+z.maxDE.toFixed(3),recolored,colors:used(z.grid)};
  };
  const frozen=summarize(repairFixedPalette(fixedOptions));
  const capped=summarize(repairFixedPalette({...fixedOptions,stock}));
  const headroom=Int32Array.from(stock,v=>v?v+3:0);
  const cappedWithSpare=summarize(repairFixedPalette({...fixedOptions,stock:headroom}));
  return {commonPegs:shared,sameColorAmongCommon:shared?+(same/shared).toFixed(4):1,colors:[used(a),used(b)],frozen,capped,cappedWithSpare};
}
function main(){
  const usePipeline=process.argv.includes('--pipeline');
  const paths=process.argv.slice(2).filter(p=>p!=='--pipeline'),at=paths.indexOf('--out'),out=at>=0?paths.splice(at,2)[1]:null;
  const now=performance.now(),rows=[];
  for(const [name,shape] of shapes)for(const w of [29,48,58])for(const phase of [0,.31,.63]){
    rows.push(compare(synthetic(name,shape,w,w,phase),w,w));
  }
  for(const file of [path.join(__dirname,'../public/assets/sample-earth.jpg'),...paths]){
    const pic=loadPhoto(path.basename(file),file),d=Math.max(pic.w,pic.h);
    const w=Math.max(1,Math.round(384*pic.w/d)),h=Math.max(1,Math.round(384*pic.h/d));
    const small=resampleLinear(pic.rgba,pic.w,pic.h,w,h);
    const cut=analyzeCutout(small,w,h).corner(DEFAULT_TOLERANCE);
    if(!cut){console.log(pic.name,': no corner matte');continue}
    applyCutoutAlpha(pic.rgba,pic.w,pic.h,cut.selection);
    for(const cols of [29,48,58]){
      const r=compare(pic,cols,Math.max(1,Math.round(cols*pic.h/pic.w)));
      if(usePipeline)r.pipeline=fullPipeline(r,pic);
      rows.push(r);
    }
  }
  function group(label,fx){
    const rr=rows.filter(fx),miss=rr.filter(r=>r.baseline.err);
    const report=r=>r?({t:r.t,components:r.s.sig[0],holes:r.s.sig[1],iou:+r.s.iou.toFixed(4),beads:r.s.beads,flips:r.flips,holeRecall:r.s.holeRecall===undefined?undefined:+r.s.holeRecall.toFixed(4)}):null;
    console.log(label,`${rr.length} cases, ${miss.length} baseline mismatches; loose improves ${miss.filter(r=>r.loose).length}, guarded improves ${miss.filter(r=>r.guarded).length}, localized improves ${miss.filter(r=>r.localized).length}, extent-guarded improves ${miss.filter(r=>r.holeGuard).length}`);
    for(const r of miss)console.log(JSON.stringify({name:r.name,grid:r.w+'x'+r.h,ref:r.reference,base:r.baseline,loose:report(r.loose),guarded:report(r.guarded),localized:report(r.localized),holeGuard:report(r.holeGuard),pipeline:r.pipeline}));
  }
  group('synthetic',r=>r.name.includes(':'));
  group('photo-derived matte',r=>!r.name.includes(':'));
  console.log('Total runtime on this machine (diagnostic only): '+Math.round(performance.now()-now)+' ms');
  if(out){
    const show=rows.filter(r=>r.baseline.err).filter((r,i,all)=>all.findIndex(p=>p.name.split(':')[0]===r.name.split(':')[0])===i);
    createSheet(show,out);
  }
}
if(require.main===module)main();
module.exports={regions,signature,score,compare,shapes,synthetic,simpleFlip};
