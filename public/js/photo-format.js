/* Signature recovery only for files whose transport omitted the MIME type.
   Do not interpret arbitrary text as image data or load third-party codecs. */
export const PHOTO_HEADER_BYTES=96;
export const normalType=type=>String(type||'').split(';',1)[0].trim().toLowerCase();
export const genericType=type=>!type||type==='application/octet-stream'||type==='binary/octet-stream';
export const heifType=type=>/^image\/hei[cf](?:-sequence)?$/.test(type);
const text=(head,start,n)=>String.fromCharCode(...head.subarray(start,start+n));
// IANA image/jxl: bare codestream or an ISO/IEC 18181-2 signature box.
const JXL_BOX=[0,0,0,12,74,88,76,32,13,10,135,10];
export function photoFormat(head){
  if(head.length>=3&&head[0]===255&&head[1]===216&&head[2]===255)return 'image/jpeg';
  if((head.length>=2&&head[0]===255&&head[1]===10)||
      (head.length>=JXL_BOX.length&&JXL_BOX.every((v,i)=>head[i]===v)))return 'image/jxl';
  if(head.length>=8&&[137,80,78,71,13,10,26,10].every((v,i)=>head[i]===v))return 'image/png';
  if(text(head,0,6)==='GIF87a'||text(head,0,6)==='GIF89a')return 'image/gif';
  if(text(head,0,4)==='RIFF'&&text(head,8,4)==='WEBP')return 'image/webp';
  if(head.length>=16&&text(head,4,4)==='ftyp'){
    const size=new DataView(head.buffer,head.byteOffset,head.byteLength).getUint32(0);
    if(size<16)return null;
    const brands=new Set([text(head,8,4)]);
    for(let i=16;i+4<=Math.min(size,head.length);i+=4)brands.add(text(head,i,4));
    if(brands.has('avif')||brands.has('avis'))return 'image/avif';
    if(brands.has('heic')||brands.has('heix')||brands.has('hevc')||brands.has('hevx'))return 'image/heic';
    if(brands.has('mif1')||brands.has('msf1'))return 'image/heif';
  }
  return null;
}
