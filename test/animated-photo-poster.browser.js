/* global window,document */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {createHash}=require('node:crypto'),pw=require('playwright');
const {execFileSync}=require('node:child_process');
const e=process.env,url=e.BEADIFY_URL,media=e.BEADIFY_ANIMATED_FIXTURES,engine=e.BEADIFY_ENGINE||'chromium';
const width=Number(e.BEADIFY_WIDTH||320),origin=new URL(url).origin,offline=e.BEADIFY_ANIMATED_OFFLINE==='1';
const sha=b=>createHash('sha256').update(b).digest('hex');
const id=(p,k)=>p.locator('#'+k);
function stablePng(bytes,layout){
  assert.deepEqual([...bytes.subarray(0,8)],[137,80,78,71,13,10,26,10]);
  const visible=createHash('sha256').update(bytes.subarray(0,8)),pitches=[];
  const dim=[bytes.readUInt32BE(16),bytes.readUInt32BE(20)];
  for(let i=8;i+12<=bytes.length;){
    const n=bytes.readUInt32BE(i),type=bytes.toString('ascii',i+4,i+8),end=i+n+12;
    assert.ok(end<=bytes.length);
    if(type==='pHYs')pitches.push([bytes.readUInt32BE(i+8),bytes.readUInt32BE(i+12),bytes[i+16]]);
    if(engine!=='firefox'||type!=='deBG'||n!==16)visible.update(bytes.subarray(i,end));
    i=end;
  }
  assert.equal(pitches.length,1);assert.equal(pitches[0][2],1);
  // Some fresh Chromium contexts render one CJK title glyph differently
  // even for repeated identical PNG inputs with identical chart and PDF.
  // Preserve an exact comparison of every pixel outside that heading row,
  // including all actual beads, swatches and the row inventory codes.
  const pxPerPeg=pitches[0][0]*.005,scale=pxPerPeg/layout.cell;
  const titleFrom=Math.floor(pxPerPeg*layout.h+16*scale),titleTo=Math.ceil(pxPerPeg*layout.h+42*scale);
  assert.ok(titleFrom>layout.h*pxPerPeg&&titleTo<dim[1]);
  const py='from PIL import Image;from io import BytesIO;import sys,hashlib,json;im=Image.open(BytesIO(sys.stdin.buffer.read())).convert("RGBA");w,h=im.size;lo,hi=map(int,sys.argv[1:]);data=im.tobytes();before=4*w*lo;after=4*w*hi;print(json.dumps({"rgba":hashlib.sha256(data).hexdigest(),"outsideTitle":hashlib.sha256(data[:before]+data[after:]).hexdigest()}))';
  const rgba=JSON.parse(execFileSync('python3',['-c',py,String(titleFrom),String(titleTo)],{input:bytes}).toString());
  return {hash:visible.digest('hex'),...rgba,dim,pitches};
}
async function download(p,button,probe,layout){
  const awaiting=p.waitForEvent('download',{timeout:25000});awaiting.catch(()=>{});
  await id(p,button).click();
  const out=await awaiting,bytes=await fs.readFile(await out.path());
  if(probe&&e.BEADIFY_ANIMATED_CAPTURE&&button==='exportPngBtn'){
    await fs.mkdir(e.BEADIFY_ANIMATED_CAPTURE,{recursive:true});
    await fs.writeFile(path.join(e.BEADIFY_ANIMATED_CAPTURE,engine+'-'+probe+'.png'),bytes);
  }
  return {name:out.suggestedFilename(),...(button==='exportPngBtn'?stablePng(bytes,layout):{hash:sha(bytes)})};
}
async function initialize(browser){
  const context=await browser.newContext({viewport:{width,height:width<=360?568:900},acceptDownloads:true,reducedMotion:'reduce',
    serviceWorkers:offline?'allow':'block',hasTouch:width<=360,isMobile:width<=360&&engine!=='firefox'});
  const p=await context.newPage(),errors=[],foreign=[],writes=[];
  p.on('pageerror',err=>errors.push(err.message));
  p.on('request',r=>{
    if(!r.url().startsWith(origin+'/')&&!r.url().startsWith('blob:'))foreign.push(r.url());
    if(!['GET','HEAD'].includes(r.method()))writes.push(r.url());
  });
  await p.goto(url,{waitUntil:'domcontentloaded',timeout:60000});
  if(offline){
    assert.equal(engine,'chromium','real offline file readback is verified in Chromium here');
    await p.waitForFunction(()=>!!window.navigator.serviceWorker.controller,null,{timeout:30000});
    await context.setOffline(true);await p.reload({waitUntil:'domcontentloaded'});
  }
  await p.evaluate(()=>document.fonts.ready);
  return {p,context,errors,foreign,writes};
}
async function select(p,file,kind){
  await id(p,'fileInput').setInputFiles({name:'photo-frame',mimeType:kind,buffer:await fs.readFile(path.join(media,file))});
}
async function chart(ctx,file,kind){
  const {p}=ctx;
  await p.evaluate(()=>{window.priorPosterCanvas=window.BeadifyApp.state.src});
  await id(p,'fileInput').setInputFiles([]);
  await select(p,file,kind);
  await p.waitForFunction(()=>window.BeadifyApp.state.src!==window.priorPosterCanvas&&
    !document.getElementById('sourceReady').hidden,null,{timeout:20000});
  const src=await p.evaluate(()=>{
    const c=window.BeadifyApp.state.src;
    return {w:c.width,h:c.height,pixels:Array.from(c.getContext('2d').getImageData(0,0,c.width,c.height).data)};
  });
  assert.deepEqual([src.w,src.h],[144,144]);
  const source=sha(Buffer.from(src.pixels));
  await id(p,width<=360?'mbGenerate':'esGenerate').click();
  await id(p,'resultActions').waitFor({timeout:90000});
  const shape=await p.evaluate(()=>{
    const a=window.BeadifyApp,{result,gridW,gridH}=a.state;
    return {grid:[...result],w:gridW,h:gridH,stock:a.getColorCounts()};
  });
  const layout=await p.evaluate(()=>({h:window.BeadifyApp.state.gridH,cell:window.BeadifyApp.renderer.cellSize}));
  const pdf=await download(p,'boardsPdfBtn'),png=await download(p,'exportPngBtn',file+'-'+kind.replace('/','-')+(ctx.series||''),layout);
  assert.deepEqual(ctx.errors,[]);assert.deepEqual(ctx.foreign,[]);assert.deepEqual(ctx.writes,[]);
  return {source,grid:sha(JSON.stringify(shape)),pdf,png};
}
async function run(){
  assert.ok(new URL(url).hostname==='127.0.0.1'&&media);
  const inputs=JSON.parse(await fs.readFile(path.join(media,'cases.json'),'utf8'));
  assert.ok([4,5].includes(inputs.length));
  const b=await pw[engine].launch({executablePath:engine==='chromium'?e.CHROMIUM_EXECUTABLE:undefined});
  try{
    const c=await initialize(b);
    if(e.BEADIFY_ANIMATED_REFERENCE_RUNS){
      for(let i=0;i<Number(e.BEADIFY_ANIMATED_REFERENCE_RUNS);i++){
        c.series='-'+i;
        console.log(JSON.stringify(await chart(c,'poster.png','image/png')));
      }
      return;
    }
    const controls=new Map();let difference=0;
    const requested=inputs.filter(r=>!e.BEADIFY_ANIMATED_CASE||r.file===e.BEADIFY_ANIMATED_CASE);
    assert.ok(requested.length);
    for(const file of new Set(['poster.png','opening.png',...requested.map(c=>c.still)])){
      controls.set(file,await chart(c,file,'image/png'));
    }
    assert.notEqual(controls.get('poster.png').source,controls.get('opening.png').source,'the APNG explicit still must be different from its first motion frame');
    for(const item of requested){
      assert.equal(sha(await fs.readFile(path.join(media,item.file))),item.sha256);
      for(const kind of [item.mime,'application/octet-stream',...(item.file.endsWith('poster.apng')?['image/apng']:[])]){
        const declared=kind!=='application/octet-stream';
        const output=await chart(c,item.file,kind),base=controls.get(item.still);
        const sameSource=output.source===base.source,sameGrid=output.grid===base.grid,
          samePdf=JSON.stringify(output.pdf)===JSON.stringify(base.pdf);
        const {hash:pngBytes,rgba:rendered,...pixels}=output.png,{hash:controlPngBytes,rgba:controlRendered,...controlPixels}=base.png;
        const samePng=JSON.stringify(pixels)===JSON.stringify(controlPixels);
        const equal=sameSource&&sameGrid&&samePdf&&samePng;
        if(!equal)difference++;
        console.log(JSON.stringify({engine,width,offline,file:item.file,mime:kind,declared,equal,sameSource,sameGrid,samePdf,samePng,headingDiffers:rendered!==controlRendered,
          samePngBytes:pngBytes===controlPngBytes,anotherFrame:output.source===controls.get('opening.png').source,output,base}));
      }
    }
    const original=await chart(c,'poster.png','image/png');
    await id(c.p,'fileInput').setInputFiles([]);
    await select(c.p,'broken.png','image/png');
    await c.p.waitForFunction(()=>document.getElementById('toast').textContent.includes('图片加载失败'));
    assert.deepEqual(original.pdf,await download(c.p,'boardsPdfBtn'));
    assert.deepEqual(c.errors,[]);assert.deepEqual(c.foreign,[]);assert.deepEqual(c.writes,[]);
    await c.context.close();
    assert.equal(difference,0,'typed and recovered animated inputs should not choose a different physical picture');
  }finally{await b.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
