'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const output=process.env.BEADIFY_FIRST_SCREENS;
const photo=process.env.BEADIFY_FIRST_PHOTO||path.join(__dirname,'..','public','assets','sample-earth.jpg');
const ur=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
async function capture(p,w,name,extra=[]){
  const n=await p.evaluate(extra=>{
    const css=['#startCard','#sourceReady','#resultActions','#canvasScroll','#palettePanel','#mbPalette','#esUpload','#esSample','#esCrop','#esCutout','#esReplace','#esCraft','#assemblyBtn','#sourceCompareBtn','#boardsPdfBtn','#cellEditBtn','#boardPlanChoices','#toast','#paperOptionsBtn',...extra];
    const data={width:window.innerWidth,height:window.innerHeight,main:document.querySelector('#canvasArea').getBoundingClientRect().width,fullWidth:document.documentElement.scrollWidth,items:{}};
    const interactive='a[href],button,input:not([type=hidden]),summary,[role=button],label.intake-label';
    const measure=el=>{
      if(!el||el.hidden||el.matches(':disabled'))return null;
      const r=el.getBoundingClientRect();
      if(r.width<=0||r.height<=0||window.getComputedStyle(el).visibility==='hidden')return null;
      const x=r.x+r.width/2,y=r.y+r.height/2;
      const front=document.elementFromPoint(x,y);
      return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),reachable:!!front&&(front===el||el.contains(front))};
    };
    for(const s of css)data.items[s]=measure(document.querySelector(s));
    for(const s of ['#startCard','#sourceReady','#resultActions','#canvasArea','#sidebar','.mobile-bar']){
      data.items[s+'Count']=[...document.querySelector(s).querySelectorAll(interactive)].filter(e=>measure(e)?.reachable).map(e=>e.id||e.textContent.trim());
    }
    return data;
  },extra);
  await p.screenshot({path:path.join(output,w+'-'+name+'.png'),animations:'disabled'});
  return n;
}
async function run(){
 assert.ok(output,'set BEADIFY_FIRST_SCREENS to an output directory');
 await fs.mkdir(output,{recursive:true});
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
 const report={version:b.version(),cases:[]};
 try{
  for(const [w,h] of [[320,568],[1366,900]]){
    const c=await b.newContext({viewport:{width:w,height:h},isMobile:w<400,hasTouch:w<400,acceptDownloads:true,reducedMotion:'reduce'});
    const p=await c.newPage(),errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    await p.goto(ur);await p.locator('#esUpload').waitFor();await p.evaluate(()=>document.fonts.ready);
    const data={size:[w,h],start:await capture(p,w,'start')};
    const [pick]=await Promise.all([p.waitForEvent('filechooser'),p.locator('#esUpload').click()]);
    await pick.setFiles(photo);
    await p.locator('#sourceReady').waitFor();
    data.ready=await capture(p,w,'ready',['#sourceExtraSummary','#diagramToolsSummary','#boardPlanSummary']);
    await p.locator('#boardPlanChoices [data-budget="1"]').click();
    const gen=p.locator(w<400?'#mbGenerate':'#esGenerate');
    await gen.click();
    await p.locator('#resultActions').waitFor({timeout:90000});
    await p.locator('#toast.show').waitFor({state:'detached',timeout:18000});
    assert.match(await p.locator('#gridPill').textContent(),/29/);
    data.result=await capture(p,w,'result',['#sourceExtra','#diagramToolsSummary','#canvasWrap']);
    assert.equal(await p.locator('#cellEditBtn').isVisible(),false);
    const tools=p.locator('#diagramToolsSummary');
    await tools.focus();await p.keyboard.press('Space');
    data.tools=await capture(p,w,'tools',['#sourceExtra','#diagramToolsSummary','#canvasWrap']);
    assert.equal(data.tools.items['#cellEditBtn']?.reachable,true,'the repair button is a reachable tool: '+JSON.stringify(data.tools.items['#cellEditBtn']));
    for(const id of ['#assemblyBtn','#sourceCompareBtn','#boardsPdfBtn','#paperOptionsBtn']){
      assert.equal(data.tools.items[id]?.reachable,true,id+' remains reachable while the tool tray is open');
    }

    await p.keyboard.press('Escape');
    assert.equal(await tools.evaluate(e=>e===document.activeElement),true);

    await p.locator('#assemblyBtn').click();await p.locator('#assemblyOverlay').waitFor();
    data.assembly=await capture(p,w,'assembly');
    await p.keyboard.press('Escape');
    assert.equal(await p.locator('#assemblyBtn').evaluate(e=>e===document.activeElement),true);
    assert.deepEqual(errors,[]);
    report.cases.push(data);
    await c.close();
  }
 }finally{await b.close()}
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');
 for(const x of report.cases){
    console.log(x.size.join('x')+' options visible: start '+x.start.items['#startCardCount'].length+', photo '+x.ready.items['#sourceReadyCount'].length+', result '+x.result.items['#resultActionsCount'].length+'; canvas '+x.start.main+'/'+x.ready.main+'/'+x.result.main+'px.');
 }
}
run().catch(e=>{console.error(e);process.exitCode=1});
