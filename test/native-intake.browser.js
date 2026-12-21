'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs/promises');
const engines=require('playwright');
const engine=process.env.BEADIFY_INTAKE_BROWSER||'chromium';
const out=process.env.BEADIFY_INTAKE_SCREENS;
const URL=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const baseline=process.env.BEADIFY_INTAKE_BASELINE==='1';
const photo=path.join(__dirname,'..','public','assets','sample-earth.jpg');
async function run(){
  if(out)await fs.mkdir(out,{recursive:true});
  const b=await engines[engine].launch(engine==='chromium'?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{});
  try{
    for(const [w,h] of [[320,568],[1366,900]]){
      const narrow=w===320,ctx=await b.newContext({viewport:{width:w,height:h},isMobile:narrow&&engine!=='firefox',hasTouch:narrow,acceptDownloads:true,
        serviceWorkers:'block',reducedMotion:'reduce'});
      const p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
      let resume;const delayed=new Promise(r=>{resume=r});
      try{
        await p.route(url=>url.pathname.endsWith('/js/app.js'),async route=>{await delayed;try{await route.continue()}catch(e){if(!p.isClosed())throw e}});
        await p.goto(narrow?URL:new globalThis.URL('?gallery=1',URL).href,{waitUntil:'commit'});await p.locator('#esUpload').waitFor();
        assert.equal(await p.evaluate(()=>Boolean(window.BeadifyApp)),false,'the real interactive bundle is still held');
        const action=p.locator(narrow?(baseline?'#mbGenerate':'#mbNativeIntake'):'#esUpload'),field=p.locator('#fileInput');
        let activate=()=>narrow&&engine!=='firefox'?action.tap():action.click();
        if(!baseline&&!narrow)activate=async()=>{await field.focus();await p.keyboard.press('Space')};
        const chooser=p.waitForEvent('filechooser',{timeout:baseline?1200:8000});
        if(baseline){
          await Promise.all([assert.rejects(chooser,/Timeout/),activate()]);
          console.log(w+'px baseline: the primary control does not open a chooser before module boot.');
        }else{
          const [pick]=await Promise.all([chooser,activate()]);
          assert.ok(await p.locator('#esSample').isDisabled());
          await pick.setFiles([]);
          assert.equal(await p.locator('#coldIntakeStatus').isVisible(),false,'cancel before boot does not stage a photo');
          const [retry]=await Promise.all([p.waitForEvent('filechooser'),activate()]);
          await retry.setFiles(photo);
          assert.equal(await field.evaluate(e=>e.files.length),1,'native file is queued until boot without asking the user again');
          assert.equal(await p.evaluate(()=>Boolean(window.BeadifyApp)),false);
          await p.locator('#coldIntakeStatus').waitFor();
          if(out&&engine==='chromium')await p.screenshot({path:path.join(out,engine+'-'+w+'-selected-before-js.png')});
        }
      }finally{resume()}
      if(!baseline){
        await p.locator('#sourceReady').waitFor({timeout:45000});
        assert.equal(await p.locator('#fileInput').evaluate(e=>e.files.length),0);
        assert.match(await p.locator('#sourceReadyDims').textContent(),/384\s*[×x]\s*384/i);
        assert.equal(await p.locator('#coldIntakeStatus').isVisible(),false);
        assert.equal(await p.locator('#galleryOverlay').isVisible(),false,'a photo selected during boot takes precedence over the automatic gallery shortcut');
        if(narrow){
          assert.equal(await p.locator('#mbNativeIntake').isVisible(),false);
          assert.equal(await p.locator('#mbGenerate').isVisible(),true);
        }
        const [replacement]=await Promise.all([p.waitForEvent('filechooser'),p.locator('#esReplace').click()]);
        await replacement.setFiles(photo);
        await p.locator('#sourceReady').waitFor();
        assert.equal(await p.locator('#fileInput').evaluate(e=>e.files.length),0,'choosing the same file again remains possible');
        assert.deepEqual(errors,[]);
        console.log(engine+' '+w+'px: native '+(narrow?'pointer':'keyboard')+' selects while JS is held; one selection survives startup and later replacement stays functional.');
      }
      await ctx.close();
    }
  }finally{await b.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
