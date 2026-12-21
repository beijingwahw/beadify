'use strict';
/* The usual Chrome path uses the browser's touch injection. Scripted pointer
   sequences separately exercise pair replacement and capture-loss in each
   engine; they model event ordering, not a claim about physical devices. */
const assert=require('node:assert/strict');
const pw=require('playwright');
const engine=process.env.BEADIFY_PINCH_BROWSER||'chromium';
const baseline=process.env.BEADIFY_PINCH_BASELINE==='1';
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
async function reset(p){
  await p.locator('#zoomFit').click();
  for(let i=0;i<5;i++)await p.locator('#zoomIn').click();
}
async function measure(p,pt){
  return p.evaluate(([x,y])=>{
    const a=window.BeadifyApp,r=a.renderer,g=a.el.canvasWrap.getBoundingClientRect(),inset=r.showRuler?22:0,px=r.cellPx(),pan=[r.panX,r.panY];
    return {grid:[(x-g.left-inset+pan[0])/px,(y-g.top-inset+pan[1])/px],px,pan,zoom:r.zoom,
      limit:[r.gridW*px-r._vw+inset,r.gridH*px-r._vh+inset],grabbing:a.el.canvasWrap.classList.contains('grabbing')};
  },pt);
}
async function actualTouch(c,p,centre){
  const move=[21,17],start=[31,6],scale=1.65,dp=await c.newCDPSession(p);
  const send=(type,points)=>dp.send('Input.dispatchTouchEvent',{type,touchPoints:points});
  const points=f=>{
    const [x,y]=centre.map((v,i)=>v+f*move[i]),l=1+f*(scale-1);
    return [-1,1].map((v,i)=>({x:x+v*start[0]*l,y:y+v*start[1]*l,id:i+1,radiusX:2,radiusY:2}));
  };
  const before=await measure(p,centre);
  await send('touchStart',points(0));
  for(let i=1;i<=5;i++)await send('touchMove',points(i/5));
  await send('touchEnd',[]);
  const after=await measure(p,centre.map((v,i)=>v+move[i]));
  for(const v of [before,after])assert.ok(v.pan.every((pos,i)=>pos>40&&pos<v.limit[i]-40),'test does not use a clamped chart position');
  assert.ok(after.zoom>before.zoom*1.4);
  const drift=Math.hypot(...before.grid.map((v,i)=>(after.grid[i]-v)*after.px));
  if(baseline)assert.ok(drift>2,'previous mixed pinch and pan moves the reference bead');
  else assert.ok(drift<.1,'same bead remains beneath moving midpoint: '+drift);
  assert.equal(after.grabbing,false);
  console.log(engine+': actual touch combined 1.65× zoom with 21×17 px pan; midpoint drift '+drift.toFixed(3)+' CSS px.');
}
async function scriptedHandoff(p,centre){
  await reset(p);
  const result=await p.evaluate(([x,y])=>{
    const a=window.BeadifyApp,t=a.el.canvasWrap,r=a.renderer;
    const emit=(event,id,dx,dy)=>t.dispatchEvent(new window.PointerEvent(event,{pointerId:id,
      pointerType:'touch',clientX:x+dx,clientY:y+dy,button:0,bubbles:true,cancelable:true}));
    const origin=r.zoom;
    emit('pointerdown',11,-31,0);emit('pointerdown',12,31,0);emit('pointerdown',13,55,30);
    emit('pointerup',12,31,0);
    const handoff=r.zoom;
    emit('pointermove',13,56,30);
    const zoom=r.zoom,expected=Math.hypot(87,30)/Math.hypot(86,30);
    emit('pointerup',11,-31,0);emit('lostpointercapture',13,56,30);
    const lostClass=t.classList.contains('grabbing');
    const before=[r.panX,r.panY];
    emit('pointerdown',14,0,0);emit('pointermove',14,10,-8);emit('pointerup',14,10,-8);
    const after=[r.panX,r.panY];
    return {origin,handoff,zoom,expected,lostClass,delta:after.map((v,i)=>v-before[i]),stillDragging:t.classList.contains('grabbing')};
  },centre);
  assert.equal(result.handoff,result.origin,'lifting a finger is not a zoom command');
  const ratio=result.zoom/result.origin;
  if(baseline){
    assert.ok(ratio>1.4,'stale pair jumps zoom by a visible factor');
    assert.equal(result.lostClass,true,'previous handler leaves the captured pointer in its map');
  }else{
    assert.ok(Math.abs(ratio-result.expected)<1e-9,'next motion scales by the actual new pair only');
    assert.equal(result.lostClass,false);
    assert.deepEqual(result.delta,[-10,8],'one-finger pan remains correct after loss of capture');
    assert.equal(result.stillDragging,false);
  }
  console.log(engine+': scripted pair handoff turns a 1px finger motion into '+ratio.toFixed(4)+'× zoom; capture-loss leaves dragging='+result.lostClass+'.');
}
(async()=>{
  const b=await pw[engine].launch(engine==='chromium'?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{});
  try{
    const c=await b.newContext({viewport:{width:320,height:568},isMobile:engine!=='firefox',hasTouch:true,serviceWorkers:'block'});
    const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
    await p.goto(url);await p.locator('#esSample').click();await p.locator('#resultActions').waitFor({timeout:90000});
    await reset(p);
    const r=await p.locator('#canvasWrap').boundingBox(),centre=[Math.round(r.x+r.width*.46),Math.round(r.y+r.height*.53)];
    if(engine==='chromium')await actualTouch(c,p,centre);
    await scriptedHandoff(p,centre);
    assert.deepEqual(errors,[]);
  }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
