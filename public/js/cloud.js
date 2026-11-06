/* Beadify · cloud module: save / share / gallery / URL-load
   Pattern encoding, versioned:
   - legacy: 1 byte per cell (idx 0-253, 255 = transparent), plain base64.
   - v2:     2 bytes per cell little-endian (idx 0-65534, 65535 = transparent), 'v2:' + base64.
     Required for palettes with more than 254 colors (e.g. 优肯 408 色).
   decode() auto-detects both formats. ES module (page + node tests). */
export const Cloud = (function(){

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

  // every call is bounded: a stalled network (captive portal, dead NAT, a
  // hung service worker) must never leave the UI awaiting forever. 15s
  // covers the slowest legitimate save on a bad mobile link. Callers can
  // override per-call via opts.timeoutMs or take full control with opts.signal.
  const API_TIMEOUT_MS=15000;
  async function api(path, opts){
    const o=opts||{};
    // the signal must NEVER be undefined: engines without AbortSignal.timeout
    // (Safari < 16) used to fall through to a fetch that could hang forever.
    // Manual AbortController + timer fallback; abort() carries a TimeoutError
    // DOMException so callers see the same e.name the native path rejects with.
    // OLD engines ignore abort(reason) entirely (their fetch rejects with a
    // generic AbortError), so the catch below reclassifies OUR deadline's
    // AbortError as TimeoutError — otherwise the UI showed 网络请求已取消
    // (user-cancel copy) for what is factually a timeout.
    let signal=o.signal;
    let timer=null;
    let deadlineFired=false; // true once OUR manual fallback timer fired
    if(!signal){
      const ms=o.timeoutMs||API_TIMEOUT_MS;
      if(typeof AbortSignal!=='undefined'&&AbortSignal.timeout){
        signal=AbortSignal.timeout(ms);
      }else if(typeof AbortController!=='undefined'){
        const ac=new AbortController();
        timer=setTimeout(()=>{
          deadlineFired=true;
          try{ac.abort(new DOMException('signal timed out','TimeoutError'))}
          catch(e){ac.abort()} // pre-abort(reason) engines
        },ms);
        signal=ac.signal;
      }
    }
    try{
      const r=await fetch(path,Object.assign({},o,{signal}));
      const ct=r.headers.get('content-type')||'';
      const body=ct.includes('json')?await r.json():await r.text();
      if(!r.ok)throw Object.assign(new Error(body?.error||'request failed'),{status:r.status,body});
      return body;
    }catch(e){
      if(deadlineFired&&e&&e.name==='AbortError'){
        // the manual deadline fired and the engine downgraded the reason to a
        // plain AbortError — restore the native-path semantics (TimeoutError)
        throw new DOMException('signal timed out','TimeoutError');
      }
      throw e;
    }finally{
      if(timer!==null)clearTimeout(timer);
    }
  }

  // delete tokens: returned once at save time, stored locally so the owner can
  // delete their own patterns (the server refuses DELETE without one).
  // localStorage is primary; getToken() lets callers chain a fallback source
  // (the IndexedDB token vault in localdb.js) before giving up
  const TOKEN_KEY='beadify:delTokens:v1';
  const TOKEN_MAX=200; // bounded: a gallery lifetime of saves must not grow this forever
  function tokenStore(){try{return JSON.parse(localStorage.getItem(TOKEN_KEY)||'{}')}catch(e){return{}}}
  function saveToken(id,token){
    if(!id||!token)return;
    const s=tokenStore();
    // LRU by insertion order: a re-save refreshes the key by delete+set —
    // plain re-assignment kept the ORIGINAL insertion position, so the
    // oldest-first eviction below could evict a just-re-saved token
    if(s[id]!==undefined)delete s[id];
    s[id]=token;
    const keys=Object.keys(s);
    if(keys.length>TOKEN_MAX){for(const k of keys.slice(0,keys.length-TOKEN_MAX))delete s[k]}
    try{localStorage.setItem(TOKEN_KEY,JSON.stringify(s))}catch(e){}
  }
  function getToken(id){return tokenStore()[id]||null}
  // the pattern is gone — its token is dead weight on both storage tiers
  function dropToken(id){
    if(!id)return;
    const s=tokenStore();
    if(s[id]===undefined)return;
    delete s[id];
    try{localStorage.setItem(TOKEN_KEY,JSON.stringify(s))}catch(e){}
  }

  function save(name, payload){ // payload: {gridW,gridH,mode,data,palette,thumb}
    return api('/api/patterns',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name,...payload})})
      .then(r=>{saveToken(r.id,r.delToken);return r});
  }
  function load(id){return api('/api/patterns/'+encodeURIComponent(id))}
  // cursor-based pagination: {patterns, next} — next is the composite
  // "<id>@<created_at>" cursor (CURSOR_RE in server.js); pass it back verbatim
  function list(cursor){
    const q=cursor?('?cursor='+encodeURIComponent(cursor)):'';
    return api('/api/patterns'+q).then(r=>({patterns:r.patterns||[],next:r.next||null}));
  }
  // token: explicit credential (vault-rescued) wins over the localStorage copy
  function remove(id,token){
    const headers={};const t=token||tokenStore()[id];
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

  return {encode,decode,save,load,list,remove,getToken,dropToken,saveToken,makeThumb,palettePayload,sharedId,api};
})();
