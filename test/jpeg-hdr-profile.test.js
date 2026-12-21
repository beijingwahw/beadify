'use strict';
const assert=require('node:assert/strict');
const {Blob}=require('node:buffer');
const {hasHdrJpegProfile,MAX_JPEG_PROFILE_HEADER}=require('../public/js/jpeg-hdr-profile.js');
function entry(transfer,options={}){
 const {profileRGB=true,badReserved=false,badType=false,badLength=false,badOffset=false,ignoredRange=false}=options;
 const b=Buffer.alloc(156);
 b.writeUInt32BE(badLength?149:b.length,0);b.write(profileRGB?'RGB ':'CMYK',16);b.write('acsp',36);
 b.writeUInt32BE(1,128);b.write('cicp',132);b.writeUInt32BE(badOffset?125:144,136);b.writeUInt32BE(12,140);
 b.write(badType?'text':'cicp',144);if(badReserved)b[149]=1;
 b[152]=9;b[153]=transfer;b[154]=0;b[155]=ignoredRange?2:1;
 return b;
}
function segment(marker,payload){const b=Buffer.alloc(4);b[0]=255;b[1]=marker;b.writeUInt16BE(payload.length+2,2);return Buffer.concat([b,payload]);}
const envelope=(b,n=1,count=1)=>segment(0xe2,Buffer.concat([Buffer.from('ICC_PROFILE\0'),Buffer.from([n,count]),b]));
const jpeg=parts=>new Blob([Buffer.from([255,216]),...parts,Buffer.from([255,218,0,2,255,217])]);
async function main(){
 assert.equal(await hasHdrJpegProfile(jpeg([envelope(entry(16))])),true);
 assert.equal(await hasHdrJpegProfile(jpeg([envelope(entry(18))])),true);
 for(const [description,value] of [
   ['SDR transfer',jpeg([envelope(entry(13))])],
   ['no ICC',jpeg([])],
   ['HDR text in a comment',jpeg([segment(0xfe,Buffer.from('HDR PQ Rec.2100 ICC_PROFILE\0'))])],
   ['other input space',jpeg([envelope(entry(16,{profileRGB:false}))])],
   ['bad profile length',jpeg([envelope(entry(16,{badLength:true}))])],
   ['bad tag offset',jpeg([envelope(entry(16,{badOffset:true}))])],
   ['bad tag record',jpeg([envelope(entry(16,{badType:true}))])],
   ['bad reserved tag contents',jpeg([envelope(entry(16,{badReserved:true}))])],
   ['bad range code',jpeg([envelope(entry(16,{ignoredRange:true}))])],
   ['split profile',jpeg([envelope(entry(16),1,2),envelope(entry(16),2,2)])],
   ['competing ICC hints',jpeg([envelope(entry(16)),envelope(entry(13))])],
   ['truncated header',new Blob([Buffer.from([255,216]),envelope(entry(16))])],
   ['different signature',new Blob([Buffer.from('HDR: PQ')])],
 ])assert.equal(await hasHdrJpegProfile(value),false,description);
 let read=0;
 const padding=segment(0xe1,Buffer.alloc(50000));
 const big=jpeg([padding,padding,envelope(entry(16))]);
 const track={size:big.size,slice(start,end){read=end-start;return big.slice(start,end);}};
 assert.equal(await hasHdrJpegProfile(track),false,'do not scan large JPEG data to label unsupported profiles');
 assert.equal(read,MAX_JPEG_PROFILE_HEADER);
 console.log('HDR JPEG: only recognized single-profile primary CICP PQ/HLG signaling; bounded and no image decoding.');
}
main().catch(err=>{console.error(err);process.exitCode=1});
