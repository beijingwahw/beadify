/* Preserve the actual static image defined by a valid separate-poster APNG.
   The browser continues to decode the ordinary PNG; never decode an animation,
   unpack pixels, or read/comment-strip the source wholesale in this helper. */
export const PNG_POSTER_HEADER_LIMIT=256*1024;
const SIGNATURE=[137,80,78,71,13,10,26,10],WINDOW=1024,CHUNKS=4096;

// Only small fixed-size control chunks are validated here. The native PNG
// reader still checks the headers/IDAT of the poster and all retained content.
function checkControl(view,dataLength){
  let crc=-1;
  for(let i=0;i<dataLength+4;i++){
    crc^=view.getUint8(i);
    for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  return (~crc>>>0)===view.getUint32(dataLength+4);
}

export async function pngDefaultPoster(blob,profile=null){
  if(profile)profile.hdrProfile=false;
  if(!blob||blob.size<33)return null;
  let window=new Uint8Array(0),start=0,read=0;
  async function view(pos,n){
    if(pos<0||n>blob.size-pos)return null;
    if(pos<start||pos+n>start+window.length){
      const size=Math.min(WINDOW,blob.size-pos);
      if(read+size>PNG_POSTER_HEADER_LIMIT)return null;
      window=new Uint8Array(await blob.slice(pos,pos+size).arrayBuffer());
      if(window.length!==size)return null;
      start=pos;read+=size;
    }
    return new DataView(window.buffer,window.byteOffset+pos-start,n);
  }
  const signature=await view(0,8);
  if(!signature||SIGNATURE.some((v,i)=>signature.getUint8(i)!==v))return null;
  const excluded=[];
  const skip=(from,to)=>{
    const last=excluded[excluded.length-1];
    if(last&&last[1]===from)last[1]=to;
    else excluded.push([from,to]);
  };
  let offset=8,width=0,height=0,seenImage=false,endedImage=false,expected=0,frames=0,seq=0,hasData=false;
  let hdrHeader=null,profileSeen=false,profileOK=false,paletteSeen=false;
  // The optional notice may only look at bytes already in the APNG header
  // window. An uninspected, split, or ambiguous cue stays unlabeled.
  const inWindow=(pos,n)=>pos>=start&&pos+n<=start+window.length?
    new DataView(window.buffer,window.byteOffset+pos-start,n):null;
  for(let count=0;count<CHUNKS;count++){
    const head=await view(offset,8);if(!head)return null;
    const len=head.getUint32(0),type=String.fromCharCode(head.getUint8(4),head.getUint8(5),head.getUint8(6),head.getUint8(7));
    const end=offset+len+12;if(end>blob.size)return null;
    if(count===0&&(type!=='IHDR'||len!==13)||count>0&&type==='IHDR')return null;
    if(type==='IHDR'){
      const data=await view(offset+8,8);if(!data)return null;
      width=data.getUint32(0);height=data.getUint32(4);
      if(!width||!height||width>0x7fffffff||height>0x7fffffff)return null;
      if(profile)hdrHeader=inWindow(offset+4,21);
    }else if(type==='PLTE'){
      paletteSeen=true;
    }else if(type==='cICP'&&profile){
      if(seenImage||paletteSeen||profileSeen||!hdrHeader||len!==4){profileOK=false;profile.hdrProfile=false}
      else{
        const c=inWindow(offset+4,12);
        // Direct full-range Rec.2100 PQ only. No iCCP inflation, wide-gamut
        // heuristic, or HDR display inference on a photo intake path.
        const h=hdrHeader;
        profileOK=!!c&&c.getUint32(4)===0x09100001&&checkControl(c,4)&&checkControl(h,13)&&h.getUint8(12)===16&&
          (h.getUint8(13)===2||h.getUint8(13)===6)&&h.getUint8(14)===0&&h.getUint8(15)===0&&h.getUint8(16)<=1;
      }
      profileSeen=true;
    }else if(type==='IDAT'){
      if(profile&&!seenImage)profile.hdrProfile=profileOK;
      if(!expected||endedImage)return null;
      seenImage=true;
    }else if(type==='acTL'){
      if(seenImage||expected||len!==8)return null;
      const data=await view(offset+4,16);if(!data||!checkControl(data,8))return null;
      expected=data.getUint32(4);
      if(!expected||expected>CHUNKS)return null;
      skip(offset,end);
    }else if(type==='fcTL'){
      // If the default image is also the first animation frame, leave
      // the original valid image to the browser's native normal path.
      if(!seenImage||!expected||len!==26||frames>=expected||frames&&!hasData)return null;
      const data=await view(offset+4,34);if(!data||!checkControl(data,26)||data.getUint32(4)!==seq++)return null;
      const w=data.getUint32(8),h=data.getUint32(12),x=data.getUint32(16),y=data.getUint32(20);
      if(!w||!h||w>width-x||h>height-y||data.getUint8(28)>2||data.getUint8(29)>1)return null;
      frames++;hasData=false;skip(offset,end);
    }else if(type==='fdAT'){
      if(!frames||len<4)return null;
      const data=await view(offset+8,4);if(!data||data.getUint32(0)!==seq++)return null;
      if(len>4)hasData=true;
      skip(offset,end);
    }else if(type==='IEND'){
      if(!seenImage||!frames||len!==0||end!==blob.size||frames!==expected||!hasData)return null;
      const parts=[];let from=0;
      for(const [a,b] of excluded){if(from<a)parts.push(blob.slice(from,a));from=b}
      if(from<end)parts.push(blob.slice(from,end));
      return new Blob(parts,{type:'image/png'});
    }
    if(type!=='IDAT'&&seenImage)endedImage=true;
    offset=end;
  }
  return null;
}
