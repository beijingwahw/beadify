'use strict';
/* Optional real-browser smoke. Start npm start on loopback first.
   Install playwright outside the project (no new runtime dependency). */
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {chromium}=require('playwright');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const sample=path.join(__dirname,'..','public','assets','sample-earth.jpg');

async function clickDownload(page,id){
  const [file]=await Promise.all([
    page.waitForEvent('download'),
    page.locator(id).click(),
  ]);
  return {name:file.suggestedFilename(),data:await fs.readFile(await file.path())};
}
async function checkResult(page,w,h){
  try{
    await page.waitForFunction(expected=>document.getElementById('gridPill').textContent===expected,w+' × '+h,{timeout:45000});
    await page.locator('#resultActions').waitFor();
  }
  catch(e){throw new Error(await page.locator('#loaderText').textContent()+'; '+await page.locator('#toast').textContent(),{cause:e})}
  assert.equal(await page.locator('#gridPill').textContent(),w+' × '+h);
  assert.equal(await page.locator('#beadPill').textContent(),(w*h)+' 豆');
  assert.ok(Number.parseInt(await page.locator('#statColors').textContent(),10)>1);
}
async function openCompare(page,w,h){
  await page.locator('#sourceCompareBtn').click();
  await page.locator('#sourceCompareOverlay').waitFor();
  const pattern=page.locator('#sourceComparePattern');
  assert.equal(await pattern.getAttribute('width'),String(w));
  assert.equal(await pattern.getAttribute('height'),String(h));
}
async function checkPdfs(page,w,h,boards){
  const png=await clickDownload(page,'#exportPngBtn');
  assert.match(png.name,/\.png$/);
  assert.equal(png.data.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  assert.ok(png.data.readUInt32BE(16)>w);
  const pdf=await clickDownload(page,'#boardsPdfBtn');
  assert.equal(pdf.name,'beadify-boards-'+w+'x'+h+'.pdf');
  const header=pdf.data.subarray(0,768).toString('latin1');
  assert.match(header,/^%PDF-1\./);
  const pages=header.match(/\/Type \/Pages \/Kids \[[^\]]+\] \/Count (\d+)/);
  assert.equal(Number(pages?.[1]),boards+1,'one color-legend cover + one page per board for this sample');
  if(process.env.BEADIFY_SHOTS_DIR)await fs.writeFile(path.join(process.env.BEADIFY_SHOTS_DIR,pdf.name),pdf.data);
}
async function checkAssembly(page){
  await page.locator('#assemblyBtn').click();
  await page.locator('#assemblyOverlay').waitFor();
  const row=await page.locator('#asmRowLabel').textContent();
  await page.locator('#asmNext').click();
  assert.notEqual(await page.locator('#asmRowLabel').textContent(),row);
  await page.keyboard.press('Escape');
  await page.locator('#assemblyOverlay').waitFor({state:'hidden'});
}

async function checkBuildJourney(browser,errors){
  const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true,acceptDownloads:true});
  try{
    const page=await context.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);
    await page.locator('#esSample').tap();
    await checkResult(page,48,48);
    const open=async()=>{await page.locator('#assemblyBtn').tap();await page.locator('#assemblyOverlay').waitFor()};
    const hint=page.locator('#asmHint');
    const next=page.locator('#asmNext');
    const tile=n=>page.locator(`#asmBoardMap [data-board="${n}"]`);
    await open();
    await page.locator('#asmMapToggle').tap();
    assert.equal(await page.locator('#asmBoardMap button').count(),4);
    assert.equal(await tile(1).getAttribute('aria-current'),'location');
    assert.match(await tile(4).getAttribute('aria-label'),/布局第 2 行第 2 列/);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,'the board map fits the phone width');
    if(process.env.BEADIFY_SHOTS_DIR){
      await page.locator('#toast.show').waitFor({state:'detached'});
      await page.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,'build-map-mobile.png'),animations:'disabled'});
    }
    await tile(4).tap();
    assert.equal(await page.locator('#asmBoardLabel').textContent(),'板 4/4');
    assert.match(await hint.textContent(),/已确认 0 \/ 96/,'visiting the fourth board cannot claim 77 earlier rows');
    await next.tap();
    assert.match(await hint.textContent(),/已确认 1 \/ 96/);
    assert.equal(await page.locator('#asmRowLabel').textContent(),'行 2/19');
    await next.focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('#asmRowLabel').textContent(),'行 3/19');
    assert.match(await hint.textContent(),/已确认 1 \/ 96/,'arrow browses without confirming');
    await page.locator('#asmPrev').tap();
    await page.locator('#asmPrev').tap();
    await page.locator('#asmUnmark').tap();
    assert.match(await hint.textContent(),/已确认 0 \/ 96/,'confirmation can be undone precisely');
    await next.tap();
    await page.keyboard.press('Escape');
    await page.locator('#assemblyOverlay').waitFor({state:'hidden'});
    await open();
    assert.equal(await page.locator('#asmBoardLabel').textContent(),'板 4/4');
    assert.match(await hint.textContent(),/已确认 1 \/ 96/,'cursor and completion restored independently');
    await next.evaluate(button=>{
      for(let i=0;i<95;i++)button.click();
    });
    assert.match(await hint.textContent(),/已确认 96 \/ 96/);
    assert.equal(await page.locator('#asmProgress').getAttribute('aria-valuenow'),'100');
    assert.equal(await next.isDisabled(),true);
    await page.reload();
    await page.locator('#esSample').tap();
    await checkResult(page,48,48);
    await open();
    await page.waitForFunction(()=>document.querySelector('#asmHint').textContent.includes('已确认 96 / 96'));
    assert.match(await hint.textContent(),/已确认 96 \/ 96/,'the last row survives a full reload');
    await page.keyboard.press('Escape');
    await page.locator('#assemblyOverlay').waitFor({state:'hidden'});
    await checkPdfs(page,48,48,4);
    console.log('Chromium mobile: board 4 visits claim 0/96 rows, navigation never confirms, single-row undo, 96/96 survives reload, matching 5-page A4 export.');
  }finally{await context.close()}
}

async function checkPaletteLimit(browser,errors){
  const context=await browser.newContext({viewport:{width:1366,height:900},acceptDownloads:true});
  try{
    const page=await context.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);
    await page.locator('#esSample').click();
    await checkResult(page,48,48);
    assert.ok(Number(await page.locator('#statColors').textContent())>12,'the unrestricted photo uses more than 12 real colors');
    await page.locator('#beginnerToggle').click();
    await page.locator('#maxColorsGrid [data-mc="12"]').click();
    await page.waitForFunction(()=>{
      const n=Number(document.querySelector('#statColors').textContent);
      return n>1&&n<=12&&!document.querySelector('#loader').classList.contains('show');
    },null,{timeout:45000});
    const actual=Number(await page.locator('#statColors').textContent());
    assert.match(await page.locator('#colorPill').textContent(),new RegExp('^'+actual+' 色$'));
    await openCompare(page,48,48);
    const readIslands=async()=>+((await page.locator('#sourceCompareMetrics').textContent()).match(/孤珠 (\d+) 颗/)||[])[1];
    assert.ok((await page.locator('#sourceCompareMetrics').textContent()).includes(actual+' 色'));
    const before=await readIslands();
    assert.ok(before>0);
    await page.locator('#sourceCompareCraft').click();
    await page.locator('#sourceCompareOverlay').waitFor({state:'hidden'});
    await page.waitForFunction(()=>document.querySelector('#toast.show')?.textContent.includes('豆子总数不变'),null,{timeout:45000});
    await checkResult(page,48,48);
    await openCompare(page,48,48);
    const after=await readIslands();
    assert.ok(after<before,'guarded cleanup reduces actual isolated beads on this fixture');
    assert.equal(await page.locator('#sourceCompareCraft').getAttribute('aria-pressed'),'true');
    assert.ok(Number(await page.locator('#statColors').textContent())<=12);
    await page.keyboard.press('Escape');
    await page.locator('#sourceCompareOverlay').waitFor({state:'hidden'});
    await checkPdfs(page,48,48,4);
    await openCompare(page,48,48);
    await page.locator('#sourceCompareCraft').click();
    await page.locator('#sourceCompareOverlay').waitFor({state:'hidden'});
    await page.waitForFunction(()=>document.querySelector('#toast.show')?.textContent.startsWith('图纸已生成'),null,{timeout:45000});
    await openCompare(page,48,48);
    assert.equal(await page.locator('#sourceCompareCraft').getAttribute('aria-pressed'),'false');
    assert.equal(await readIslands(),before,'turning contour mode off restores the seeded diagram');
    console.log('Chromium: real desktop photo meets '+actual+' colors maximum; contour choice cuts isolated beads '+before+' -> '+after+' at the same size, including PNG/PDF. Turns off cleanly.');

  }finally{await context.close()}
}

