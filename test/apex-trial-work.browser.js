'use strict';
/* Exact real-workbench A/B with separate loopback builds and fresh contexts. */
const assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
const {readFile}=require('node:fs/promises');
const {chromium}=require('playwright');
const [original,candidate]=[process.env.BEADIFY_OLD_URL,process.env.BEADIFY_NEW_URL];
const rate=Number(process.env.BEADIFY_CPU_RATE||4);
if(!original||!candidate)throw Error('BEADIFY_OLD_URL and BEADIFY_NEW_URL are required');
const pdf=async p=>{
  const [d]=await Promise.all([p.waitForEvent('download'),p.locator('#boardsPdfBtn').tap()]);
  return readFile(await d.path());
};
async function run(){
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
  try{
    const times={original:[],candidate:[]};let matched=null;
    for(const key of ['original','candidate','candidate','original']){
      const ctx=await browser.newContext({viewport:{width:320,height:568},isMobile:true,hasTouch:true,acceptDownloads:true,reducedMotion:'reduce'});
      try{
        const p=await ctx.newPage(),cdp=await ctx.newCDPSession(p),errors=[];
        p.on('pageerror',e=>errors.push(e.message));
        await cdp.send('Emulation.setCPUThrottlingRate',{rate});
        await p.goto(key==='original'?original:candidate);
        await p.waitForFunction(()=>!!window.BeadifyApp,null,{timeout:30000});
        const starts=performance.now();
        await p.locator('#esSample').tap();await p.locator('#resultActions').waitFor({timeout:120000});
        times[key].push(Math.round(performance.now()-starts));
        const info=await p.evaluate(()=>{
          const a=window.BeadifyApp;
          return {cells:[...a.state.result],colors:a.getColorCounts().length,crown:a._lastCrown,adaptive:a._lastAdaptive};
        });
        assert.equal(info.cells.length,2304);assert.ok(info.crown&&info.adaptive&&info.colors>12);
        assert.deepEqual(errors,[]);
        const board=await pdf(p),on={info,board};
        if(matched)assert.deepEqual(on,matched,'exact 2304 pegs, physical palette and diagnostics plus the full printable PDF');
        else matched=on;
        console.log(key+' real photo workbench '+times[key][times[key].length-1]+'ms, '+info.colors+' colors, exact paper proof');
      }finally{await ctx.close()}
    }
    console.log(JSON.stringify({viewWidth:320,emulatedCpuRate:rate,times,colors:matched.info.colors}));
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
