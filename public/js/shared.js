/* Beadify · cross-module utilities
   Storage access and CSV/blob downloads used by every app mixin. ES module. */
export const BeadifyUtil=(function(){
  // localStorage read without throwing; null when absent or unparseable
  function safeGetJSON(key){
    try{return JSON.parse(localStorage.getItem(key)||'null')}catch(e){return null}
  }
  // localStorage write without throwing (private mode / quota)
  function safeSetJSON(key,val){
    try{localStorage.setItem(key,JSON.stringify(val))}catch(e){}
  }
  // blob download via anchor click + deferred revoke. The anchor rides in
  // the document for the click (the portable pattern — detached clicks work
  // in evergreen browsers but have a long tail of quirks), and the revoke is
  // deferred far enough for browsers that stage large downloads (multi-MB
  // PDFs) asynchronously after click — the old fixed 1s raced them
  function downloadBlob(filename,blob){
    const a=document.createElement('a');
    a.href=URL.createObjectURL(blob);a.download=filename;
    document.body.appendChild(a);
    try{a.click()}finally{if(a.parentNode)a.parentNode.removeChild(a)}
    setTimeout(()=>URL.revokeObjectURL(a.href),10000);
  }
  // CSV download via blob URL
  function downloadCsv(filename,content,utf8Bom){
    downloadBlob(filename,new Blob([(utf8Bom?'\ufeff':'')+content],{type:'text/csv;charset=utf-8'}));
  }
  // small preview data-URL from a (possibly huge) canvas: drawing into a
  // bounded thumbnail first keeps the PNG encode small — toDataURL on a full
  // 4096² upload/crop canvas encodes millions of pixels synchronously on the
  // main thread (multi-second freeze), and the preview only shows ~300px
  function thumbDataUrl(src,max){
    const w=src.width,h=src.height;
    if(!w||!h)return '';
    const s=Math.min(max/w,max/h,1);
    const dw=Math.max(1,Math.round(w*s)),dh=Math.max(1,Math.round(h*s));
    const c=document.createElement('canvas');c.width=dw;c.height=dh;
    const ctx=c.getContext('2d');
    ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='medium';
    ctx.drawImage(src,0,0,dw,dh);
    return c.toDataURL('image/png');
  }
  return {safeGetJSON,safeSetJSON,downloadCsv,downloadBlob,thumbDataUrl};
})();