async function checkCutout(browser,errors){
  const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true,acceptDownloads:true});
  try{
    const page=await context.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#mbGenerate').tap()]);
    await picker.setFiles(sample);
    await page.locator('#sourceReady').waitFor();
    await page.locator('#boardPlanChoices [data-budget="1"]').tap();
    const open=async()=>{
      if(!await page.locator('#sourceExtra').evaluate(e=>e.open))await page.locator('#sourceExtraSummary').tap();
      await page.locator('#esCutout').tap();
      await page.locator('#cutoutOverlay').waitFor();
    };
    const preview=async()=>{
      await open();
      await page.locator('#cutoutAuto').tap();
      assert.match(await page.locator('#cutoutInfo').textContent(),/留空约 30%/);
      assert.equal(await page.locator('#cutoutApply').isEnabled(),true);
    };
    await open();
    const canvas=page.locator('#cutoutCanvas'),box=await canvas.boundingBox();
    await canvas.tap({position:{x:box.width/2,y:box.height/2}});
    assert.equal(await page.locator('#cutoutApply').isDisabled(),true,'interior point is not erased');
    await page.keyboard.press('Escape');
    await page.locator('#cutoutOverlay').waitFor({state:'hidden'});

    await preview();
    if(process.env.BEADIFY_SHOTS_DIR)await page.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,'cutout-preview-mobile.png'),animations:'disabled'});
    await page.locator('#cutoutCancel').tap();
    assert.equal(await page.locator('#esRestoreBackground').isVisible(),false,'closing the preview is non-destructive');

    const commit=async()=>{
      await preview();
      await page.locator('#cutoutApply').tap();
      await page.locator('#esRestoreBackground').waitFor();
    };
    await commit();
    await page.locator('#esRestoreBackground').tap();
    assert.equal(await page.locator('#esRestoreBackground').isVisible(),false,'restore clears only the alpha mask');
    await commit();
    await page.locator('#esCrop').tap();
    await page.locator('#cropRotR').tap();
    await page.locator('#cropSkip').tap();
    assert.equal(await page.locator('#esRestoreBackground').isVisible(),true,'canceling rotate retains the applied mask');
    await page.locator('#esCrop').tap();
    await page.locator('#cropRotR').tap();
    await page.locator('#cropApply').tap();
    await page.locator('#mbGenerate').tap();
    await page.locator('#resultActions').waitFor({timeout:45000});
    assert.equal(await page.locator('#gridPill').textContent(),'29 × 29');
    assert.equal(await page.locator('#boardPill').textContent(),'1 板');
    const total=Number.parseInt(await page.locator('#statBeads').textContent(),10);
    assert.ok(total>550&&total<630,'the example leaves the photographed Earth, with about 250 fewer beads');
    await openCompare(page,29,29);
    const checkAlpha=selector=>page.locator(selector).evaluate(cv=>{
      const ctx=cv.getContext('2d');
      return [ctx.getImageData(0,0,1,1).data[3],ctx.getImageData(Math.floor(cv.width/2),Math.floor(cv.height/2),1,1).data[3]];
    });
    assert.deepEqual(await checkAlpha('#sourceCompareImage'),[0,255],'photo shown as used: border empty, center retained');
    assert.deepEqual(await checkAlpha('#sourceComparePattern'),[0,255],'generation uses the same matte');
    if(process.env.BEADIFY_SHOTS_DIR){
      await page.locator('#toast.show').waitFor({state:'detached'});
      await page.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,'cutout-result-mobile.png'),animations:'disabled'});
    }
    await page.locator('#sourceCompareClose').tap();
    await checkPdfs(page,29,29,1);
    console.log('Chromium mobile: border cutout preview, interior protection, cancellation, restore, rotation, transparent result and A4 PDF. 841 -> '+total+' beads at the same board size.');
  }finally{await context.close()}
}

function syntheticMattePng(){
  const zlib=require('node:zlib'),{chunk}=require('../lib/png.js');
  const {synthetic,shapes}=require('../tools/bench-silhouette.js');
  const pic=synthetic('aperture',shapes.find(r=>r[0]==='thin-aperture')[1],29,29,0);
  const stride=pic.w*4+1,rows=Buffer.alloc(pic.h*stride),rgba=Buffer.from(pic.rgba);
  for(let y=0;y<pic.h;y++)rgba.copy(rows,y*stride+1,y*pic.w*4,(y+1)*pic.w*4);
  const head=Buffer.alloc(13);head.writeUInt32BE(pic.w);head.writeUInt32BE(pic.h,4);
  head[8]=8;head[9]=6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',head),chunk('IDAT',zlib.deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
}
async function checkSilhouette(browser,errors,withPhoto=false){
  const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true,acceptDownloads:true});
  try{
    const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#mbGenerate').tap()]);
    const filename=process.env.BEADIFY_SILHOUETTE_PHOTO;
    await picker.setFiles(withPhoto?filename:{name:'narrow-aperture.png',mimeType:'image/png',buffer:syntheticMattePng()});
    await page.locator('#sourceReady').waitFor();
    if(withPhoto){
      if(!await page.locator('#sourceExtra').evaluate(e=>e.open))await page.locator('#sourceExtraSummary').tap();
      await page.locator('#esCutout').tap();
      await page.locator('#cutoutAuto').tap();
      await page.locator('#cutoutApply').tap();
    }else await page.locator('#boardPlanChoices [data-budget="1"]').tap();
    await page.locator('#mbGenerate').tap();
    await page.locator('#resultActions').waitFor({timeout:45000});
    const size=withPhoto?48:29,stat=page.locator('#statBeads');
    const initial=Number.parseInt(await stat.textContent(),10);
    if(!withPhoto)assert.equal(initial,326);
    await openCompare(page,size,size);
    const check=page.locator('#silhouetteCheck'),status=page.locator('#silhouetteStatus'),apply=page.locator('#silhouetteApply');
    const read=()=>page.locator('#sourceComparePattern').evaluate(c=>[...c.getContext('2d').getImageData(0,0,c.width,c.height).data]);
    const base=await read();
    // Prove the new specialist worker was precached, not just its import.
    await page.waitForFunction(()=>!!navigator.serviceWorker?.controller,null,{timeout:20000});
    if(!process.env.BEADIFY_ANALYSIS_ONLINE)await context.setOffline(true);
    try{await check.tap();await apply.waitFor({timeout:6500})}
    catch(error){throw new Error('Silhouette status: '+await status.textContent(),{cause:error})}
    assert.equal(Number.parseInt(await stat.textContent(),10),initial,'preview never edits the actual chart');
    const proposal=await status.textContent();
    if(!withPhoto)assert.match(proposal,/留空 8 格/);
    await page.locator('#silhouetteMark').tap();
    const intended=await read();
    let delta=0,shared=0;
    for(let i=0;i<base.length;i+=4){
      if(base[i+3]&&intended[i+3]){
        assert.deepEqual(intended.slice(i,i+4),base.slice(i,i+4),'any common peg is byte-exact');
        shared++;
      }
      delta+=Number(Boolean(intended[i+3]))-Number(Boolean(base[i+3]));
    }
    assert.ok(delta!==0&&shared>300,'candidate changes a few actual pegs');
    await page.locator('#silhouetteCancel').tap();
    assert.deepEqual(await read(),base,'cancellation restores the original preview');
    await check.tap();await apply.waitFor({timeout:6000});
    if(process.env.BEADIFY_SHOTS_DIR){
      await page.locator('#toast.show').waitFor({state:'detached'});
      await page.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,withPhoto?'silhouette-iss-mobile.png':'silhouette-aperture-mobile.png'),animations:'disabled'});
    }
    await apply.tap();
    assert.equal(Number.parseInt(await stat.textContent(),10),initial+delta);
    assert.match(await status.textContent(),/已应用/);
    await page.keyboard.press('Escape');
    await page.locator('#sourceCompareOverlay').waitFor({state:'hidden'});
    await checkPdfs(page,size,size,withPhoto?4:1);
    await page.locator('#undoBtn').evaluate(b=>b.click());
    assert.equal(Number.parseInt(await stat.textContent(),10),initial,'one undo restores the unmodified chart');
    console.log('Chromium '+(withPhoto?'NASA ISS photo':'synthetic aperture')+': offline local silhouette, cancel, exact colors, '+initial+' -> '+(initial+delta)+' beads, exports and undo.');
  }finally{await context.close()}
}

