/* global window */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),{createHash}=require('node:crypto');
const {chromium}=require('playwright'),{pdfPageStreams}=require('../test/pdf-structure.js');
const e=process.env,url=e.BEADIFY_URL,dir=e.BEADIFY_SINGLE_SHEET_OUTPUT;
const id=(p,n)=>p.locator('#'+n),sha=b=>createHash('sha256').update(b).digest('hex');
async function choose(p,name,bytes){
 await id(p,'fileInput').setInputFiles({name,mimeType:name.endsWith('.png')?'image/png':'image/jpeg',buffer:bytes});
 await p.waitForFunction(n=>window.BeadifyApp.state.srcName===n,name);
 await id(p,'sourceReady').waitFor();
 await p.locator('#boardPlanChoices [data-budget="1"]').click();await id(p,'esGenerate').click();
 await id(p,'resultActions').waitFor({timeout:90000});
}
async function build(p,params){
 const result=await p.evaluate(async opts=>{
   const a=window.BeadifyApp,s=a.state,{pdfCodeOf}=await import('/js/app-export.js'),{buildPatternPDF}=await import('/js/pdfwriter.js');
   const gridW=s.gridW,gridH=s.gridH,
     palette=a.pal().map(c=>({code:pdfCodeOf(c),hex:c.hex})),data=s.result.slice();
   let render={name:s.srcName,gridW,gridH,palette,data,boardSize:a.renderer.BOARD_SIZE,paperPitchMm:5,paperFormat:'a4',paperLanguage:'zh-CN'};
   if(opts.multiple){
     const out=new Int32Array(gridW*gridH*2).fill(-1);
     for(let y=0;y<gridH;y++){
       const row=data.subarray(y*gridW,(y+1)*gridW),start=y*gridW*2;
       out.set(row,start);
       if(!opts.omitted)out.set(row,start+gridW);
     }
     render={...render,gridW:gridW*2,data:out};
   }
   const changes={...opts};delete changes.multiple;delete changes.omitted;
   const cfg={...render,...changes},original=await buildPatternPDF(cfg),proposed=await buildPatternPDF({...cfg,singlePhysicalSheet:true});
   const text=out=>{let s='';for(let i=0;i<out.length;i+=16384)s+=String.fromCharCode(...out.subarray(i,i+16384));return window.btoa(s);};
   return {w:cfg.gridW,h:cfg.gridH,beads:cfg.data.filter(n=>n>=0).length,colors:new Set(cfg.data.filter(n=>n>=0)).size,
      original:text(original),proposed:text(proposed)};
 },params);
 const a=Buffer.from(result.original,'base64'),b=Buffer.from(result.proposed,'base64');
 const p0=pdfPageStreams(a),p1=pdfPageStreams(b);
 assert.ok(a.length&&b.length&&p0.length>=2&&p1.length>=1);
 return {w:result.w,h:result.h,beads:result.beads,colors:result.colors,a,b,p0,p1};
}
const pegs=s=>[...s.matchAll(/\bTm \((\d+)\) Tj/g)].map(x=>Number(x[1]));
function verify(proof){
 const {p0,p1,beads,colors}=proof;
 assert.equal(p0.length,2);assert.equal(p1.length,1);
 const before=p0[1].split('\n'),after=p1[0].split('\n');
 let i=0;const added=[];
 for(const line of after){
   if(i<before.length&&line===before[i])i++;
   else if(line.trim())added.push(line);
 }
 assert.equal(i,before.length,'every original board operation remains in exactly its original order');
 assert.ok(added.length>=8&&added.length<=12,added.join('\n').slice(0,250));
 assert.ok(added.some(s=>s.includes('Check both 50 mm axes on paper.')));
 assert.ok(added.some(s=>s.includes('50 mm vertical')));
 assert.ok(added.some(s=>s.includes('Compare peg centers, not bead diameter.')));
 assert.equal(pegs(p1[0]).length,beads);assert.equal(new Set(pegs(p1[0])).size,colors);
 assert.deepEqual(pegs(p0[1]),pegs(p1[0]));
 const w=p1[0].match(/0\.20 G 0\.80 w ([\d.]+) 36 m ([\d.]+) 36 l S/);
 const h=[...p1[0].matchAll(/0\.20 G 0\.80 w ([\d.]+) 36 m ([\d.]+) ([\d.]+) l S/g)].find(x=>+x[1]===+x[2]&&+x[3]>36);
 assert.ok(w&&h);assert.equal(+w[2],+h[1]);assert.equal(+h[1],+h[2]);
 assert.ok(Math.abs((+w[2]-+w[1])*25.4/72-50)<.0003);
 assert.ok(Math.abs((+h[3]-36)*25.4/72-50)<.0003);
 return {n:added.length,inkLegendAndArtworkOps:before.length,verticalAnchor:+h[3],samePegNumbers:beads,
   stableHorizontal:50,stableVertical:50};
}
async function save(sn,v){
 const record=verify(v);
 await fs.writeFile(path.join(dir,sn+'-before.pdf'),v.a);await fs.writeFile(path.join(dir,sn+'-sheet.pdf'),v.b);
 console.log(JSON.stringify({sn,w:v.w,h:v.h,beads:v.beads,colors:v.colors,...record,before:sha(v.a),after:sha(v.b)}));
}
async function run(){
 assert.equal(new URL(url).hostname,'127.0.0.1');assert.ok(dir);
 const b=await chromium.launch({executablePath:e.CHROMIUM_EXECUTABLE});
 try{
  const ctx=await b.newContext({viewport:{width:1366,height:900},serviceWorkers:'block',reducedMotion:'reduce',acceptDownloads:true});
  const p=await ctx.newPage(),errors=[];
  p.on('pageerror',x=>errors.push(x.message));
  await p.goto(url,{waitUntil:'domcontentloaded',timeout:90000});
  await p.waitForFunction(()=>!!window.BeadifyApp);
  const globe=await fs.readFile(e.BEADIFY_PAPER_EARTH);
  assert.equal(sha(globe),'5ecbad1ca2345d352573bc216baed958dfc64c2e1ae612d2a789f2a0b5713087');
  await choose(p,'NASA Blue Marble.jpg',globe);
  const first=await build(p,{});assert.deepEqual([first.w,first.h,first.beads,first.colors],[29,29,841,38]);
  await id(p,'paperOptionsBtn').click();await id(p,'paperScale').check();
  const ready=p.waitForEvent('download',{timeout:45000});ready.catch(()=>{});
  await id(p,'paperDownload').click();
  const d=await ready;assert.equal(d.suggestedFilename(),'beadify-boards-29x29-5mm.pdf');
  const actual=await fs.readFile(await d.path());assert.deepEqual(actual,first.a,'unchanged live download and exact original writer');
  if(await id(p,'paperOverlay').isVisible())await p.keyboard.press('Escape');
  await save('earth-a4-color',first);
  await save('earth-a4-low-ink',await build(p,{paperInk:'mono'}));
  const negatives=[
    ['busy-letter',{paperFormat:'letter'}],
    ['busy-a4-large-pitch',{paperPitchMm:6}],
    ['multiple-boards',{multiple:true}],
    ['replacement-of-multiple',{multiple:true,boardSubset:[1]}],
    ['ignore-blank-board-edition',{multiple:true,omitted:true,omitEmptyBoards:true}],
    ['auto-fitted',{paperPitchMm:null}]
  ];
  for(const [n,c] of negatives){
    const v=await build(p,c);assert.deepEqual(v.a,v.b,n+' must keep complete original bytes');
    console.log(JSON.stringify({control:n,exactFallback:true,pages:v.p0.length}));
  }
  for(const title of ['Not an unqualified short print title for the header slot','蓝色弹珠照片','Lighthouse AVIF.avif']){
    const v=await build(p,{name:title});
    verify(v);
    const expected=title.endsWith('.avif')?'Lighthouse AVIF':'Single-board sheet';
    assert.ok(v.p1[0].includes('('+expected+') Tj'));
    const meta=Array.from({length:title.length},(_,i)=>title.charCodeAt(i).toString(16).toUpperCase().padStart(4,'0')).join('');
    assert.ok(v.a.includes('/Title <FEFF'+meta+'>')&&v.b.includes('/Title <FEFF'+meta+'>'));
    console.log(JSON.stringify({control:'long-or-localized-title',fallbackHeader:expected,originalTitleRetained:true}));
  }
  // The public shelf offers 12 and 18 rather than 16 colors. Exercise the
  // preregistered durable exact-16 chart via the live application's solver,
  // not a claim that a 16-color button is available today.
  await p.evaluate(()=>window.BeadifyApp.selectMaxColors(16));
  await p.waitForFunction(()=>{const a=window.BeadifyApp;return a.state.result&&!a._pendingJob&&!a._genQueued&&a.getColorCounts().length===16;});
  await save('earth-letter-16-low-ink',await build(p,{paperFormat:'letter',paperInk:'mono'}));
  const leaf=await fs.readFile(e.BEADIFY_PAPER_LEAF),ref=require('./matte-motif-photos.json').find(x=>x.id==='leaf');
  assert.equal(sha(leaf),ref.sha256);
  await choose(p,'Leaf skeleton.png',leaf);
  const small=await build(p,{paperInk:'mono'});
  assert.deepEqual([small.w,small.h,small.beads],[11,28,195]);
  await save('leaf-a4-low-ink',small);
  assert.deepEqual(errors,[]);
 }finally{await b.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1;});
