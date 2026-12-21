'use strict';
const assert=require('node:assert/strict');
const {buildPatternPDF,singlePhysicalSheetAvailable}=require('../public/js/pdfwriter.js');
const data=new Int32Array(48*48).map((_,i)=>i%9===0?-1:i%2);
const palette=[{code:'MARD A1',hex:'#f5cd1d'},{code:'MARD H7',hex:'#272a2b'}];
const payload={name:'paper test',gridW:48,gridH:48,data,palette,deflate:null};
const compact=bytes=>Buffer.from(bytes).toString('latin1');
async function main(){
  const color=compact(await buildPatternPDF(payload));
  const mono=compact(await buildPatternPDF({...payload,paperInk:'mono'}));
  const filledKeys=t=>[...t.matchAll(/ Tm \((\d+)\) Tj/g)].map(m=>m[1]);
  assert.deepEqual(filledKeys(mono),filledKeys(color),'ink style never changes bead positions or indices');
  assert.equal(filledKeys(mono).length,data.filter(i=>i>=0).length);
  assert.match(mono,/Ink-saving - numbers identify colors/);
  assert.doesNotMatch(mono,/0\.961 0\.804 0\.114 rg/,'color swatches and fills absent in low-ink edition');
  assert.match(color,/0\.961 0\.804 0\.114 rg/);
  assert.match(color,/Tf [\d.]+ [\d.]+ Td \(29\) Tj ET/,'outer local peg coordinates present');
  assert.match(color,/\/Count 5/);
  const pageStreams=t=>[...t.matchAll(/stream\n([\s\S]*?)\nendstream/g)].map(m=>m[1]);
  const footer=/0\.20 G 0\.80 w ([\d.]+) (\d+) m ([\d.]+) (\d+) l S/;
  const proof='Actual size / 100% - check this bar is 50 mm.';
  const checkBoardProof=page=>{
    const bar=footer.exec(page)?.slice(1).map(Number);
    assert.ok(bar&&bar[1]===36&&bar[3]===36&&Math.abs(bar[2]-bar[0]-50*72/25.4)<.001);
    assert.equal(page.split(proof).length,2,'one measured ruler per physical board');
  };
  assert.equal(color.includes(proof)||mono.includes(proof),false,'fitted paper has no scale claim');

  for(const pitch of [2.6,5,6]){
    const grid=compact(await buildPatternPDF({...payload,paperInk:'mono',paperPitchMm:pitch}));
    const ideal=29*pitch*72/25.4;
    const dims=/0\.3 0\.28 0\.26 RG 1\.2 w [\d.]+ [\d.]+ ([\d.]+) ([\d.]+) re S/.exec(grid)?.slice(1).map(Number);
    assert.ok(dims&&dims.every(n=>Math.abs(n-ideal)<.006),'board grid pitch accurate to .006 pt');
    const ruler=/0\.20 G 0\.80 w ([\d.]+) ([\d.]+) m ([\d.]+) ([\d.]+) l ([\d.]+) ([\d.]+) l S/.exec(grid)?.slice(1).map(Number);
    assert.ok(ruler&&Math.abs(ruler[1]-ruler[3]-50*72/25.4)<.001,'50 mm vertical calibration');
    assert.ok(Math.abs(ruler[4]-ruler[2]-50*72/25.4)<.001,'50 mm horizontal calibration');
    assert.match(grid,/Actual size \/ 100%; do not fit/);
    const [cover,...boards]=pageStreams(grid);
    assert.equal(cover.includes(proof),false);
    assert.equal(boards.length,4);
    boards.forEach(checkBoardProof);

    assert.deepEqual(filledKeys(grid),filledKeys(color));
  }

  const maxColors=Array.from({length:300},(_,i)=>({code:'MARD '+(i+1),hex:'#eee'}));
  const crowded=compact(await buildPatternPDF({...payload,gridW:29,gridH:29,
    data:Int32Array.from({length:841},(_,i)=>i%maxColors.length),palette:maxColors,paperPitchMm:6}));
  const bigPages=pageStreams(crowded),heavyBoard=bigPages.find(p=>p.includes('BOARD 1/1 - cols'));
  assert.ok(bigPages.some(p=>p.includes('LEGEND \\(continued\\)')));
  assert.ok(heavyBoard);
  checkBoardProof(heavyBoard);
  assert.equal(bigPages.filter(p=>p.includes(proof)).length,1,'legend-only pages do not claim a board pitch');
  const baselines=[...heavyBoard.matchAll(/Tf [\d.]+ ([\d.]+) Td \(\d+  MARD \d+ x \d+\)/g)].map(m=>Number(m[1]));
  assert.ok(baselines.length&&Math.min(...baselines)>44,'legend entries stay above the 36 pt proof strip');
  const aBoard={...payload,name:'单板打印',gridW:29,gridH:29,data:data.slice(0,841),paperPitchMm:5};
  for(const paperFormat of ['a4','letter'])for(const paperInk of ['mono','color']){
    const options={...aBoard,paperFormat,paperInk};
    assert.equal(singlePhysicalSheetAvailable(options),true);
    const regular=compact(await buildPatternPDF(options));
    const sheet=compact(await buildPatternPDF({...options,singlePhysicalSheet:true}));
    assert.match(regular,/\/Count 2\b/);assert.match(sheet,/\/Count 1\b/);
    assert.match(sheet,/Single-board sheet/);
    assert.match(sheet,/50 mm vertical/);
    assert.deepEqual(filledKeys(sheet),filledKeys(regular));
  }
  // A requested but unsupported compact edition cannot drop the cover or
  // the global legend, including one selected tile of a bigger edition.
  const noCompact=[
    {...aBoard,paperPitchMm:null},{...aBoard,boardSubset:[1]},{...aBoard,omitEmptyBoards:true},
    {...aBoard,data:new Int32Array(841).fill(-1)},
    {...aBoard,palette:[{...palette[0],code:'M'.repeat(150)},palette[1]]},
    {...payload,paperPitchMm:5},{...payload,paperPitchMm:5,boardSubset:[1]},
    {...aBoard,paperPitchMm:6,data:Int32Array.from({length:841},(_,i)=>i%300),palette:maxColors}
  ];
  for(const options of noCompact){
    assert.equal(singlePhysicalSheetAvailable(options),false);
    assert.deepEqual(await buildPatternPDF({...options,singlePhysicalSheet:true}),await buildPatternPDF(options));
  }
  assert.equal(singlePhysicalSheetAvailable({...aBoard,paperPitchMm:7}),false);
  assert.equal(singlePhysicalSheetAvailable({...aBoard,data:[0]}),false);
  assert.equal(singlePhysicalSheetAvailable(null),false);
  await assert.rejects(buildPatternPDF({...payload,paperPitchMm:7}),/supported 2/);
  await assert.rejects(buildPatternPDF({...payload,boardSize:48,paperPitchMm:6}),/will not fit/);
  console.log('precision paper: 2.6/5/6 mm vector pitch, orthogonal and per-board 50 mm rulers, identical color indices, low-ink positive control, and one-sheet eligibility/fallback exactness.');
}
main();