async function checkSilhouetteError(browser,errors){
  const context=await browser.newContext({viewport:{width:320,height:568},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  try{
    const page=await context.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/silhouette-worker.js',route=>route.abort());
    await page.goto(url);
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#mbGenerate').tap()]);
    await picker.setFiles({name:'narrow-aperture.png',mimeType:'image/png',buffer:syntheticMattePng()});
    await page.locator('#sourceReady').waitFor();
    await page.locator('#boardPlanChoices [data-budget="1"]').tap();
    await page.locator('#mbGenerate').tap();
    await page.locator('#resultActions').waitFor({timeout:45000});
    await openCompare(page,29,29);
    await page.locator('#silhouetteCheck').tap();
    await page.waitForFunction(()=>document.querySelector('#silhouetteStatus').textContent.includes('暂时无法分析透明细节'));
    assert.equal(await page.locator('#silhouetteApply').isVisible(),false);
    assert.equal(Number.parseInt(await page.locator('#statBeads').textContent(),10),326);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    await page.keyboard.press('Escape');
    await page.locator('#sourceCompareOverlay').waitFor({state:'hidden'});
    console.log('Chromium 320px: unavailable review worker leaves existing chart usable, no mutation or overflow.');
  }finally{await context.close()}
}

async function checkPhotoPrep(browser,errors){
  const file=process.env.BEADIFY_BIG_PHOTO;
  if(!file)throw new Error('Set BEADIFY_BIG_PHOTO to a local photo with longest side above 2048 px.');
  const open=async page=>{
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#mbGenerate').tap()]);
    await picker.setFiles(file);
    await page.locator('#sourceReady').waitFor({timeout:30000});
    await page.locator('#boardPlanChoices [data-budget="1"]').tap();
  };
  const result=async page=>{
    const pills=page.locator('#gridPill');
    await page.locator('#resultActions').waitFor({timeout:90000});
    const dims=(await pills.textContent()).split('×').map(x=>Number.parseInt(x,10));
    assert.equal(Math.max(...dims),29);
    await openCompare(page,...dims);
    return page.locator('#sourceComparePattern').evaluate(cv=>cv.toDataURL('image/png'));
  };
  const newPhone=(serviceWorkers='block')=>browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true,serviceWorkers});
  const normal=await newPhone();
  let generated;
  try{
    const page=await normal.newPage();
    let go;const gate=new Promise(resolve=>{go=resolve});let wait=true,started=0;
    await normal.route('**/js/photo-prep-worker.js',async route=>{
      started++;
      if(wait){
        await gate;
        try{await route.abort()}catch(e){}
      }else await route.continue();
    });
    await open(page);
    await page.locator('#mbGenerate').tap();
    await page.locator('#photoPrepCancel').waitFor({timeout:6000});
    assert.match(await page.locator('#loaderText').textContent(),/正在缩小/);
    if(process.env.BEADIFY_SHOTS_DIR)await page.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,'large-photo-cancel-mobile.png'),animations:'disabled'});
    await page.locator('#photoPrepCancel').tap();
    await page.locator('#loader.show').waitFor({state:'detached'});
    assert.equal(await page.locator('#resultActions').isVisible(),false,'canceled photos never adopt a chart');
    assert.equal(await page.locator('#sourceReady').isVisible(),true,'cancel keeps the selected photo');
    wait=false;go();
    await page.locator('#mbGenerate').tap();
    generated=await result(page);
    assert.equal(started,2,'one canceled worker and one successful worker; no stray duplicate preparation');
  }finally{await normal.close()}
  const fallback=await newPhone();
  try{
    const page=await fallback.newPage();
    let denied=0;
    await fallback.route('**/js/photo-prep-worker.js',route=>{denied++;return route.abort()});
    await open(page);
    await page.locator('#mbGenerate').tap();
    assert.equal(await result(page),generated,'unavailable Worker falls back to the exact same chart');
    assert.equal(denied,1,'a missing Worker retries the legacy path once, without worker restart loops');
  }finally{await fallback.close()}
  const offline=await newPhone('allow');
  try{
    const page=await offline.newPage();
    await open(page);
    await page.waitForFunction(()=>!!navigator.serviceWorker?.controller,null,{timeout:20000});
    await offline.setOffline(true);
    await page.locator('#mbGenerate').tap();
    await page.locator('#photoPrepCancel').waitFor({timeout:6000});
    assert.equal(await result(page),generated,'cached Worker runs offline with the identical photo chart');
  }finally{await offline.close()}
  console.log('Chromium large photo: cancel keeps the source, repeat succeeds, offline and unavailable-Worker fallback produce a byte-identical chart.');
}

