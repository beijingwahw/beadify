'use strict';
const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const playwright=require('playwright');
const engine=process.env.BEADIFY_BROWSER||'chromium',url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
function addExif(jpeg,n){
  assert.equal(jpeg.readUInt16BE(0),0xffd8);
  const buf=Buffer.alloc(36),be=n%2===0;
  buf.writeUInt16BE(0xffe1,0);buf.writeUInt16BE(34,2);buf.write('Exif',4);buf.write(be?'MM':'II',10);
  const u16=be?'writeUInt16BE':'writeUInt16LE',u32=be?'writeUInt32BE':'writeUInt32LE';
  buf[u16](42,12);buf[u32](8,14);buf[u16](1,18);buf[u16](274,20);buf[u16](3,22);buf[u32](1,24);buf[u16](n,28);
  return Buffer.concat([jpeg.subarray(0,2),buf,jpeg.subarray(2)]);
}
function expected(src,w,h,n){
  const W=n>=5?h:w,H=n>=5?w:h,rgba=Buffer.alloc(4*w*h);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const [sx,sy]=[[x,y],[w-1-x,y],[w-1-x,h-1-y],[x,h-1-y],[y,x],[y,h-1-x],[w-1-y,h-1-x],[w-1-y,x]][n-1];
    const begin=(sy*w+sx)*4;src.copy(rgba,(y*W+x)*4,begin,begin+4);
  }
  return {w:W,h:H,rgba:rgba.toString('base64')};
}
async function load(page,name,mimeType,buffer){
  await page.locator('#fileInput').setInputFiles({name,mimeType,buffer});
  await page.waitForFunction(n=>document.querySelector('#sourceReadyName').textContent===n,name);
}
async function pixels(page){
  return page.evaluate(()=>{
    const cv=window.BeadifyApp.state.src,w=cv.width,h=cv.height,a=cv.getContext('2d').getImageData(0,0,w,h).data;
    const str=[];for(let i=0;i<a.length;i+=8192)str.push(String.fromCharCode(...a.subarray(i,i+8192)));
    return {w,h,rgba:btoa(str.join(''))};
  });
}
async function chart(page){
  await page.locator('#boardPlanChoices [data-budget="1"]').click();
  await page.locator('#mbGenerate').click();await page.locator('#resultActions').waitFor({timeout:45000});
  const grid=await page.evaluate(()=>{
    const {gridW:w,gridH:h,result}=window.BeadifyApp.state;
    return {w,h,data:Array.from(result)};
  });
  const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#boardsPdfBtn').click()]);
  return {grid,pdf:await readFile(await download.path())};
}
async function run(){
  assert.ok(['chromium','firefox','webkit'].includes(engine));
  const browser=await playwright[engine].launch({executablePath:engine==='chromium'?process.env.CHROMIUM_EXECUTABLE:undefined});
  try{
    const context=await browser.newContext({viewport:{width:320,height:640},acceptDownloads:true});
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);
    const base=Buffer.from(await page.evaluate(async()=>{
      const img=new Image();img.src='assets/sample-earth.jpg';await img.decode();
      const cv=document.createElement('canvas');cv.width=250;cv.height=174;
      cv.getContext('2d').drawImage(img,80,106,250,174,0,0,250,174);
      return cv.toDataURL('image/jpeg',.94).split(',')[1];
    }),'base64');
    await load(page,'camera-baseline','image/jpeg',base);
    const {w,h,rgba}=await pixels(page),source=Buffer.from(rgba,'base64'),distinct=new Set();
    assert.deepEqual([w,h],[250,174]);
    for(let n=1;n<=8;n++){
      const name='camera-tag-'+n;
      await load(page,name,n%2?'image/jpeg':'application/octet-stream',addExif(base,n));
      const ref=expected(source,w,h,n),got=await pixels(page);
      assert.deepEqual([got.w,got.h],[ref.w,ref.h]);
      assert.ok(got.rgba===ref.rgba,'unexpected orientation #'+n);
      distinct.add(got.rgba);
      if(n!==6&&n!==7)continue;
      const real=await chart(page);assert.deepEqual([real.grid.w,real.grid.h],[20,29]);
      await page.reload();
      const normalized=Buffer.from(await page.evaluate(({w,h,rgba})=>{
        const cv=document.createElement('canvas');cv.width=w;cv.height=h;
        cv.getContext('2d').putImageData(new ImageData(Uint8ClampedArray.from(atob(rgba),c=>c.charCodeAt(0)),w,h),0,0);
        return cv.toDataURL('image/png').split(',')[1];
      },ref),'base64');
      await load(page,name,'image/png',normalized);
      const cmp=await chart(page);assert.deepEqual(real.grid,cmp.grid);assert.ok(real.pdf.equals(cmp.pdf));
    }
    assert.equal(distinct.size,8);assert.deepEqual(errors,[]);
    console.log(engine+' '+browser.version()+': 8/8 independent orientation rasters at 43,500 pixels; 2/2 exact 20×29 grids and byte-identical PDFs versus normalized PNG.');
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
