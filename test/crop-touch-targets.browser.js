'use strict';
/* Chrome touch input is dispatched through CDP in local browser context;
   the app receives actual pointer events, no direct crop-state mutations. */
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const path=require('node:path');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const photo=path.resolve(__dirname,'../public/assets/sample-earth.jpg');
async function run(){
  const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
  try{
    const c=await b.newContext({viewport:{width:568,height:320},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
    const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
    await p.goto(url);
    const [pick]=await Promise.all([p.waitForEvent('filechooser'),p.locator('#esUpload').click()]);
    await pick.setFiles(photo);await p.locator('#sourceReadyTitle').waitFor();
    await p.locator('#esCrop').click();await p.locator('#cropCanvas').waitFor();
    const rect=()=>p.evaluate(()=>({...window.BeadifyApp._cropRect}));
    const old=await rect(),box=await p.locator('#cropCanvas').boundingBox();
    assert.deepEqual(old,{x:0,y:0,w:384,h:384});
    const cdp=await c.newCDPSession(p);
    const x=box.x+box.width-10,y=box.y+box.height-10;
    await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x-32,y-28,{steps:3});await p.mouse.up();
    assert.deepEqual(await rect(),old,'a fine mouse retains the old corner-size hit behavior');
    const drag=async(x,y,dx,dy)=>{
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]});
      await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+dx/2,y:y+dy/2,id:1}]});
      await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+dx,y:y+dy,id:1}]});
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    };
    await drag(x,y,-32,-28);
    const resized=await rect();
    assert.deepEqual([resized.x,resized.y],[0,0]);
    assert.ok(Math.abs(resized.w-(old.w-32*old.w/box.width))<=3&&Math.abs(resized.h-(old.h-28*old.h/box.height))<=3,
      '14 CSS px from the corner still resizes against the fixed opposite corner');
    // Create a tiny selection using the real two-finger-friendly tap flow.
    await p.touchscreen.tap(box.x+54,box.y+59);
    await p.touchscreen.tap(box.x+70,box.y+73);
    const tiny=await rect();assert.ok(tiny.w<=45&&tiny.h<=42);
    const middleX=box.x+box.width*(tiny.x+tiny.w/2)/384,middleY=box.y+box.height*(tiny.y+tiny.h/2)/384;
    await drag(middleX,middleY,12,11);
    const moved=await rect();
    assert.deepEqual([moved.w,moved.h],[tiny.w,tiny.h]);
    assert.ok(moved.x>tiny.x+20&&moved.y>tiny.y+20,'the tiny frame can still be moved from the center');
    await p.locator('#cropApply').click();assert.equal(await p.locator('#sourceReadyDims').textContent(),tiny.w+'×'+tiny.h+' px');
    assert.deepEqual(errors,[]);
    console.log('152px crop preview: finger start 14.14 CSS px away now resizes '+Math.round(resized.w)+'×'+Math.round(resized.h)+' original px, fixed opposite corner; same-distance mouse unchanged and tiny center drag still moves without resize.');
  }finally{await b.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