function extractPdfText(data){
  return require('./pdf-structure.js').pdfPageStreams(data).join('\n');
}
async function checkPaper(browser,errors){
  const context=await browser.newContext({viewport:{width:320,height:568},deviceScaleFactor:2,isMobile:true,hasTouch:true,acceptDownloads:true});
  try{
    const page=await context.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);
    await page.locator('#esSample').tap();
    await checkResult(page,48,48);
    const fitted=await clickDownload(page,'#boardsPdfBtn');
    assert.equal(fitted.name,'beadify-boards-48x48.pdf','default remains a one-click download');
    const open=async()=>{await page.locator('#paperOptionsBtn').tap();await page.locator('#paperOverlay').waitFor()};
    await open();
    await page.locator('#paperMono').check();
    const mono=await clickDownload(page,'#paperDownload');
    assert.equal(mono.name,'beadify-boards-48x48-mono.pdf');
    await page.locator('#paperOverlay').waitFor({state:'hidden'});
    await open();
    assert.equal(await page.locator('#paperMono').isChecked(),true);
    await page.locator('#paperScale').check();
    await page.locator('#paperFixedHint').waitFor();
    const pitch=page.locator('#paperPitch');
    await pitch.fill('8');
    await page.locator('#paperDownload').tap();
    assert.match(await pitch.evaluate(e=>e.validationMessage),/2 至 6/);
    assert.equal(await page.locator('#paperOverlay').isVisible(),true,'invalid pitch produces no download');
    await pitch.fill('5');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    if(process.env.BEADIFY_SHOTS_DIR){
      await page.locator('#toast.show').waitFor({state:'detached'});
      await page.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,'paper-options-compact.png'),animations:'disabled'});
    }
    const exact=await clickDownload(page,'#paperDownload');
    assert.equal(exact.name,'beadify-boards-48x48-mono-5mm.pdf');
    const text=extractPdfText(exact.data);
    assert.match(text,/Peg pitch: 5\.00 mm; Actual size/);
    assert.match(text,/both bars must measure 50 mm/);
    assert.equal(text.match(/check this bar is 50 mm/g)?.length,4,'one scale ruler per separate board');
    assert.doesNotMatch(extractPdfText(fitted.data),/check this bar is 50 mm/,'no 1:1 claim on auto-fitted paper');

    const digits=t=>[...t.matchAll(/ Tm \((\d+)\) Tj/g)].map(m=>m[1]);
    assert.deepEqual(digits(text),digits(extractPdfText(fitted.data)),'color mapping and bead positions untouched');
    if(process.env.BEADIFY_SHOTS_DIR)for(const f of [fitted,mono,exact])await fs.writeFile(path.join(process.env.BEADIFY_SHOTS_DIR,f.name),f.data);
    console.log('Chromium 320px: default fitted PDF and optional low-ink / 5 mm A4 downloads, invalid pitch rejection and unchanged bead codes.');
  }finally{await context.close()}
}

async function checkNumberedAssembly(browser,errors){
  const context=await browser.newContext({viewport:{width:320,height:568},deviceScaleFactor:2,isMobile:true,hasTouch:true,acceptDownloads:true});
  try{
    const page=await context.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);
    await page.locator('#esSample').tap();
    await checkResult(page,48,48);
    const pdf=await clickDownload(page,'#boardsPdfBtn');
    const text=extractPdfText(pdf.data);
    const legend=new Map([...text.matchAll(/\((\d+)  ([A-Za-z0-9-]+) x \d+\) Tj/g)].map(m=>[m[1],m[2]]));
    assert.ok(legend.size>12,'looks up actual printed numbers');
    await page.locator('#assemblyBtn').tap();
    await page.locator('#assemblyOverlay').waitFor();
    const toggle=page.locator('#asmGuideBtn'),strip=page.locator('#asmGuideStrip');
    assert.equal(await strip.isVisible(),false);
    await toggle.tap();await strip.waitFor();
    assert.equal(await strip.locator('li').count(),29);
    const tiles=await strip.locator('li').evaluateAll(li=>li.map(e=>({column:e.dataset.column,key:e.dataset.key,speech:e.getAttribute('aria-label')})));
    for(const tile of tiles){
      assert.ok(legend.has(tile.key));
      assert.ok(tile.speech.includes(legend.get(tile.key)));
    }
    assert.equal(await strip.evaluate(e=>e.scrollWidth>e.clientWidth),true,'the strip can be read at fixed number size rather than squeezed');
    assert.ok((await page.locator('#asmStage').boundingBox()).height>=112,'the board overview remains legible rather than collapsing');
    const pos=await page.locator('#asmRowLabel').textContent();
    await strip.focus();await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('#asmRowLabel').textContent(),pos,'keyboard right in the strip does not leave the row');
    await page.locator('#asmColors .asm-chip').first().tap();
    assert.ok(await strip.locator('.asm-peg-target').count()>0);
    assert.equal(await page.locator('#asmColors .asm-chip').first().getAttribute('aria-pressed'),'true');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    if(process.env.BEADIFY_SHOTS_DIR){
      await page.locator('#toast.show').waitFor({state:'detached'});
      await strip.evaluate(el=>{el.scrollLeft=0});
      await page.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,'numbered-row-mobile.png'),animations:'disabled'});
    }
    await page.locator('#asmFocusBtn').tap();
    assert.equal(await strip.isVisible(),false);
    await toggle.tap();
    assert.equal(await strip.isVisible(),true);
    await page.locator('#asmNext').tap();
    assert.notEqual(await page.locator('#asmRowLabel').textContent(),pos);
    assert.match(await page.locator('#asmHint').textContent(),/已确认 1 \/ 96/);
    await page.keyboard.press('Escape');await page.locator('#assemblyOverlay').waitFor({state:'hidden'});
    console.log('Chromium 320px: all 29 numbered positions agree with the actual printed legend; row focus, highlight, and navigation preserved.');
  }finally{await context.close()}
}

async function checkBoardSupply(browser,errors){
  const context=await browser.newContext({viewport:{width:320,height:568},deviceScaleFactor:2,isMobile:true,hasTouch:true,acceptDownloads:true,
    permissions:['clipboard-read','clipboard-write']});
  try{
    const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
    const stored='{"mard":{"H7":300}}';
    await context.addInitScript(value=>localStorage.setItem('beadify:stock:v1',value),stored);
    await page.goto(url);
    await page.locator('#esSample').tap();
    await checkResult(page,48,48);
    await page.locator('#assemblyBtn').tap();await page.locator('#assemblyOverlay').waitFor();
    const modal=page.locator('#asmSupplyOverlay'),meta=page.locator('#asmSupplyMeta'),open=async()=>{
      await page.locator('#asmSupplyBtn').tap();await modal.waitFor();
    };
    const close=async()=>{await page.keyboard.press('Escape');await modal.waitFor({state:'hidden'})};
    const count=raw=>raw.toString('utf8').trim().split(String.fromCharCode(10)).slice(1).reduce((n,row)=>n+Number(row.split(',').at(-1)),0);
    await open();
    assert.ok((await meta.textContent()).includes('第 1 / 4 板 · 待用 841 颗'));
    const first=await clickDownload(page,'#asmSupplyDownload');
    assert.equal(first.name,'Beadify-board-1-remaining.csv');
    assert.equal(count(first.data),841);
    await page.locator('#asmSupplyCopy').tap();
    await page.waitForFunction(()=>document.querySelector('#asmSupplyNotice').textContent.includes('已复制'));
    const text=await page.evaluate(()=>navigator.clipboard.readText());
    assert.ok(text.includes('第 1 / 4 板 · 待用 841 颗'));
    const row=await page.locator('#asmRowLabel').textContent();
    await page.locator('#asmSupplyQuery').fill('没有这样的色号');
    assert.match(await page.locator('#asmSupplyList').textContent(),/没有匹配项/);
    await page.evaluate(()=>{navigator.clipboard.writeText=()=>Promise.reject(new Error('clipboard not available'))});
    await page.locator('#asmSupplyCopy').tap();
    await page.locator('#asmSupplyFallback').waitFor();
    const fallback=await page.locator('#asmSupplyFallback').evaluate(el=>({value:el.value,from:el.selectionStart,to:el.selectionEnd}));
    assert.deepEqual(fallback,{value:text,from:0,to:text.length});
    const filtered=await clickDownload(page,'#asmSupplyDownload');
    assert.deepEqual(filtered.data,first.data,'a filtered view must not accidentally export an incomplete checklist');
    await page.locator('#asmSupplyDownload').focus();
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(()=>!!document.activeElement.closest('#asmSupplyOverlay')),true);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Control+z');
    assert.equal(await page.locator('#asmRowLabel').textContent(),row,'shortcuts stay inside the checklist');
    await close();
    assert.equal(await page.locator('#assemblyOverlay').isVisible(),true);
    await page.waitForFunction(()=>document.activeElement.id==='asmSupplyBtn');
    await page.locator('#asmNext').tap();await open();
    assert.match(await meta.textContent(),/待用 812 颗/);
    assert.equal(count((await clickDownload(page,'#asmSupplyDownload')).data),812);
    if(process.env.BEADIFY_SHOTS_DIR){
      await page.locator('#toast.show').waitFor({state:'detached'});
      await page.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,'board-supply-mobile.png'),animations:'disabled'});
    }
    await close();
    await page.locator('#asmMapToggle').tap();
    await page.locator('#asmBoardMap [data-board="4"]').tap();
    await open();
    assert.ok((await meta.textContent()).includes('第 4 / 4 板 · 待用 361 颗'));
    assert.equal(count((await clickDownload(page,'#asmSupplyDownload')).data),361);
    assert.ok((await page.locator('#asmHint').textContent()).includes('已确认 1 / 96'));
    assert.equal(await page.evaluate(()=>localStorage.getItem('beadify:stock:v1')),stored);
    console.log('Chromium 320px: board 1 841 -> 812 after one confirmed row, board 4 remains 361; copy, manual selection fallback, CSV, keyboard isolation and unchanged stock verified.');
  }finally{await context.close()}
}

