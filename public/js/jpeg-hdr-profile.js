/* A local color notice only: never mutates JPEG bytes or chooses a decoder. */
const ICC_SIGNATURE=[73,67,67,95,80,82,79,70,73,76,69,0];
export const MAX_JPEG_PROFILE_HEADER=64*1024;

function hdrIcc(view){
  const n=view.byteLength;
  if(n<132||view.getUint32(0)!==n||view.getUint32(16)!==0x52474220||view.getUint32(36)!==0x61637370)return false;
  const tags=view.getUint32(128),tableEnd=132+12*tags;
  if(tags>256||tableEnd>n)return false;
  let found=0,transfer=0;
  for(let i=132;i<tableEnd;i+=12){
    if(view.getUint32(i)!==0x63696370)continue;
    const off=view.getUint32(i+4),size=view.getUint32(i+8);
    if(found++||size!==12||off<tableEnd||off%4||off+size>n||view.getUint32(off)!==0x63696370||
      view.getUint32(off+4)!==0||view.getUint8(off+11)>1)return false;
    transfer=view.getUint8(off+9);
  }
  return transfer===16||transfer===18;
}

export async function hasHdrJpegProfile(blob){
  if(!blob||blob.size<4)return false;
  const data=new Uint8Array(await blob.slice(0,MAX_JPEG_PROFILE_HEADER).arrayBuffer());
  if(data[0]!==0xff||data[1]!==0xd8)return false;
  let start=2,seen=0,hdr=false;
  for(let count=0;count<160&&start+1<data.length;count++){
    if(data[start++]!==0xff)return false;
    while(data[start]===0xff)start++;
    const marker=data[start++];
    if(start+2>data.length||marker===0xd9||marker===0xd8||!marker)return false;
    const length=data[start]*256+data[start+1],end=start+length;
    if(length<2||end>data.length)return false;
    if(marker===0xda)return seen===1&&hdr;
    const p=start+2;
    if(marker===0xe2&&end-p>=ICC_SIGNATURE.length&&ICC_SIGNATURE.every((v,i)=>data[p+i]===v)){
      const at=p+ICC_SIGNATURE.length;
      if(seen++||end-at<2||data[at]!==1||data[at+1]!==1)return false;
      hdr=hdrIcc(new DataView(data.buffer,data.byteOffset+at+2,end-at-2));
    }
    start=end;
  }
  return false;
}
