'use strict';
/* Optional offline comparison using the example JPEG and an independent
   holdout path. Pillow only decodes files on this computer. */
const path=require('node:path');
const BP=require('../public/js/pipeline.js');
const R=require('../public/js/resample.js');
const {applyCutoutAlpha,analyzeCutout,DEFAULT_TOLERANCE}=require('../public/js/cutout.js');
const B=require('./bench-craft.js');
const pics=[B.loadPhoto('nasa-earth',path.join(__dirname,'../public/assets/sample-earth.jpg'))];
for(let i=2;i<process.argv.length;i++)pics.push(B.loadPhoto(path.basename(process.argv[i]),process.argv[i]));
for(const pic of pics){
  const source=R.resampleLinear(pic.rgba,pic.w,pic.h,Math.round(384*pic.w/Math.max(pic.w,pic.h)),Math.round(384*pic.h/Math.max(pic.w,pic.h)));
  const w=Math.round(384*pic.w/Math.max(pic.w,pic.h)),h=source.length/(w*4);
  const tool=analyzeCutout(source,w,h);
  const preview=tool.corner(DEFAULT_TOLERANCE);
  if(!preview){console.log(pic.name,'no clear border background suggested');continue}
  console.log(pic.name,'preview distinct border region',Math.round(preview.selection.fraction*100)+'% of visible pixels');
  for(const gw of [29,48,58]){
    const gh=Math.max(1,Math.round(gw*pic.h/pic.w));
    const removed=applyCutoutAlpha(new Uint8ClampedArray(pic.rgba),pic.w,pic.h,preview.selection);
    const src=R.resampleLinear(pic.rgba,pic.w,pic.h,gw,gh);
    const masked=R.resampleLinear(removed,pic.w,pic.h,gw,gh);
    const world={gridW:gw,gridH:gh,maxColors:12,pal:B.palette,metric:'hellwig',mode:'perfect',phys:true,crown:true,adaptive:true};
    const a=BP.process({...world,src}).result,b=BP.process({...world,src:masked}).result;
    let nA=0,nB=0,sameColor=0,inside=0;
    for(let i=0;i<a.length;i++){
      if(a[i]>=0)nA++;if(b[i]>=0)nB++;
      if(a[i]>=0&&b[i]>=0){inside++;if(a[i]===b[i])sameColor++}
    }
    console.log(gw+'x'+gh,'pegs',nA+'→'+nB,'saves',((nA-nB)/nA*100).toFixed(1)+'%',
      'same colors among retained',Math.round(100*sameColor/inside)+'%');
  }
}