async function checkPortableChart(browser,errors){
  const desktop=await browser.newContext({viewport:{width:1366,height:900},acceptDownloads:true});
  const mobile=await browser.newContext({viewport:{width:320,height:568},deviceScaleFactor:2,isMobile:true,hasTouch:true,acceptDownloads:true});
  try{
    const orig=await desktop.newPage();orig.on('pageerror',e=>errors.push(e.message));
    await orig.goto(url);
    const photo=await fs.readFile(sample);
    await orig.locator('#fileInput').setInputFiles({name:'my-private-photo.jpg',mimeType:'image/jpeg',buffer:photo});
    await orig.locator('#esGenerate').click();
    await checkResult(orig,48,48);
    const png=await clickDownload(orig,'#exportPngBtn'),pdf=await clickDownload(orig,'#boardsPdfBtn');
    await orig.locator('#assemblyBtn').click();
    await orig.locator('#asmNext').click();await orig.locator('#asmNext').click();
    await orig.keyboard.press('Escape');
    await orig.locator('#portableOpen').click();
    const archive=await clickDownload(orig,'#portableDownload');
    assert.equal(archive.name,'Beadify-48x48.beadify');
    assert.equal(archive.data.includes('my-private-photo'),false);
    assert.equal(archive.data.includes('data:image'),false);
    const obj=JSON.parse(archive.data);
    assert.equal(obj.progress.done[0],3,'only the first two physical rows were confirmed');
    assert.ok(archive.data.length<5000);

    // Opening is deliberately separate from choosing a file. Escape leaves
    // the original project in place, and the preview never has access to it.
    const payload={name:archive.name,mimeType:'application/octet-stream',buffer:archive.data};
    await orig.locator('#portableInput').setInputFiles(payload);
    await orig.locator('#portablePreview').waitFor();
    assert.match(await orig.locator('#portableWarning').textContent(),/替换当前工作台/);
    await orig.keyboard.press('Escape');
    await orig.locator('#portableOverlay').waitFor({state:'hidden'});
    assert.equal(await orig.locator('#sourceCompareBtn').isVisible(),true);
    await desktop.close();

    const phone=await mobile.newPage();phone.on('pageerror',e=>errors.push(e.message));
    await phone.goto(url);
    await phone.evaluate(()=>navigator.serviceWorker.ready);
    await phone.waitForFunction(()=>!!navigator.serviceWorker.controller);
    await mobile.setOffline(true);
    await phone.reload();
    const requests=[];
    phone.on('request',req=>{if(new URL(req.url()).pathname.startsWith('/api/'))requests.push(req.url())});
    assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    await phone.locator('#portableOpen').tap();
    assert.equal(await phone.locator('#portableDownload').isDisabled(),true);
    await phone.locator('#portableInput').setInputFiles({...payload,buffer:Buffer.from('{"format":"beadify-chart","v":999}')});
    await phone.waitForFunction(()=>document.querySelector('#portableStatus').textContent.includes('不能打开'));
    assert.equal(await phone.locator('#portablePreview').isVisible(),false);

    await phone.locator('#portableInput').setInputFiles(payload);
    await phone.locator('#portablePreview').waitFor();
    const meta=await phone.locator('#portableMeta').textContent();
    assert.match(meta,/48 × 48 格.*已确认 2 行/);
    assert.ok(meta.includes(obj.colors.length+' 色'));
    assert.equal(await phone.locator('#resultActions').isVisible(),false);
    if(process.env.BEADIFY_SHOTS_DIR){
      await phone.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,'portable-preview-mobile.png'),animations:'disabled'});
      await fs.writeFile(path.join(process.env.BEADIFY_SHOTS_DIR,archive.name),archive.data);
    }
    await phone.locator('#portableApply').tap();
    await checkResult(phone,48,48);
    assert.equal(await phone.locator('#sourceCompareBtn').isVisible(),false);
    const importedPng=await clickDownload(phone,'#exportPngBtn'),importedPdf=await clickDownload(phone,'#boardsPdfBtn');
    if(process.env.BEADIFY_SHOTS_DIR){
      for(const [key,value] of Object.entries({beforePNG:png,beforePDF:pdf,afterPNG:importedPng,afterPDF:importedPdf})){
        await fs.writeFile(path.join(process.env.BEADIFY_SHOTS_DIR,key+'.'+key.slice(-3).toLowerCase()),value.data);
      }
    }
    // The raster legend uses device font fallbacks; only chart pixels may
    // compare byte-for-byte. PDF streams use bundled PDF base fonts, with
    // the input filename deliberately removed from the imported title.
    const pHYs=b=>{
      for(let i=8;i+12<=b.length;i+=12+b.readUInt32BE(i))
        if(b.toString('ascii',i+4,i+8)==='pHYs')return b.readUInt32BE(i+8);
      throw new Error('missing physical resolution');
    };
    const ppm=pHYs(png.data);assert.equal(pHYs(importedPng.data),ppm);
    const span=Math.round(ppm*.005*48);
    const exactPixels=await phone.evaluate(async({a,b,span})=>{
      async function pixels(data){
        const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));
        const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/png'}));
        const canvas=document.createElement('canvas');canvas.width=span;canvas.height=span;
        const c=canvas.getContext('2d');c.drawImage(bitmap,0,0);bitmap.close();
        return c.getImageData(0,0,span,span).data;
      }
      const [x,y]=await Promise.all([pixels(a),pixels(b)]);
      return x.every((v,i)=>y[i]===v);
    },{a:png.data.toString('base64'),b:importedPng.data.toString('base64'),span});
    assert.equal(exactPixels,true,'the actual PNG bead and grid pixels are unchanged');
    const commands=bytes=>extractPdfText(bytes).split(String.fromCharCode(10)).slice(1).join(String.fromCharCode(10));
    assert.ok(commands(importedPdf.data)===commands(pdf.data),'printed numbering, legends and every board drawing are identical');
    assert.match(extractPdfText(importedPdf.data),/Beadify - Pattern/);
    assert.equal(extractPdfText(importedPdf.data).includes('my-private-photo'),false);
    await phone.locator('#assemblyBtn').tap();
    assert.match(await phone.locator('#asmHint').textContent(),/已确认 2 \/ 96/);
    await phone.locator('#asmNext').tap();
    assert.match(await phone.locator('#asmHint').textContent(),/已确认 3 \/ 96/);
    await phone.keyboard.press('Escape');
    await phone.locator('#portableOpen').tap();
    await phone.locator('#portableInput').setInputFiles(payload);
    await phone.locator('#portableApply').tap();
    await phone.locator('#assemblyBtn').tap();
    assert.match(await phone.locator('#asmHint').textContent(),/已确认 3 \/ 96/,'reimport must not wipe the destination device’s work');
    assert.deepEqual(requests,[]);
    console.log('Chromium 1366 to offline 320: '+archive.data.length+' B portable file; PNG bead pixels and PDF board commands exact; 2 confirmed restored, 3 preserved locally; no API requests or source photo.');
  }finally{await desktop.close();await mobile.close()}
}

