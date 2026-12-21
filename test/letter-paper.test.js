'use strict';
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {buildPatternPDF}=require('../public/js/pdfwriter.js');
const data=Int32Array.from({length:2304},(_,i)=>i%13===0?-1:i%3);
const palette=[{code:'MARD B1',hex:'#f5cd1d'},{code:'MARD H7',hex:'#272a2b'},{code:'COCO A3',hex:'#f0f0f0'}];
const base={name:'Letter/A4 fixture',gridW:48,gridH:48,data,palette,deflate:null};
const text=pdf=>Buffer.from(pdf).toString('latin1');
const hash=pdf=>createHash('sha256').update(pdf).digest('hex');
const keys=page=>[...page.matchAll(/ Tm \((\d+)\) Tj/g)].map(m=>m[1]);
const streams=pdf=>[...text(pdf).matchAll(/stream\n([\s\S]*?)\nendstream/g)].map(m=>m[1]);
function checkLetter(pdf){
  const pages=streams(pdf);
  assert.equal([...text(pdf).matchAll(/\/MediaBox \[0 0 612 792\]/g)].length,pages.length);
  for(const page of pages){
    const ys=[...page.matchAll(/ Tf [\d.]+ ([\d.]+) Td/g)].map(m=>+m[1]);
    assert.ok(ys.length&&ys.every(y=>y>=29&&y<=763),'every text baseline remains on Letter media');
  }
  return pages;
}
async function main(){
  const defaultPdf=await buildPatternPDF(base);
  assert.equal(hash(defaultPdf),'c06e7c94d968afaf137aa823b4977949706a9c91ba81116fe9310e3cbddb9b6c');
  assert.equal(hash(await buildPatternPDF({...base,paperInk:'mono',paperPitchMm:6})),'44e3928531068463ab8aa933e4a28d88d6be30367dd76322a09eb872f43c8a29');
  assert.deepEqual(await buildPatternPDF({...base,paperFormat:'a4'}),defaultPdf);
  const full=await buildPatternPDF({...base,paperFormat:'letter'});
  assert.doesNotMatch(text(full),/Actual size \/ 100% - check/);
  assert.deepEqual(keys(text(full)),keys(text(defaultPdf)));
  checkLetter(full);
  for(const pitch of [2,2.6,5,6]){
    const exact=await buildPatternPDF({...base,paperFormat:'letter',paperPitchMm:pitch,paperInk:'mono'});
    const [cover,...boards]=checkLetter(exact);
    assert.equal(boards.length,4);
    assert.match(cover,/Scale check: both bars must measure 50 mm/);
    assert.deepEqual(keys(text(exact)),keys(text(defaultPdf)));
    for(const page of boards){
      const width=/1\.2 w [\d.]+ [\d.]+ ([\d.]+) ([\d.]+) re S/.exec(page)?.slice(1).map(Number);
      const b=Math.round(width[0]/(pitch*72/25.4));
      assert.ok([19,29].includes(b)&&Math.abs(width[0]-b*pitch*72/25.4)<=.006);
      const ribbon=/0\.20 G 0\.80 w ([\d.]+) 36 m ([\d.]+) 36 l S/.exec(page)?.slice(1).map(Number);
      assert.ok(ribbon&&Math.abs(ribbon[1]-ribbon[0]-50*72/25.4)<=.001);
    }
  }
  const many=Array.from({length:300},(_,i)=>({code:'MARD '+(i+1),hex:'#eee'}));
  const crowded=await buildPatternPDF({...base,palette:many,paperFormat:'letter',paperPitchMm:6,
    gridW:29,gridH:29,data:Int32Array.from({length:841},(_,i)=>i%many.length)});
  const pages=checkLetter(crowded);
  assert.ok(pages.some(p=>p.includes('BOARD 1/1 - LEGEND \\(continued\\)')));
  assert.equal(pages.filter(p=>p.includes('check this bar is 50 mm')).length,1,'a ruler belongs on a board, not on legend-only continuation pages');
  const legendCodes=pages.flatMap(p=>[...p.matchAll(/ MARD (\d+) x \d+\)/g)].map(m=>+m[1]));
  assert.equal(new Set(legendCodes).size,300,'no clippings or renumbering at crowded physical size');
  await assert.rejects(buildPatternPDF({...base,paperFormat:'ledger'}),/unsupported paper format/);
  console.log('Letter paper: actual media boxes, four exact scale pitches, 50 mm checks, full crowded legends, A4 bytes pinned to the previous release.');
}
main().catch(e=>{console.error(e);process.exitCode=1});
