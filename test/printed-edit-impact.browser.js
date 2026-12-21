'use strict';
const assert=require('node:assert/strict');
const {readFile,mkdir}=require('node:fs/promises');
const path=require('node:path');
const {pdfPageStreams}=require('./pdf-structure.js');
const {chromium}=require('playwright');
const url=process.env.BEADIFY_URL||'http://127.0.0.1:3000/';
const shotDir=process.env.BEADIFY_SHOTS_DIR;
async function getPdf(p){
  const [d]=await Promise.all([p.waitForEvent('download'),p.locator('#boardsPdfBtn').click()]);
  return readFile(await d.path());
}
function boards(bytes){
  return pdfPageStreams(bytes).filter(x=>/Td \(BOARD [1-4]\/4/.test(x));
}
(async()=>{
  if(shotDir)await mkdir(shotDir,{recursive:true});
  const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
  try{
    for(const mobile of [true,false]){
      const width=mobile?320:1366;
      const c=await b.newContext({viewport:{width,height:mobile?568:900},isMobile:mobile,hasTouch:mobile,acceptDownloads:true,reducedMotion:'reduce'});
      try{
        const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
        await p.goto(url);await p.locator('#esSample').click();await p.locator('#resultActions').waitFor({timeout:90000});
        const fixture=await p.evaluate(()=>{
          const a=window.BeadifyApp,data=a.state.result,counts=a.getColorCounts().slice().sort(([i],[j])=>i-j);
          const w=a.state.gridW,size=a.renderer.BOARD_SIZE;
          const selected=counts.findIndex(([,n],j)=>n===1&&j<counts.length-1);
          const common=counts.find(([,n])=>n>3);
          if(selected<0||!common)return null;
          const idx=counts[selected][0],board=(pos)=>Math.floor(Math.floor(pos/w)/size)*Math.ceil(w/size)+Math.floor((pos%w)/size)+1;
          const at=data.indexOf(idx),everyday=data.indexOf(common[0]);
          return {x:at%w+1,y:Math.floor(at/w)+1,board:board(at),shifted:counts.length-selected-1,
            ordinary:{x:everyday%w+1,y:Math.floor(everyday/w)+1,board:board(everyday)}};
        });
        assert.ok(fixture,'a real low-count colour can drop out of a printed photo');
        const original=await getPdf(p),before=boards(original);
        assert.equal(before.length,4);
        const open=async()=>{
          if(!await p.locator('#diagramTools').evaluate(e=>e.open))await p.locator('#diagramToolsSummary').click();
          await p.locator('#cellEditBtn').click();
        };
        const set=async(id,v)=>{const q=p.locator(id);await q.fill(String(v));await q.press('Tab')};
        const choose=async({x,y})=>{
          await open();await set('#cellEditX',x);await set('#cellEditY',y);
          await p.locator('#cellEditColor').selectOption('-1');
        };
        const note=p.locator('#cellEditReason'),apply=p.locator('#cellEditApply');
        await choose(fixture.ordinary);
        assert.match(await note.textContent(),new RegExp('图例编号不变。.*第 '+fixture.ordinary.board+' 板','s'));
        await apply.click();await p.keyboard.press('Escape');
        const ordinary=boards(await getPdf(p));assert.equal(ordinary.length,4);
        assert.deepEqual(ordinary.flatMap((page,i)=>page!==before[i]?[i+1]:[]),[fixture.ordinary.board]);
        const undo=async()=>{await p.locator('#canvasWrap').focus();await p.keyboard.press('Control+z')};
        await undo();assert.deepEqual(await getPdf(p),original);
        await choose(fixture);
        const warning=await note.textContent();
        assert.match(warning,new RegExp(fixture.shifted+' 个图例编号会变。.*重印色卡','s'));
        await note.scrollIntoViewIfNeeded();
        const bounds=await apply.evaluate(e=>{
          const r=e.getBoundingClientRect(),mid=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
          const note=document.querySelector('#cellEditReason').getBoundingClientRect();
          return {visible:r.width>44&&r.height>=44&&r.bottom<=window.innerHeight&&e.contains(mid),note:note.top>=0&&note.bottom<=window.innerHeight};
        });
        assert.deepEqual(bounds,{visible:true,note:true},'the warning and primary tap target fit together');
        if(shotDir)await p.screenshot({path:path.join(shotDir,'paper-impact-'+width+'.png'),animations:'disabled'});
        if(process.env.BEADIFY_AXE_PATH){
          await p.evaluate(await readFile(process.env.BEADIFY_AXE_PATH,'utf8'));
          const audit=await p.evaluate(()=>window.axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}}));
          assert.deepEqual(audit.violations.map(v=>v.id),[]);
        }
        await apply.click();const receipt=await note.textContent();assert.match(receipt,/已变化/);await p.keyboard.press('Escape');
        const after=boards(await getPdf(p));assert.equal(after.length,4);
        const changed=after.flatMap((page,i)=>page!==before[i]?[i+1]:[]);
        assert.ok(changed.length>1);
        const expected=changed.length===4?'全部 4 板':'第 '+changed.join('、')+' 板';
        assert.ok(warning.includes(expected),warning);
        assert.ok(receipt.includes(expected),receipt);
        await undo();assert.deepEqual(await getPdf(p),original);
        assert.deepEqual(errors,[]);
        console.log(width+'px: removing one bead on board '+fixture.board+' shifts '+fixture.shifted+' legend numbers; printed boards '+changed.join('/')+' agree with the advance warning and receipt. Ordinary edit changed only its board, and both undos restored exact PDF bytes.');
      }finally{await c.close()}
    }
  }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