async function checkResponsiveWorkbench(browser,errors){
  for(const [name,viewport,touch] of [['compact',{width:320,height:568},true],['desktop',{width:1366,height:900},false]]){
    const context=await browser.newContext({viewport,deviceScaleFactor:touch?2:1,isMobile:touch,hasTouch:touch,reducedMotion:'reduce'});
    try{
      const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
      await page.goto(url);await page.evaluate(()=>document.fonts.ready);
      const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#esUpload').click()]);
      await picker.setFiles({name:'Apollo17—camera-roll-april-long-filename.jpg',mimeType:'image/jpeg',buffer:await fs.readFile(sample)});
      await page.locator('#sourceReadyTitle').waitFor();
      await page.waitForFunction(()=>document.activeElement.id==='sourceReadyTitle');
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(()=>document.activeElement.dataset.budget),'1','keyboard reaches board choices after the source summary');
      const ready=await page.evaluate(touch=>{
        const fold=touch?document.querySelector('.mobile-bar').getBoundingClientRect().top:window.innerHeight;
        const items=Object.fromEntries(['#esCrop','#esReplace','#sourceExtraSummary','#boardPlanChoices'].map(s=>{
          const e=document.querySelector(s),b=e.getBoundingClientRect();
          return [s,{top:b.top,bottom:b.bottom,h:b.height,
            pointer:e.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))}];
        }));
        return {fold,items,horz:document.documentElement.scrollWidth<=window.innerWidth};
      },touch);
      assert.equal(ready.horz,true);
      for(const [name,box] of Object.entries(ready.items)){
        assert.ok(box.h>=44&&box.bottom<=ready.fold+1&&box.pointer,name+' is a full-sized and reachable target before scrolling');
      }
      assert.equal(await page.locator('#esGenerate').isVisible(),!touch,'only the thumb primary is shown on phones');
      assert.equal(await page.locator('#esCutout').isVisible(),false,'optional tools do not compete with Generate');
      assert.equal(await page.locator('#esCraft').isVisible(),false);
      assert.equal(await page.locator(touch?'#mbPalette':'#palettePanel').isVisible(),false,'no empty palette');
      const extras=page.locator('#sourceExtraSummary');
      await extras.focus();
      await page.keyboard.press('Enter');
      assert.equal(await page.locator('#esCutout').isVisible(),true);
      await page.keyboard.press('Tab');
      assert.equal(await page.locator('#esCutout').evaluate(e=>document.activeElement===e),true);
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Space');
      assert.equal(await page.locator('#esCutout').isVisible(),false);
      await page.locator('#sourceReadyTitle').focus();
      await page.keyboard.press('Tab');

      if(process.env.BEADIFY_SHOTS_DIR)await page.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,'ready-'+name+'.png'),animations:'disabled'});
      await page.keyboard.press('Enter');
      assert.equal(await page.locator('#boardPlanChoices [data-budget="1"]').getAttribute('aria-pressed'),'true');
      await page.locator(touch?'#mbGenerate':'#esGenerate').click();
      await checkResult(page,29,29);
      assert.equal(await page.locator(touch?'#mbPalette':'#palettePanel').isVisible(),true,'color tools become available with a chart');
      assert.equal(await page.locator('#resultActions > button').first().getAttribute('id'),'assemblyBtn');
      const result=await page.evaluate(touch=>{
        const r=window.BeadifyApp.renderer,box=document.querySelector('#canvasWrap').getBoundingClientRect();
        const bottom=touch?document.querySelector('.mobile-bar').getBoundingClientRect().top:box.bottom;
        const x=box.x+(r.showRuler?22:0)-r.panX,y=box.y+(r.showRuler?22:0)-r.panY;
        const grid={left:x,top:y,right:x+r.gridW*r.cellPx(),bottom:y+r.gridH*r.cellPx()};
        return {grid,fold:bottom,clip:[box.left,box.top,box.right,box.bottom],height:r._vh,measured:box.height};
      },touch);
      assert.ok(result.grid.left>=result.clip[0]-1&&result.grid.top>=result.clip[1]-1);
      assert.ok(result.grid.right<=result.clip[2]+1&&result.grid.bottom<=result.fold+1,'the entire first fit must be visible above the thumb bar');
      assert.equal(result.height,Math.floor(result.measured));
      if(touch)assert.equal(await page.locator('#mbGenerate span').textContent(),'重新生成');
      await page.locator('#toast.show').waitFor({state:'detached'});
      if(process.env.BEADIFY_SHOTS_DIR)await page.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,'fit-'+name+'.png'),animations:'disabled'});
      await page.locator('#sourceCompareBtn').focus();await page.keyboard.press('Enter');
      await page.locator('#sourceCompareOverlay').waitFor();
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(()=>!!document.activeElement.closest('#sourceCompareOverlay')),true);
      await page.keyboard.press('Escape');await page.waitForFunction(()=>document.activeElement.id==='sourceCompareBtn');
      console.log(name+': complete preparation actions and first whole board before the fold; canvas '+result.height+'px, sheet bounds '+Math.round(result.grid.top)+'–'+Math.round(result.grid.bottom)+'px, fold '+Math.round(result.fold)+'px. Keyboard path and focus return verified.');
    }finally{await context.close()}
  }
}

async function checkHonestProgress(browser,errors){
  const context=await browser.newContext({viewport:{width:320,height:568},deviceScaleFactor:2,isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  try{
    const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);
    await page.waitForFunction(()=>window.BeadifyApp?._workerReady===true);
    await page.evaluate(()=>{
      const overlay=document.querySelector('#loader'),stage=document.querySelector('#loaderText'),pct=document.querySelector('#loaderPercent');
      window.generationAudit=[];
      const read=()=>{
        if(!overlay.classList.contains('show'))return;
        const event={stage:stage.textContent,percentage:pct.hidden?null:pct.textContent};
        const last=window.generationAudit.at(-1);
        if(!last||event.stage!==last.stage||event.percentage!==last.percentage)window.generationAudit.push(event);
      };
      new MutationObserver(read).observe(overlay,{attributes:true,subtree:true,childList:true,characterData:true});
    });
    await page.locator('#esSample').tap();
    await page.waitForFunction(()=>document.querySelector('#loaderText').textContent==='正在优化远观效果');
    if(process.env.BEADIFY_SHOTS_DIR)await page.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,'refinement-indeterminate-mobile.png'),animations:'disabled'});
    await checkResult(page,48,48);
    const events=await page.evaluate(()=>window.generationAudit);
    assert.ok(events.some(e=>e.stage==='正在匹配豆色'&&e.percentage));
    assert.ok(events.some(e=>e.stage==='正在比较可用配色'&&e.percentage===null));
    assert.ok(events.some(e=>e.stage==='正在优化远观效果'&&e.percentage===null));
    assert.equal(events.every(e=>e.percentage===null||parseInt(e.percentage,10)<100),true);
    const refining=events.findIndex(e=>e.stage==='正在比较可用配色');
    assert.ok(events.slice(refining).every(e=>e.percentage===null),'the active sub-solves do not reset the visual progress');
    assert.equal(await page.locator('#loader').isVisible(),false);
    console.log('Chromium 320px: actual matching progress and distinct refinement phases; no false 100%, status never regresses.');
  }finally{await context.close()}
}


