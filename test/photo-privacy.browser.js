'use strict';
const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const path=require('node:path');
const pw=require('playwright');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/',origin=new URL(url).origin;
const engine=process.env.BEADIFY_PRIVACY_BROWSER||'chromium',baseline=process.env.BEADIFY_PRIVACY_BASELINE==='1';
const token='do-not-publish-source-fixture-8519.png';
const btn=(p,id)=>p.locator('#'+id);
(async()=>{
  const b=await pw[engine].launch(engine==='chromium'?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{});
  try{
    for(const width of process.env.BEADIFY_PRIVACY_WIDTH?[+process.env.BEADIFY_PRIVACY_WIDTH]:[320,1366]){
      const narrow=width===320,c=await b.newContext({viewport:{width,height:narrow?568:900},isMobile:narrow&&engine!=='firefox',
        hasTouch:narrow,acceptDownloads:true,serviceWorkers:'block',reducedMotion:'reduce'});
      const writes=[],foreign=[],query=[];let shareIntended=false;
      await c.route('**/*',async route=>{
        const r=route.request(),u=new URL(r.url());
        if(u.origin!==origin){foreign.push(u.origin);await route.abort();return}
        if(u.href.includes(token))query.push(u.href);
        if(r.method()==='POST'&&u.pathname==='/api/patterns'&&shareIntended){
          writes.push(r.postDataJSON());
          await route.fulfill({status:201,contentType:'application/json',body:JSON.stringify({id:'mock-pattern01',delToken:'test-only-dummy'})});return;
        }
        if(r.method()!=='GET'&&r.method()!=='HEAD'){writes.push({method:r.method(),url:u.pathname});await route.abort();return}
        await route.continue();
      });
      try{
        const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));await p.goto(url,{waitUntil:'domcontentloaded'});
        const full=Buffer.from(await p.evaluate(()=>{
          const c=document.createElement('canvas');c.width=619;c.height=412;
          const x=c.getContext('2d');x.fillStyle='#ce2528';x.fillRect(0,0,270,412);
          x.fillStyle='#659bed';x.fillRect(270,0,349,412);x.fillStyle='#f8dbec';x.fillRect(138,48,119,72);
          return c.toDataURL().split(',')[1];
        }),'base64');
        await btn(p,'fileInput').setInputFiles({name:token,mimeType:'image/png',buffer:full});
        await btn(p,'sourceReady').waitFor();
        await p.locator('#boardPlanChoices [data-budget="1"]').click();
        await btn(p,narrow?'mbGenerate':'esGenerate').click();
        await btn(p,'resultActions').waitFor();
        const [pdf]=await Promise.all([p.waitForEvent('download'),btn(p,'boardsPdfBtn').click()]);
        assert.match((await readFile(await pdf.path())).subarray(0,8).toString(),/^%PDF-/);
        if(await btn(p,'beginnerToggle').getAttribute('aria-expanded')==='false')await btn(p,'beginnerToggle').click();
        if(narrow)await btn(p,'mbControls').click();
        await btn(p,'saveLocalBtn').click();
        await p.waitForFunction(()=>document.querySelector('#toast').textContent.includes('本地画廊'));
        assert.deepEqual(writes,[],'local upload, conversion, download and saving do not write to the server');
        assert.deepEqual(foreign,[]);assert.deepEqual(query,[]);
        await btn(p,'saveCloudBtn').click();await btn(p,'saveModal').waitFor();
        assert.deepEqual(writes,[],'opening the cloud dialog alone does not send the chart');
        if(baseline){
          assert.equal(await btn(p,'saveName').inputValue(),token);
          assert.match(await btn(p,'saveModal').getAttribute('aria-label'),/保存到云端/);
          await btn(p,'saveCancel').click();
          console.log(engine+' '+width+' baseline shows private filename as default under an ambiguous cloud-save label; ordinary local work remained local.');
          continue;
        }
        assert.equal(await btn(p,'saveName').inputValue(),'');
        assert.match(await btn(p,'cloudPublishHint').textContent(),/公开.*不上传原图/);
        if(process.env.BEADIFY_SHOTS_DIR)await p.screenshot({path:path.join(process.env.BEADIFY_SHOTS_DIR,engine+'-'+width+'-publish.png')});
        await btn(p,'saveCancel').click();assert.deepEqual(writes,[]);
        await btn(p,'saveCloudBtn').click();await btn(p,'saveName').fill('公开示例图纸');
        shareIntended=true;
        await btn(p,'saveConfirm').click();await btn(p,'saveResult').waitFor();
        assert.equal(writes.length,1);
        const payload=writes[0],info=await p.evaluate(()=>({w:window.BeadifyApp.state.gridW,h:window.BeadifyApp.state.gridH}));
        assert.equal(payload.name,'公开示例图纸');assert.equal(payload.gridW,info.w);assert.equal(payload.gridH,info.h);
        assert.deepEqual(Object.keys(payload).sort(),['brand','data','gridH','gridW','maxColors','mode','name','nospec','palette','thumb','tier'].sort());
        assert.equal(JSON.stringify(payload).includes(token),false);
        assert.equal(JSON.stringify(payload).includes(full.toString('base64')),false);
        assert.match(payload.thumb,/^data:image\/png;base64,/);
        // Verify image content, not just that the original byte string is
        // absent. Construct the thumbnail from the chart and compare pixels.
        const chartProof=await p.evaluate(async payload=>{
          const a=window.BeadifyApp,source=document.createElement('canvas');
          source.width=a.state.gridW;source.height=a.state.gridH;
          const s=source.getContext('2d'),data=s.createImageData(source.width,source.height),palette=a.pal();
          for(let i=0;i<a.state.result.length;i++){
            const v=a.state.result[i];if(v<0)continue;
            const rgb=parseInt(palette[v].hex.slice(1),16);
            data.data.set([rgb>>16,(rgb>>8)&255,rgb&255,255],i*4);
          }
          s.putImageData(data,0,0);
          const expected=document.createElement('canvas');expected.width=Math.round(200*source.width/Math.max(source.width,source.height));
          expected.height=Math.round(200*source.height/Math.max(source.width,source.height));
          const e=expected.getContext('2d');e.imageSmoothingEnabled=true;e.imageSmoothingQuality='medium';
          e.drawImage(source,0,0,expected.width,expected.height);
          const image=new Image();
          await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=reject;image.src=payload.thumb});
          const actual=document.createElement('canvas');actual.width=image.naturalWidth;actual.height=image.naturalHeight;
          const ac=actual.getContext('2d');ac.drawImage(image,0,0);
          const want=e.getImageData(0,0,expected.width,expected.height).data,have=ac.getImageData(0,0,actual.width,actual.height).data;
          return actual.width===expected.width&&actual.height===expected.height&&want.every((v,i)=>v===have[i]);
        },payload);
        assert.equal(chartProof,true,'sent thumbnail contains only the actual rendered bead chart');
        assert.match(await btn(p,'shareLink').inputValue(),/\?p=mock-pattern01$/);
        assert.deepEqual(foreign,[]);assert.deepEqual(query,[]);assert.deepEqual(errors,[]);
        console.log(engine+' '+width+' local conversion/PDF/stock-safe local save sent nothing; explicit mock publication carried a chart and user title, not source bytes or filename.');
      }finally{await c.close()}
    }
  }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
