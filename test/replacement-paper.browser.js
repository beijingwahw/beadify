'use strict';
const assert=require('node:assert/strict');
const {readFile,mkdir}=require('node:fs/promises');
const {pdfPageStreams:pages}=require('./pdf-structure.js');
const path=require('node:path');
const {chromium}=require('playwright');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const shots=process.env.BEADIFY_SHOTS_DIR;
const pitch=Number(process.env.BEADIFY_PAPER_REPRINT_MM||6);
assert.ok([2.6,6].includes(pitch));
async function pdf(p,id){
  const [d]=await Promise.all([p.waitForEvent('download'),p.locator(id).click()]);
  return {name:d.suggestedFilename(),bytes:await readFile(await d.path())};
}
function boxCount(bytes){return [...bytes.toString('latin1').matchAll(/\/MediaBox \[0 0 612 792\]/g)].length}
function boardPages(ops){
  const map=new Map();let active=null;
  for(const p of ops){
    const n=/Td \(BOARD (\d+)\/4 - cols/.exec(p);
    if(n){active=+n[1];map.set(active,[])}
    if(active)map.get(active).push(p);
  }
  return map;
}
function fullLegend(ops){
  const map=new Map();
  for(const p of ops){
    if(/Td \(BOARD \d+\/\d+ - cols/.test(p))break;
    for(const [,key,code] of p.matchAll(/Td \((\d+)  ([A-Z][A-Z0-9-]*) x \d+\) Tj/g)){
      assert.ok(!map.has(Number(key)),'legend key is unique across full continuation pages');
      map.set(Number(key),code);
    }
  }
  assert.ok(map.size>25,'parse the actual numbered, substantial original color legend');return map;
}
function paperCellNumbers(page){
  return page.flatMap(p=>[...p.matchAll(/\bTm \((\d+)\) Tj/g)].map(([,key])=>Number(key)));
}
function retainedNumberedSheets(original,replacement,revised,printed){
  const start=boardPages(original),end=boardPages(revised),a=fullLegend(original),b=fullLegend(replacement),c=fullLegend(revised);
  assert.deepEqual(b,c,'replacement carries the complete next legend');
  assert.deepEqual(a,b,'all color numbers stay fixed when removed beads are not the last of a shade');
  let checked=0;
  for(const [board,body] of start)if(!printed.has(board)){
    assert.deepEqual(end.get(board),body,'retained vector page remains literally identical');
    const values=paperCellNumbers(body);assert.ok(values.length>250);
    for(const n of values){assert.ok(a.has(n));assert.equal(b.get(n),a.get(n));checked++}
  }
  assert.ok(checked>1000);return checked;
}
async function run(){
  if(shots)await mkdir(shots,{recursive:true});
  const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
  try{
    for(const w of process.env.BEADIFY_WIDTH?[+process.env.BEADIFY_WIDTH]:[320,1366]){
      const c=await b.newContext({viewport:{width:w,height:w===320?568:900},isMobile:w===320,hasTouch:w===320,acceptDownloads:true,reducedMotion:'reduce'});
      try{
        const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
        await p.goto(url);await p.locator('#esSample').click();await p.locator('#resultActions').waitFor({timeout:90000});
        const fixture=await p.evaluate(()=>{
          const a=window.BeadifyApp,d=a.state.result,w=a.state.gridW,s=a.renderer.BOARD_SIZE;
          const counts=new Map(a.getColorCounts()),pos=i=>({x:i%w+1,y:Math.floor(i/w)+1});
          const first=d.findIndex((v,i)=>i%w<s&&Math.floor(i/w)<s&&counts.get(v)>3);
          const fourth=d.findIndex((v,i)=>i%w>=s&&Math.floor(i/w)>=s&&counts.get(v)>3);
          const dying=d.findIndex(v=>counts.get(v)===1&&v===15);
          return [first,fourth,dying].map(i=>i>=0?pos(i):null);
        });
        assert.ok(fixture.every(Boolean),'real photo yields two ordinary corrections and a single-pigment removal');
        const close=()=>p.keyboard.press('Escape');
        const undo=async()=>{await p.locator('#canvasWrap').focus();await p.keyboard.press('Control+z')};
        const set=async(id,v)=>{const q=p.locator(id);await q.fill(String(v));await q.press('Tab')};
        const choose=async({x,y})=>{
          if(!await p.locator('#diagramTools').evaluate(e=>e.open))await p.locator('#diagramToolsSummary').click();
          await p.locator('#cellEditBtn').click();await set('#cellEditX',x);await set('#cellEditY',y);
          await p.locator('#cellEditColor').selectOption('-1');
        };
        const hand=p.locator('#cellEditReplacementBtn'),apply=p.locator('#cellEditApply');
        await choose(fixture[0]);await apply.click();
        assert.equal(await hand.isVisible(),false,'without a known full export never offer ungrounded paper pieces');
        await close();await undo();
        const fullPdf=async()=>{
          await p.locator('#paperOptionsBtn').click();await p.locator('#paperOverlay').waitFor();
          await p.locator('#paperFormat').selectOption('letter');await p.locator('#paperMono').check();
          await p.locator('#paperScale').check();await p.locator('#paperPitch').fill(String(pitch));
          return pdf(p,'#paperDownload');
        };
        const prior=await fullPdf(),before=pages(prior.bytes);
        assert.ok(prior.name.endsWith(`-letter-mono-${pitch}mm.pdf`),prior.name);assert.equal(boxCount(prior.bytes),before.length);
        await choose(fixture[0]);assert.equal(await hand.isVisible(),false,'no replacement is due until making a change');
        await apply.click();assert.match(await hand.textContent(),/第 1 板/);
        const hint=await p.locator('#cellEditReplacementHint').textContent();
        assert.match(hint,/Letter.*省墨/);assert.ok(hint.includes(pitch+' mm'),hint);
        assert.match(await p.locator('#cellEditReason').textContent(),/^本次修正：/);
        const pick=async()=>pdf(p,'#cellEditReplacementBtn');
        const partial1=await pick(),ops1=pages(partial1.bytes);
        assert.ok(partial1.name.endsWith(`-letter-mono-${pitch}mm-replacement.pdf`),partial1.name);
        assert.ok(ops1.length<before.length);assert.equal(boxCount(partial1.bytes),ops1.length);
        assert.deepEqual([...boardPages(ops1).keys()],[1]);
        await close();await choose(fixture[1]);await apply.click();
        assert.match(await hand.textContent(),/第 1、4 板/,'using a replacement PDF did not invalidate the original full baseline');
        await hand.scrollIntoViewIfNeeded();
        assert.ok(await hand.evaluate(e=>{const r=e.getBoundingClientRect();return r.height>=44&&r.top>=0&&r.bottom<=window.innerHeight&&e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}));
        if(shots)await p.screenshot({path:path.join(shots,'replacement-paper-'+w+'.png'),animations:'disabled'});
        if(process.env.BEADIFY_AXE_PATH){
          await p.evaluate(await readFile(process.env.BEADIFY_AXE_PATH,'utf8'));
          const audit=await p.evaluate(()=>window.axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}}));
          assert.deepEqual(audit.violations.map(v=>v.id),[]);
        }
        const partial2=await pick(),ops2=pages(partial2.bytes);await close();
        const revised=await fullPdf(),every=pages(revised.bytes),part=boardPages(ops2),all=boardPages(every);
        assert.deepEqual([...part.keys()],[1,4]);for(const k of [1,4])assert.deepEqual(part.get(k),all.get(k));
        const retained=retainedNumberedSheets(before,ops2,every,new Set(part.keys()));
        assert.deepEqual(fullLegend(ops1),fullLegend(before));
        assert.match(ops2[0],/REPLACEMENT PAGES ONLY/);
        const lineAt=(body,y)=>body.split('\n').find(line=>line.includes('/F2')&&line.includes(' '+y+' Td'))||'';
        const fullGuide=lineAt(every[0],'725.00'),replacementGuide=lineAt(ops2[0],'725.00');
        assert.ok(fullGuide&&replacementGuide&&fullGuide!==replacementGuide,'English and Chinese cover instructions both say this is a replacement');
        assert.equal(ops2[0],every[0].replace(fullGuide,replacementGuide).replace('Match each cell number to the color code in this legend.','REPLACEMENT PAGES ONLY - use with your most recent full PDF.'));
        assert.equal(boxCount(partial2.bytes),ops2.length);
        assert.ok(ops2.length<every.length);
        await choose(fixture[2]);
        assert.match(await p.locator('#cellEditReason').textContent(),/图例编号会变。.*全部 4 板/s);
        await apply.click();
        assert.match(await p.locator('#cellEditReason').textContent(),/全部 4 板/);
        assert.equal(await hand.isVisible(),false,'when all pages change use a complete PDF, not a duplicate subset action');
        await close();const expanded=pages((await fullPdf()).bytes),newLegend=fullLegend(expanded),earlierLegend=fullLegend(every);
        assert.ok([...earlierLegend.entries()].filter(([key,code])=>newLegend.has(key)&&newLegend.get(key)!==code).length>30);
        assert.deepEqual([...boardPages(expanded)].filter(([k,v])=>JSON.stringify(v)!==JSON.stringify(all.get(k))).map(([k])=>k),[1,2,3,4]);
        assert.deepEqual(errors,[]);
        console.log(w+'px Letter '+pitch+'mm mono: '+before.length+' full pages to '+ops1.length+' replacements for one board, '+ops2.length+' after two edits. Every selected board stream and full legend match the revised PDF; '+retained+' retained numbered pegs still match, and the renumbering warning expands to all four actual board streams.');
      }finally{await c.close()}
    }
  }finally{await b.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