async function checkCameraRecovery(browser,errors){
  const ctx=await browser.newContext({viewport:{width:320,height:568},deviceScaleFactor:2,isMobile:true,hasTouch:true,acceptDownloads:true});
  try{
    const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
    await ctx.setOffline(true);await page.reload();
    const apis=[];page.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/'))apis.push(r.url())});
    const pick=page.locator('#fileInput'),toast=page.locator('#toast');
    await pick.setInputFiles({name:'untyped-camera',mimeType:'application/octet-stream',buffer:await fs.readFile(sample)});
    await page.waitForFunction(()=>document.querySelector('#sourceReadyName').textContent==='untyped-camera');
    assert.equal(await page.locator('#sourceReadyDims').textContent(),'384×384 px');
    await page.locator('#boardPlanChoices [data-budget="1"]').tap();
    await page.locator('#mbGenerate').tap();
    await checkResult(page,29,29);
    const pdf=await clickDownload(page,'#boardsPdfBtn');
    await pick.setInputFiles({name:'not-photo.jpg',mimeType:'application/octet-stream',buffer:Buffer.from('ordinary text')});
    await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('没有识别出图片'));
    assert.ok((await clickDownload(page,'#boardsPdfBtn')).data.equals(pdf.data));
    const HEIF=process.env.BEADIFY_HEIF_FIXTURE;
    if(HEIF){
      await pick.setInputFiles({name:'unsupported-camera',mimeType:'application/octet-stream',buffer:await fs.readFile(HEIF)});
      await page.waitForFunction(()=>document.querySelector('#sourceReadyName').textContent==='unsupported-camera'||document.querySelector('#toast').textContent.includes('另存为 JPEG 或 PNG'));
      if(await page.locator('#sourceReadyName').textContent()!=='unsupported-camera'){
        assert.match(await toast.textContent(),/另存为 JPEG 或 PNG/);
        assert.ok((await clickDownload(page,'#boardsPdfBtn')).data.equals(pdf.data));
      }
    }
    const AVIF=process.env.BEADIFY_AVIF_FIXTURE;
    if(AVIF){
      await pick.setInputFiles({name:'camera-avif',mimeType:'application/octet-stream',buffer:await fs.readFile(AVIF)});
      await page.waitForFunction(()=>document.querySelector('#sourceReadyName').textContent==='camera-avif');
      assert.equal(await page.locator('#sourceReadyDims').textContent(),'384×384 px');
    }
    assert.deepEqual(apis,[]);
    console.log('Chromium offline at 320px: extensionless generic JPEG'+(AVIF?' and AVIF':'')+' imports; a corrupt replacement preserves byte-identical PDF'+(HEIF?'; native HEIF or export-as-JPEG/PNG fallback verified':'')+'.');
  }finally{await ctx.close()}
}

