/* Beadify · cloud module: save / share / gallery / URL-load
   Pattern encoding, versioned:
   - legacy: 1 byte per cell (idx 0-253, 255 = transparent), plain base64.
   - v2:     2 bytes per cell little-endian (idx 0-65534, 65535 = transparent), 'v2:' + base64.
     Required for palettes with more than 254 colors (e.g. 优肯 408 色).
   decode() auto-detects both formats. */
'use strict';
window.Cloud = (function(){
  const B64 = btoa.bind(window);

  function bytesToB64(u){
    let bin='';const CH=0x8000;
    for(let i=0;i<u.length;i+=CH)bin+=String.fromCharCode.apply(null,u.subarray(i,i+CH));
    return btoa(bin);
  }

  function encode(indices){ // Int32Array -> base64 string (auto-selects v1/v2)
    let max=0;
    for(let i=0;i<indices.length;i++){if(indices[i]>max)max=indices[i]}
    if(max<=253){
      const u=new Uint8Array(indices.length);
      for(let i=0;i<indices.length;i++){const v=indices[i];u[i]=v<0?255:v}
      return bytesToB64(u);
    }
    const u=new Uint8Array(indices.length*2);
    for(let i=0;i<indices.length;i++){const v=indices[i]<0?65535:indices[i];u[i*2]=v&255;u[i*2+1]=(v>>8)&255}
    return 'v2:'+bytesToB64(u);
  }
  function decode(b64, len){ // base64 -> Int32Array (auto-detects v1/v2)
    if(typeof b64!=='string')throw new Error('corrupt pattern data');
    if(b64.slice(0,3)==='v2:'){
      const bin=atob(b64.slice(3));
      if(bin.length!==len*2)throw new Error('corrupt pattern data');
      const out=new Int32Array(len);
      for(let i=0;i<len;i++){const v=bin.charCodeAt(i*2)|(bin.charCodeAt(i*2+1)<<8);out[i]=v===65535?-1:v}
      return out;
    }
    const bin=atob(b64);
    if(bin.length!==len)throw new Error('corrupt pattern data');
    const out=new Int32Array(len);
    for(let i=0;i<len;i++){const v=bin.charCodeAt(i);out[i]=v===255?-1:v}
    return out;
  }

  async function api(path, opts){
    const r=await fetch(path, opts||{});
    const ct=r.headers.get('content-type')||'';
    const body=ct.includes('json')?await r.json():await r.text();
    if(!r.ok)throw Object.assign(new Error(body?.error||'request failed'),{status:r.status,body});
    return body;
  }

  // delete tokens: returned once at save time, stored locally so the owner can
  // delete their own patterns (the server refuses DELETE without one)
  const TOKEN_KEY='beadify:delTokens:v1';
  function tokenStore(){try{return JSON.parse(localStorage.getItem(TOKEN_KEY)||'{}')}catch(e){return{}}}
  function saveToken(id,token){if(!id||!token)return;const s=tokenStore();s[id]=token;try{localStorage.setItem(TOKEN_KEY,JSON.stringify(s))}catch(e){}}

  function save(name, payload){ // payload: {gridW,gridH,mode,data,palette,thumb}
    return api('/api/patterns',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name,...payload})})
      .then(r=>{saveToken(r.id,r.delToken);return r});
  }
  function load(id){return api('/api/patterns/'+encodeURIComponent(id))}
  // cursor-based pagination: {patterns, next} where next is a created_at cursor
  function list(cursor){
    const q=cursor?('?cursor='+encodeURIComponent(cursor)):'';
    return api('/api/patterns'+q).then(r=>({patterns:r.patterns||[],next:r.next||null}));
  }
  function remove(id){
    const headers={};const t=tokenStore()[id];
    if(t)headers['x-delete-token']=t;
    return api('/api/patterns/'+encodeURIComponent(id),{method:'DELETE',headers});
  }

  // build a small thumbnail data URL from the source canvas (for gallery cards)
  function makeThumb(srcCanvas, max){
    max=max||160;const s=Math.min(max/srcCanvas.width,max/srcCanvas.height)||1;
    const w=Math.max(1,Math.round(srcCanvas.width*s)),h=Math.max(1,Math.round(srcCanvas.height*s));
    const c=document.createElement('canvas');c.width=w;c.height=h;
    const ctx=c.getContext('2d');ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='medium';
    ctx.drawImage(srcCanvas,0,0,w,h);
    try{return c.toDataURL('image/png')}catch(e){return null}
  }

  // palette counts payload (for CSV-like storage)
  function palettePayload(counts, PAL){
    return counts.map(([idx,cnt])=>({idx,name:PAL[idx].name,code:PAL[idx].code,hex:PAL[idx].hex,count:cnt}));
  }

  // read ?p=ID from URL
  function sharedId(){const p=new URLSearchParams(location.search);return p.get('p')}

  return {encode,decode,save,load,list,remove,makeThumb,palettePayload,sharedId,api};
})();
