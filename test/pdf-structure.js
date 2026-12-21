'use strict';
/* Inspect Beadify's own unencrypted PDFs: xref -> Pages -> Contents, rather
   than treating every font or metadata stream as a printed page. */
const assert=require('node:assert/strict');
const {inflateSync}=require('node:zlib');
function pdfPageStreams(input){
  const bytes=Buffer.from(input),file=bytes.toString('latin1');
  const start=Number(/startxref\n(\d+)\n%%EOF\n$/.exec(file)?.[1]);
  assert.ok(Number.isInteger(start)&&start>0,'xref position');
  const head=/^xref\n0 (\d+)\n/.exec(file.slice(start));
  assert.ok(head,'xref header');
  const count=+head[1],offsets=Array.from({length:count},(_,i)=>{
    const at=start+head[0].length+i*20;
    const n=Number(file.slice(at,at+10));
    if(i)assert.equal(file.slice(n,n+String(i).length+6),i+' 0 obj','xref lands on object '+i);
    return n;
  });
  const obj=id=>{
    assert.ok(id>0&&id<count,'object ID '+id);
    return file.slice(offsets[id],offsets[id+1]??start);
  };
  const refs=/\/Kids \[([^\]]*)\]/.exec(obj(2));
  assert.ok(refs,'Page tree');
  return Array.from(refs[1].matchAll(/(\d+) 0 R/g),m=>Number(m[1])).map(id=>{
    const streamId=Number(/\/Contents (\d+) 0 R/.exec(obj(id))?.[1]);
    const inPdf=obj(streamId),head=/\/Length (\d+)[^\n]*\nstream\n/.exec(inPdf);
    assert.ok(head,'page stream Length');
    const from=offsets[streamId]+head.index+head[0].length,n=Number(head[1]);
    assert.equal(file.slice(from+n,from+n+11),'\nendstream\n','exact content byte count');
    const body=bytes.subarray(from,from+n);
    return (/\/FlateDecode/.test(head[0])?inflateSync(body):body).toString('ascii');
  });
}
module.exports={pdfPageStreams};
