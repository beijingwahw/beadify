'use strict';
const assert=require('node:assert/strict');
const {Blob}=require('node:buffer');
const {deflateSync,crc32}=require('node:zlib');
const {pngDefaultPoster,PNG_POSTER_HEADER_LIMIT}=require('../public/js/png-default-poster.js');
const magic=Buffer.from([137,80,78,71,13,10,26,10]);
function chunk(type,bytes=Buffer.alloc(0)){
  const head=Buffer.alloc(8),tail=Buffer.alloc(4);
  head.writeUInt32BE(bytes.length);head.write(type,4);tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4),bytes])));
  return Buffer.concat([head,bytes,tail]);
}
const f32=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;};
const ihdr=chunk('IHDR',Buffer.concat([f32(1),f32(1),Buffer.from([8,6,0,0,0])]));
const srgb=chunk('sRGB',Buffer.from([0]));
const actl=chunk('acTL',Buffer.concat([f32(1),f32(0)]));
const fctl=(n,w=1,x=0,dispose=0,blend=0)=>chunk('fcTL',Buffer.concat([f32(n),f32(w),f32(1),f32(x),f32(0),Buffer.from([0,1,0,20,dispose,blend])]));
const badCrc=bytes=>{const corrupt=Buffer.from(bytes);corrupt[corrupt.length-1]^=1;return corrupt;};
const rest=chunk('tEXt',Buffer.from('Description\0retain this after IDAT'));
const base=deflateSync(Buffer.from([0,224,66,4,255])),frame=deflateSync(Buffer.from([0,1,145,8,255]));
const idat1=chunk('IDAT',base.subarray(0,6)),idat2=chunk('IDAT',base.subarray(6));
const fdat1=chunk('fdAT',Buffer.concat([f32(1),frame.subarray(0,6)]));
const fdat2=chunk('fdAT',Buffer.concat([f32(2),frame.subarray(6)]));
const iend=chunk('IEND');
const blob=parts=>new Blob(parts,{type:'image/png'});
async function main(){
 const still=[magic,ihdr,srgb,idat1,idat2,rest,iend],poster=await pngDefaultPoster(blob([magic,ihdr,srgb,actl,idat1,idat2,fctl(0),fdat1,fdat2,rest,iend]));
 assert.equal(poster.type,'image/png');
 assert.deepEqual(Buffer.from(await poster.arrayBuffer()),Buffer.concat(still),'preserve every original static chunk, including color and post-IDAT metadata');
 assert.equal(await pngDefaultPoster(blob(still)),null,'ordinary PNG input is untouched');
 assert.equal(await pngDefaultPoster(blob([magic,ihdr,srgb,actl,fctl(0),idat1,idat2,iend])),null,'default-is-first APNG stays in native path');
 assert.equal(await pngDefaultPoster(blob([magic,ihdr,actl,idat1,fctl(0),fdat2,iend])),null,'missing animation sequence step does not transform input');
 for(const [ctl,frame,label] of [[badCrc(actl),fctl(0),'animation CRC'],[actl,badCrc(fctl(0)),'frame CRC'],[actl,fctl(0,0),'zero width'],[actl,fctl(0,2),'oversized width'],[actl,fctl(0,1,1),'bad offset'],[actl,fctl(0,1,0,3),'unknown disposal'],[actl,fctl(0,1,0,0,2),'unknown blend']]){
   assert.equal(await pngDefaultPoster(blob([magic,ihdr,ctl,idat1,idat2,frame,fdat1,fdat2,iend])),null,label+' stays on native path');
 }
 assert.equal(await pngDefaultPoster(blob([magic,ihdr,actl,idat1,fctl(0),fdat1])),null,'truncated input stays a native file');
 assert.equal(await pngDefaultPoster(blob([magic,ihdr,actl,idat1,fctl(0),fdat1,idat2,iend])),null,'noncontiguous poster data is not handled as a verified case');
 assert.equal(await pngDefaultPoster(blob([magic,ihdr,actl,idat1,fctl(0),fdat1,iend,Buffer.from([0])])),null);
 assert.equal(await pngDefaultPoster(blob([Buffer.from('not another image')])),null);
 // Real metadata or PNG chunks can be very large. Scan only their headers
 // and keep the bytes as Blob slices for native decoding.
 let read=0;
 class Track extends Blob {
   slice(...args){
     const part=super.slice(...args),raw=part.arrayBuffer.bind(part);
     part.arrayBuffer=async()=>{read+=part.size;return raw();};
     return part;
   }
 }
 const metadata=chunk('tEXt',Buffer.concat([Buffer.from('Comment\0'),Buffer.alloc(2*1024*1024,65)]));
 const heavy=new Track([magic,ihdr,metadata,actl,idat1,idat2,fctl(0),fdat1,fdat2,iend]);
 const heavyResult=await pngDefaultPoster(heavy);
 const expected=Buffer.concat([magic,ihdr,metadata,idat1,idat2,iend]);
 assert.ok(read<4096,'small reads even at multi-megabyte metadata size');
 assert.ok(read<=PNG_POSTER_HEADER_LIMIT);assert.deepEqual(Buffer.from(await heavyResult.arrayBuffer()),expected);
 // Exact scope: direct standard PQ on a supported RGB/RGBA16 header.
 // Checking it cannot cause even one extra header-arrayBuffer read.
 const ihdr16=chunk('IHDR',Buffer.concat([f32(1),f32(1),Buffer.from([16,6,0,0,0])]));
 const pq=chunk('cICP',Buffer.from([9,16,0,1]));
 const plain16=chunk('IDAT',deflateSync(Buffer.from([0,224,66,4,255,0,0,255,255])));
 const hdrStill=[magic,ihdr16,pq,plain16,iend];
 const hdrMotion=[magic,ihdr16,pq,actl,plain16,fctl(0),fdat1,fdat2,iend];
 const probe=async parts=>{
  let bytes=0;
  class Measured extends Blob {
   slice(...args){
    const section=super.slice(...args),real=section.arrayBuffer.bind(section);
    section.arrayBuffer=()=>{bytes+=section.size;return real()};
    return section;
   }
  }
  const src=new Measured(parts,{type:'image/png'}),before=await pngDefaultPoster(src),oldReads=bytes;
  const info={hdrProfile:true};bytes=0;
  const after=await pngDefaultPoster(src,info);
  assert.equal(bytes,oldReads,'profile does not cause a new read or change the bounded walk');
  assert.equal(!!before,!!after);
  if(after)assert.deepEqual(Buffer.from(await after.arrayBuffer()),Buffer.from(await before.arrayBuffer()));
  return {info,after};
 };
 assert.equal((await probe(hdrStill)).info.hdrProfile,true);
 const actual=await probe(hdrMotion);assert.equal(actual.info.hdrProfile,true);
 assert.deepEqual(Buffer.from(await actual.after.arrayBuffer()),Buffer.concat(hdrStill));
 const wrong=[
  [magic,ihdr,pq,idat1,idat2,iend],
  [magic,ihdr16,chunk('cICP',Buffer.from([1,13,0,1])),plain16,iend],
  [magic,ihdr16,chunk('cICP',Buffer.from([12,13,0,1])),plain16,iend],
  [magic,ihdr16,chunk('cICP',Buffer.from([9,18,0,1])),plain16,iend],
  [magic,ihdr16,chunk('cICP',Buffer.from([9,16,0,0])),plain16,iend],
  [magic,ihdr16,chunk('cICP',Buffer.from([9,16,0])),plain16,iend],
  [magic,ihdr16,badCrc(pq),plain16,iend],
  [magic,ihdr16,pq,pq,plain16,iend],
  [magic,ihdr16,chunk('PLTE',Buffer.from([96,0,0])),pq,plain16,iend],
  [magic,badCrc(ihdr16),pq,plain16,iend],
  [magic,ihdr16,chunk('tEXt',Buffer.alloc(967)),pq,plain16,iend],
  [magic,ihdr16,metadata,pq,pq,plain16,iend],
  [magic,ihdr16,pq,actl,fctl(0),plain16,iend]
 ];
 for(const candidate of wrong)assert.equal((await probe(candidate)).info.hdrProfile,false,'invalid, clipped, or outside independently verified format remains unlabeled');
 console.log('PNG poster: exact default, original color chunks, positive PQ only, and no added header reads.');
}
main().catch(e=>{console.error(e);process.exitCode=1});
