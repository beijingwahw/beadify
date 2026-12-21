/* Beadify · boot-time extras: Service Worker registration + deferred web
   fonts. Kept as its own module so it stays greppable — and because inline
   scripts are blocked by the strict CSP `script-src 'self'`, which once
   silently killed offline support. */
const FONTS_CSS='css/fonts.css'; // self-hosted (public/fonts/*.woff2 + this sheet): no third-party origin — CN visitors get the real fonts, not system fallbacks. RELATIVE on purpose: every other shell asset resolves relatively, so a sub-path deploy needs no URL rewriting
let fontsLoaded=false;

// 未保存改动的保守探测：画布上有图纸（#canvasWrap 可见）即视为「可能脏」。
// 精确的保存标记（app 实例里的 _savedClean，app.js 的 beforeunload 守卫）
// 在本模块外无法观测——宁可把升级推迟到下次访问，也不冒 reload 丢图纸的
// 风险。这里保持单一判定点，app 侧将来想精修只需替换这一处。
const hasUnsavedWork=()=>{
  const w=document.getElementById('canvasWrap');
  return !!(w&&!w.hidden);
};

export function registerSW(){
  if(!('serviceWorker' in navigator))return;
  let pendingWorker=null; // 有未保存改动时挂起的 waiting worker
  // upgrade application: when a NEW worker takes over this page mid-session,
  // reload exactly once so the user isn't stranded on last deploy's code until
  // their next visit. Armed ONLY when a controller already existed at load —
  // the very first install claims from null, and that must never reload the
  // page. sw.js no longer skips waiting on its own (see the channel below), so
  // a takeover can only happen after THIS module released the worker.
  if(navigator.serviceWorker.controller){
    let refreshing=false,unloading=false;
    navigator.serviceWorker.addEventListener('controllerchange',()=>{
      if(refreshing||unloading)return;
      refreshing=true;
      window.location.reload();
    });
    // 挂起的升级在 pagehide 放行：此刻用户去意已决（取消 beforeunload 的
    // 离开确认时 pagehide 不会触发，挂起不会被误放），worker 的接管与页面
    // 消亡同时发生——当前会话不 reload、不弹窗，下次访问自然用上新版。
    // unloading 同时拦下接管触发的 controllerchange reload（页面已在卸载，
    // 此刻 reload 既无效又可能中断卸载流程）。
    window.addEventListener('pagehide',()=>{
      unloading=true;
      if(pendingWorker){pendingWorker.postMessage({type:'SKIP_WAITING'});pendingWorker=null}
    });
  }
  window.addEventListener('load',()=>{
    navigator.serviceWorker.register('sw.js').then(reg=>{
      // 新 worker 进入 waiting：干净会话立即放行（保持原有的无缝升级体
      // 验）；存在未保存改动则挂起，交给上面的 pagehide 通道。load 时已
      // 存在的 waiting worker 一律挂起——register() 解析时上次的图纸可能
      // 尚未恢复，此刻无法安全判定「干净」。
      const offer=w=>{
        if(!w)return;
        if(hasUnsavedWork()){pendingWorker=w;return}
        w.postMessage({type:'SKIP_WAITING'});
      };
      if(reg.waiting)pendingWorker=reg.waiting;
      reg.addEventListener('updatefound',()=>{
        const inst=reg.installing;
        if(!inst)return;
        inst.addEventListener('statechange',()=>{
          if(inst.state==='installed'&&navigator.serviceWorker.controller)offer(inst);
        });
      });
    }).catch(()=>{});
  });
}

// Cold start: the font stylesheet is deliberately NOT in <head> — a hung/slow
// stylesheet used to block first render for seconds when fonts lived on a
// third party (fonts.googleapis.com is unreachable from CN). It is self-hosted
// now (css/fonts.css + fonts/*.woff2, regenerable via tools/fetch-fonts.js);
// this still runs at app boot, after the same-origin shell has painted. The
// <noscript> twin of the link lives in index.html.
export function loadWebFonts(){
  if(fontsLoaded||!document.head)return; // no head = non-DOM shim (smoke test)
  fontsLoaded=true;
  const link=document.createElement('link');
  link.rel='stylesheet';
  link.href=FONTS_CSS;
  document.head.appendChild(link);
}