async function run(){
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
  const errors=[];
  try{
    if(process.argv.includes('--camera-recovery-only')){await checkCameraRecovery(browser,errors);assert.deepEqual(errors,[]);return}
    if(process.argv.includes('--photo-prep-only')){await checkPhotoPrep(browser,errors);assert.deepEqual(errors,[]);return}
    if(process.argv.includes('--progress-only')){await checkHonestProgress(browser,errors);assert.deepEqual(errors,[]);return}
    if(process.argv.includes('--responsive-only')){await checkResponsiveWorkbench(browser,errors);assert.deepEqual(errors,[]);return}
    if(process.argv.includes('--portable-only')){await checkPortableChart(browser,errors);assert.deepEqual(errors,[]);return}
    if(process.argv.includes('--supply-only')){await checkBoardSupply(browser,errors);assert.deepEqual(errors,[]);return}
    if(process.argv.includes('--numbered-only')){await checkNumberedAssembly(browser,errors);assert.deepEqual(errors,[]);return}
    if(process.argv.includes('--paper-only')){await checkPaper(browser,errors);assert.deepEqual(errors,[]);return}
    if(process.argv.includes('--silhouette-only')){
      await checkSilhouette(browser,errors);
      if(process.env.BEADIFY_SILHOUETTE_PHOTO)await checkSilhouette(browser,errors,true);
      await checkSilhouetteError(browser,errors);
      assert.deepEqual(errors,[]);return;
    }
    if(process.argv.includes('--cutout-only')){await checkCutout(browser,errors);assert.deepEqual(errors,[]);return}
    if(process.argv.includes('--journey-only')){await checkBuildJourney(browser,errors);assert.deepEqual(errors,[]);return}
    if(process.argv.includes('--budget-only')){await checkPaletteLimit(browser,errors);assert.deepEqual(errors,[]);return}
    const desktop=await browser.newContext({viewport:{width:1366,height:900},acceptDownloads:true});
    const page=await desktop.newPage();
    page.setDefaultTimeout(25000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);
    const updateDemo=process.argv.includes('--update-demo');
    if(!updateDemo){
      await page.waitForFunction(()=>Array.from(document.querySelectorAll('.demo-pair img')).every(img=>img.complete&&img.naturalWidth>0));
      assert.equal(await page.locator('#beginnerToggle').getAttribute('aria-expanded'),'false');
      await page.locator('#beginnerToggle').click();
      assert.equal(await page.locator('#brandGrid').isVisible(),true);
      await page.locator('#beginnerToggle').click();
      if(process.env.BEADIFY_SHOTS_DIR)await page.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,'start-desktop.png')});
    }

    await page.locator('#esSample').click();
    await checkResult(page,48,48);
    await openCompare(page,48,48);
    assert.equal(await page.locator('#sourceCompareImage').getAttribute('width'),'384');
    assert.match(await page.locator('#sourceCompareMetrics').textContent(),/区域平均色差 ΔE [0-9]+\.[0-9]/);
    if(updateDemo){
      // Render the actual generated palette indices from the compare canvas.
      const encoded=await page.locator('#sourceComparePattern').evaluate(src=>{
        const cols=src.width,rows=src.height,step=6;
        const rgb=src.getContext('2d').getImageData(0,0,cols,rows).data;
        const canvas=document.createElement('canvas');
        canvas.width=cols*step;canvas.height=rows*step;
        const ctx=canvas.getContext('2d');
        ctx.fillStyle='#1a1714';ctx.fillRect(0,0,canvas.width,canvas.height);
        for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
          const i=(y*cols+x)*4;
          if(!rgb[i+3])continue;
          const cx=x*step+step/2,cy=y*step+step/2;
          ctx.beginPath();ctx.arc(cx,cy,step*.49,0,Math.PI*2);
          ctx.fillStyle='rgb('+rgb[i]+','+rgb[i+1]+','+rgb[i+2]+')';ctx.fill();
          ctx.beginPath();ctx.arc(cx,cy,step*.14,0,Math.PI*2);
          ctx.fillStyle='#1a1714';ctx.fill();
        }
        return canvas.toDataURL('image/webp',.88).split(',')[1];
      });
      await fs.writeFile(path.join(path.dirname(sample),'sample-earth-pattern.webp'),Buffer.from(encoded,'base64'));
      return;
    }
    if(process.env.BEADIFY_SHOTS_DIR)await page.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,'compare-desktop.png')});
    await page.keyboard.press('Escape');
    await page.locator('#sourceCompareOverlay').waitFor({state:'hidden'});
    await checkPdfs(page,48,48,4);
    await checkAssembly(page);

    await page.locator('#saveLocalBtn').click();
    await page.getByText('已保存到本地画廊',{exact:true}).waitFor();
    await page.reload();
    await page.locator('#esRestore').click();
    await checkResult(page,48,48);
    assert.equal(await page.locator('#sourceCompareBtn').isVisible(),false,'restored patterns have no original photo');

    await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));
    console.log('Desktop: downloaded PNG/PDF; assembly and local restore passed');
    await desktop.setOffline(true);
    await page.reload();
    await page.locator('#esSample').click();
    await checkResult(page,48,48);
    await desktop.close();

    const mobile=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true,acceptDownloads:true});
    const phone=await mobile.newPage();
    phone.setDefaultTimeout(25000);
    phone.on('pageerror',e=>errors.push(e.message));
    await phone.goto(url);
    if(process.env.BEADIFY_SHOTS_DIR)await phone.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,'start-mobile.png')});
    await phone.locator('#fileInput').setInputFiles({name:'broken.jpg',mimeType:'image/jpeg',buffer:Buffer.from('not a JPEG')});
    await phone.getByText('图片加载失败，请尝试其他照片',{exact:true}).waitFor();
    const [picker]=await Promise.all([phone.waitForEvent('filechooser'),phone.locator('#mbGenerate').tap()]);
    await picker.setFiles(sample);
    await phone.locator('#sourceReady').waitFor();
    assert.equal(await phone.locator('#toast.show').count(),0,'successful retry dismisses the previous failure');
    assert.match(await phone.locator('#boardPlanSummary').textContent(),/48 × 48 格 · 4 板/);
    await phone.locator('#esCrop').tap();
    await phone.locator('#cropOverlay').waitFor();
    await phone.locator('#cropRotR').tap();
    await phone.locator('#cropApply').tap();
    await phone.locator('#sourceReady').waitFor();
    await phone.locator('#boardPlanChoices [data-budget="1"]').tap();
    assert.match(await phone.locator('#boardPlanSummary').textContent(),/29 × 29 格 · 1 板.*841/);
    assert.equal(await phone.locator('#boardPlanChoices [data-budget="1"]').getAttribute('aria-pressed'),'true');
    if(process.env.BEADIFY_SHOTS_DIR)await phone.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,'plan-mobile.png')});
    await phone.locator('#sourceExtraSummary').tap();
    await phone.locator('#esCraft').tap();
    assert.equal(await phone.locator('#sourceExtraActive').isVisible(),true);
    assert.equal(await phone.locator('#esCraft').getAttribute('aria-pressed'),'true');
    assert.equal(await phone.locator('#resultActions').isVisible(),false,'the preflight option does not auto-generate');
    await phone.locator('#mbGenerate').tap();
    await checkResult(phone,29,29);
    assert.equal(await phone.locator('#boardPill').textContent(),'1 板');
    await openCompare(phone,29,29);
    assert.equal(await phone.locator('#sourceCompareCraft').getAttribute('aria-pressed'),'true');
    await phone.locator('#sourceCompareClose').tap();
    await checkPdfs(phone,29,29,1);
    await checkAssembly(phone);
    await phone.locator('#mbControls').tap();
    await phone.locator('#imgRemove').tap();
    await phone.locator('#startCard').waitFor();
    await phone.locator('#drawerScrim').tap({position:{x:370,y:120}});
    await phone.setViewportSize({width:320,height:568});
    await phone.locator('#esSample').scrollIntoViewIfNeeded();
    const box=await phone.locator('#esSample').boundingBox();
    assert.ok(box.x>=0&&box.x+box.width<=320&&box.y+box.height<=568,'sample action fits a small phone');
    if(process.env.BEADIFY_SHOTS_DIR)await phone.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,'start-compact.png')});
    await phone.setViewportSize({width:390,height:844});
    // Real photograph, cropped to a wide strip. Upload it through the same
    // picker used by a phone owner, then rotate it using the on-page editor.
    const wideJpeg=await phone.locator('.demo-pair img').first().evaluate(photo=>{
      const cv=document.createElement('canvas');
      cv.width=384;cv.height=96;
      cv.getContext('2d').drawImage(photo,0,110,384,96,0,0,384,96);
      return cv.toDataURL('image/jpeg',.92).split(',')[1];
    });
    const chooseWide=async selector=>{
      const [choose]=await Promise.all([phone.waitForEvent('filechooser'),phone.locator(selector).tap()]);
      await choose.setFiles({name:'earth-wide.jpg',mimeType:'image/jpeg',buffer:Buffer.from(wideJpeg,'base64')});
      await phone.locator('#sourceReady').waitFor();
    };
    await chooseWide('#esUpload');
    await phone.locator('#boardPlanChoices [data-budget="4"]').tap();
    assert.match(await phone.locator('#boardPlanSummary').textContent(),/116 × 29 格 · 4 板（4×1）/);
    await phone.locator('#mbGenerate').tap();
    await checkResult(phone,116,29);
    await phone.locator('#mbControls').tap();
    await phone.locator('#beadPresets [data-val="29"]').tap();
    await checkResult(phone,29,7);
    assert.equal(await phone.locator('#boardPill').textContent(),'1 板');

    await phone.locator('#mbControls').tap();
    await chooseWide('#dropzone');
    assert.equal(await phone.locator('#resultActions').isVisible(),false,'a replacement invalidates the previous diagram');
    await phone.locator('#esCrop').tap();
    await phone.locator('#cropRotR').tap();
    await phone.locator('#cropSkip').tap();
    assert.match(await phone.locator('#sourceReadyMeta').textContent(),/384×96 px/,'cancel retains the uncropped orientation');
    await phone.locator('#esCrop').tap();
    await phone.locator('#cropRotR').tap();
    await phone.locator('#cropApply').tap();
    assert.match(await phone.locator('#sourceReadyMeta').textContent(),/96×384 px/);
    assert.equal(await phone.locator('#boardPlanChoices [data-budget="1"]').isDisabled(),true);
    await phone.locator('#boardPlanChoices [data-budget="4"]').tap();
    assert.match(await phone.locator('#boardPlanSummary').textContent(),/29 × 116 格 · 4 板（1×4）/);
    await phone.locator('#mbGenerate').tap();
    await checkResult(phone,29,116);
    await openCompare(phone,29,116);
    assert.equal(await phone.locator('#sourceCompareImage').getAttribute('height'),'384');
    if(process.env.BEADIFY_SHOTS_DIR)await phone.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,'compare-mobile.png')});
    await mobile.close();
    await checkPaletteLimit(browser,errors);
    await checkCutout(browser,errors);
    await checkBuildJourney(browser,errors);
    await checkPaper(browser,errors);
    await checkNumberedAssembly(browser,errors);
    await checkBoardSupply(browser,errors);
    await checkPortableChart(browser,errors);
    await checkResponsiveWorkbench(browser,errors);
    await checkHonestProgress(browser,errors);
    await checkCameraRecovery(browser,errors);
    await checkSilhouette(browser,errors);
    if(process.env.BEADIFY_SILHOUETTE_PHOTO)await checkSilhouette(browser,errors,true);
    assert.deepEqual(errors,[]);
    console.log('Chromium: 1366x900 desktop, 390x844 + 320x568 mobile; corrupt upload recovery, square/landscape/portrait fit, regeneration, replacement/crop cancel, comparison, PNG and indexed PDF, assembly, local restore and offline demo.');
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
