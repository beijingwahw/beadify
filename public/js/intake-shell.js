/* This deferred script does not wait for the workbench module graph. The file
   picker remains the sole queue, whether the user chooses, pastes or drops. */
'use strict';
(() => {
  const input=document.getElementById('fileInput');
  if(!input||!window.DataTransfer)return;
  const boot=new AbortController(), opts={signal:boot.signal};
  const editing=e=>!!e.target?.closest?.('input:not(#fileInput),textarea,select,[contenteditable]');
  const dropzone=e=>!!e.target?.closest?.('#canvasArea,#dropzone');
  const photo=f=>f.type.startsWith('image/')||
    ((!f.type||/^(?:application|binary)\/octet-stream$/.test(f.type))&&/\.(?:jpe?g|png|gif|webp|avif|hei[cf])$/i.test(f.name));
  const stage=files=>{
    const f=Array.from(files||[]).find(photo);
    if(!f)return false;
    try{
      const picked=new window.DataTransfer();
      picked.items.add(f);
      input.files=picked.files;
      return input.files?.[0]?.name===f.name;
    }catch(e){return false}
  };
  window.addEventListener('paste',e=>{
    if(!e.defaultPrevented&&!editing(e)&&stage(e.clipboardData?.files))e.preventDefault();
  },opts);
  const hasFiles=e=>Array.from(e.dataTransfer?.types||[]).includes('Files');
  window.addEventListener('dragover',e=>{
    if(!editing(e)&&hasFiles(e)){
      e.preventDefault();
      if(!dropzone(e))e.dataTransfer.dropEffect='none';
    }
  },opts);
  window.addEventListener('drop',e=>{
    if(!e.defaultPrevented&&!editing(e)&&hasFiles(e)){
      e.preventDefault(); // never navigate away to a file
      if(dropzone(e))stage(e.dataTransfer.files);
    }
  },opts);
  window.addEventListener('beadify:intake-ready',()=>boot.abort(),{once:true});
})();
