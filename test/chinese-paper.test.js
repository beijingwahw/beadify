'use strict';
const assert=require('node:assert/strict');
const {buildPatternPDF}=require('../public/js/pdfwriter');
const {pdfPageStreams}=require('./pdf-structure.js');
const {guideCopySc,guideGlyphsSc}=require('../public/js/paper-guide-sc.js');
const gridW=48,gridH=48,palette=[{code:'E01',hex:'#efe8de'},{code:'F13',hex:'#634622'},{code:'H99',hex:'#213154'}];
const data=Int32Array.from({length:gridW*gridH},(_,i)=>i%7?i%3:-1);
const names=new Map(guideGlyphsSc.map(([ch],i)=>[(i+1).toString(16).toUpperCase().padStart(2,'0'),ch]));
const guideLines=page=>Array.from(page.matchAll(/\/F2 [^\n]+ <([A-F\d]+)> Tj ET/g),m=>m[1].match(/../g).map(k=>names.get(k)).join(''));
const bodyOnly=page=>page.split('\n').filter(line=>!line.includes('/F2')&&!line.includes('Td (Beadify')).join('\n');
async function run(){
  const name='黄昏花园 🌼.jpg',titleHex='FEFF'+name.split('').map(c=>c.charCodeAt(0).toString(16).toUpperCase().padStart(4,'0')).join('');
  const o={name,gridW,gridH,data,palette};
  for(const [format,ink,pitch] of [['a4','color',null],['a4','mono',2.6],['letter','mono',6]]){
    const paper={...o,paperFormat:format,paperInk:ink,paperPitchMm:pitch};
    for(const boardSubset of [undefined,[1,4]]){
      const spec={...paper,boardSubset};
      const original=await buildPatternPDF(spec),improved=Buffer.from(await buildPatternPDF({...spec,paperLanguage:'zh-CN'}));
      const raw=improved.toString('latin1'),pages=pdfPageStreams(improved);
      assert.ok(raw.includes('/Subtype /Type3'));
      assert.ok(raw.includes('/ToUnicode '));
      assert.ok(raw.includes('/Title <'+titleHex+'>'));
      assert.ok(improved.length-original.length<40000,'one embedded subset is small even when several pages reuse the text');
      assert.deepEqual(pages.map(bodyOnly),pdfPageStreams(original).map(bodyOnly),'numbered labels, grids, legends, printable scale and fill geometry remain exactly the same');
      assert.deepEqual(guideLines(pages[0]),[
        guideCopySc.title,boardSubset?guideCopySc.replacement:guideCopySc.lookup,
        ...(pitch!==null?[guideCopySc.pitch,guideCopySc.scale]:[]),guideCopySc.map,
      ]);
      assert.ok(pages.slice(1).every(p=>guideLines(p).length===1));
    }
  }
  // Crowded material charts get actual continuation pages, not clipped
  // ninth rows or font streams mistaken for the remaining legend.
  const many=Array.from({length:300},(_,i)=>({code:'C'+i,hex:'#afa59d'}));
  const dense=await buildPatternPDF({name:'色卡',gridW:29,gridH:29,data:Int32Array.from({length:29*29},(_,i)=>i%300),
    palette:many,paperLanguage:'zh-CN',paperFormat:'letter',paperPitchMm:6});
  assert.ok(pdfPageStreams(dense).some(p=>guideLines(p).includes(guideCopySc.continued)));
  console.log('Chinese PDF: searchable embedded fixed vectors and full Unicode title; exact page geometry, chip numbers, legend and ruler over A4, Letter and replacements.');
}
run().catch(e=>{console.error(e);process.exitCode=1});
