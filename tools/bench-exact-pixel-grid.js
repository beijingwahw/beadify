'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {performance}=require('node:perf_hooks'),{execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {loadPhoto}=require('./bench-craft.js'),fixtures=require('./workshop-photos.json');
const {byId,hexToRgb}=require('../public/js/brands.js');
const {resampleLinear}=require('../public/js/resample.js');
const {compatibleUnit,pixelGrid}=require('../public/js/exact-pixel-grid.js');
const colors=byId('mard').FULL.filter(e=>['D6','E2','E4','G2','H1','H7','A1','A2','B4','C6'].includes(e.code)).map(e=>[...hexToRgb(e.hex),255]);
function sprite(id,w,h){
  const cells=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    let v=-1;
    if(id===0&&Math.abs(x-w/2)+Math.abs(y-h/2)<.66*w)v=((x+y)%8<2?6:3)+(x>w/2?1:0);
    if(id===1&&Math.abs(y-h*.53)<(x%9)+2)v=(x+y*2)%11<4?6:(y>h*.6?1:4);
    if(id===2&&(x>=2&&x<w-2&&y>3&&y<h-3))v=(y%9>=5?6:4)+(x%11<5?1:0);
    if(id===3&&(x%11!==y%9))v=(x%9<4?1:7)+(y%11<6?0:1);
    if(x===3&&y>=5&&y<9)v=7;
    if(y===6&&x>=4&&x<12)v=0;
    if(x===w-2&&y===h-2)v=8;
    if(v!==-1)cells.set(colors[v],(y*w+x)*4);
  }
  return {w,h,cells};
}
function expand(cells,cols,rows,W,H,noiseBehind=false){
  const rgba=new Uint8ClampedArray(W*H*4);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const i=(Math.floor(y*rows/H)*cols+Math.floor(x*cols/W))*4,p=(y*W+x)*4;
    rgba.set(cells.subarray(i,i+4),p);
    if(noiseBehind&&!rgba[p+3]){rgba[p]=x*17%256;rgba[p+1]=y*45%256}
  }
  return rgba;
}
function equalAt(a,i,b,j){
  const x=a[i+3],y=b[j+3];
  return x===y&&(x===0||(a[i]===b[j]&&a[i+1]===b[j+1]&&a[i+2]===b[j+2]));
}
function brute(data,W,H){
  for(let d=Math.min(W,H);d>=1;d--){
    if(W%d||H%d)continue;
    let ok=true;
    for(let y=0;ok&&y<H;y++)for(let x=0;ok&&x<W;x++)ok=equalAt(data,(y*W+x)*4,data,(Math.floor(y/d)*d*W+Math.floor(x/d)*d)*4);
    if(ok)return d;
  }
  throw Error('unreachable');
}
function elapsed(fn){
  const t=performance.now(),value=fn();
  return {value,ms:+(performance.now()-t).toFixed(5)};
}
function difference(a,b){
  let n=0;
  for(let i=0;i<a.length;i+=4)if(!equalAt(a,i,b,i))n++;
  return n;
}
function pngAlter(data,W,H,variant){
  const input=Buffer.from(data.buffer,data.byteOffset,data.byteLength);
  const code=[
    'import io,sys',
    'from PIL import Image',
    'w,h,v=int(sys.argv[1]),int(sys.argv[2]),sys.argv[3]',
    'im=Image.frombytes("RGBA",(w,h),sys.stdin.buffer.read())',
    'if v=="jpeg":',
    ' buf=io.BytesIO(); im.convert("RGB").save(buf,format="JPEG",quality=96); buf.seek(0); im=Image.open(buf).convert("RGBA")',
    'else: im=im.transform((w,h),Image.Transform.AFFINE,(1,0,.5,0,1,.5),Image.Resampling.BILINEAR)',
    'sys.stdout.buffer.write(im.tobytes())',
  ].join('\n');
  return new Uint8ClampedArray(execFileSync('python3',['-c',code,W,H,variant],{input,maxBuffer:8*1024*1024}));
}
function run(){
  const [dir,out]=process.argv.slice(2);
  if(!dir||!out)throw Error('usage: node tools/bench-exact-pixel-grid.js FIXTURES REPORT.json');
  const positives=[],negatives=[];
  function no(label,data,w,h){
    const {value,ms}=elapsed(()=>compatibleUnit(data,w,h));
    assert.equal(value,null,label+' must not suggest a new size');
    negatives.push({label,w,h,ms});
  }
  for(const [i,[w,h]] of [[16,19],[19,16],[29,20],[48,16]].entries()){
    const {cells}=sprite(i,w,h);
    no('unreplicated '+i,cells,w,h);
    for(const k of [2,3,5,7]){
      const W=w*k,H=h*k,data=expand(cells,w,h,W,H,true);
      const [a,b,c]=Array.from({length:3},()=>elapsed(()=>compatibleUnit(data,W,H)));
      const u=a.value;
      assert.deepEqual([u.unit,u.columns,u.rows],[k,w,h]);assert.equal(brute(data,W,H),k);
      assert.deepEqual(pixelGrid(data,W,H,k),cells);
      assert.deepEqual(resampleLinear(data,W,H,w,h),cells,'existing exact area at the recognized size preserves normalized source');
      assert.equal(difference(data,expand(cells,w,h,W,H)),0);
      const baseW=29,baseH=Math.max(1,Math.round(29*H/W));
      const base=resampleLinear(data,W,H,baseW,baseH);
      const differs=difference(data,expand(base,baseW,baseH,W,H));
      const colorsOf=g=>new Set(Array.from({length:g.length/4},(_,i)=>g[i*4+3]?[...g.slice(i*4,i*4+4)].join(','):'transparent')).size;
      positives.push({sprite:i,unit:k,w,h,W,H,recognized:u,sourceColors:colorsOf(cells),baselineColors:colorsOf(base),
        baselineDifferent:differs,baselineDifferentFraction:+(differs/(W*H)).toFixed(5),restoredDifferent:0,timeMs:[a.ms,b.ms,c.ms]});
      if(k===3){
        const shifted=new Uint8ClampedArray(data.length);
        for(let y=0;y<H;y++)for(let x=1;x<W;x++)shifted.set(data.subarray(4*(y*W+x-1),4*(y*W+x)),4*(y*W+x));
        no('off-grid margin '+i,shifted,W,H);
        const damaged=data.slice();damaged[1]^=23;damaged[3]=255;no('single off-grid pixel '+i,damaged,W,H);
        const partial=data.slice();partial[3]=128;no('partial opacity '+i,partial,W,H);
        no('fractional sampling '+i,pngAlter(data,W,H,'bilinear'),W,H);
        if(i===0)no('JPEG roundtrip',pngAlter(data,W,H,'jpeg'),W,H);
      }
    }
  }
  const stripes=new Uint8ClampedArray(144*144*4).fill(255);
  no('uniform',stripes,144,144);
  for(let y=0;y<144;y++)for(let x=0;x<144;x++)stripes[(y*144+x)*4]=x%24<12?0:255;
  no('only one axis has transitions',stripes,144,144);
  no('bounded by source area',new Uint8ClampedArray(1024*1026*4),1024,1026);
  for(const item of fixtures){
    const file=item.repoFile?path.join(__dirname,'..',item.repoFile):path.join(dir,item.file);
    assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'),item.sha256);
    const f=loadPhoto(item.id,file);no(item.id,f.rgba,f.w,f.h);
  }
  fs.writeFileSync(out,JSON.stringify({node:process.version,positives,negatives},null,2)+'\n');
  console.log(JSON.stringify({positives:positives.length,negatives:negatives.length,minimumGridRestored:positives.map(x=>x.restoredDifferent).reduce((a,b)=>a+b,0),
    baselineCaseRange:[Math.min(...positives.map(x=>x.baselineDifferentFraction)),Math.max(...positives.map(x=>x.baselineDifferentFraction))],
    proofMaxMs:Math.max(...positives.flatMap(x=>x.timeMs)),photoEarlyNegativeMs:negatives.slice(-5).map(x=>[x.label,x.ms])}));
}
run();
