# 审计报告 03 · public/js/app.js（主控制器）

只读逐行审计，未修改任何项目文件、未运行测试/构建/安装依赖。

## 覆盖清单

| 文件 | 总行数 | 实际读取行范围 |
|---|---|---|
| `D:\beadify\public\js\app.js` | 1501 | 1–400, 401–800, 801–1200, 1201–1501（4 段连续读取，无跳过，全覆盖至最后一行） |

交叉只读验证（用于核实 app.js 的跨模块引用，非审计对象）：
`renderer.js`(rotateGrid/boardCount)、`advisor.js`(fidelity/scoreOf/scanChunked/advise)、`app-cloud.js`(loadShared/checkLocalSaved)、`app-stock.js`(stockArrayForPalette)、`app-editor.js`(pushSnapshot/renderSimplify)、`app-assembly.js`(renderAssembly/_refreshAssembly)、`shared.js`(thumbDataUrl)、`sw-register.js`、`worker.js`(init/ready)、`index.html`(role/aria 骨架)。

---

## P0（严重）

无。未发现数据丢失、可利用注入或会悬挂整个应用的致命路径：worker 降级链（onerror 分类 + 一次性重启 + 同步回退 + jobId/palTok 双闸）设计自洽；本文件 innerHTML 插值的数据当前全部来自打包的静态品牌表。

---

## P1（重要缺陷 / 明显性能问题）

### P1-1 · 键盘快捷键不排除修饰键，浏览器快捷键会同时改动画布状态
- 位置：`D:\beadify\public\js\app.js:620-648`（波及 653）
- 问题：`onKey` 开头的 Ctrl/Meta 块只拦截 `z`/`y` 后**继续下落**；后面的单字母与缩放分支既没有 `!e.ctrlKey&&!e.metaKey&&!e.altKey` 守卫，也不 `preventDefault()`。结果是常见浏览器快捷键在执行自身默认行为的同时，还触发画布状态变更：Ctrl+T（新标签页）→ `rotateView()`；Ctrl+R（刷新）→ `toggleRuler()`；Ctrl+G → `toggleGrid()`；Ctrl+B → `toggleBoard()`；Ctrl+= / Ctrl+- / Ctrl+0（浏览器缩放）→ 画布同步 zoomIn/zoomOut/fitZoom，双重动作。
- 证据：
  ```js
  if((e.ctrlKey||e.metaKey)&&!e.altKey){
    const k=e.key.toLowerCase();
    if(k==='z'){e.preventDefault();...return}
    if(k==='y'){e.preventDefault();this.redo();return}
  }   // ← 其它 ctrl 组合从此处继续下落
  ...
  const k=e.key.toLowerCase();
  if(k==='g'){this.el.toggleGrid.click()}
  else if(k==='r'){this.el.toggleRuler.click()}
  else if(k==='b'){this.el.toggleBoard.click()}
  else if(k==='t'){this.rotateView()}
  else if(e.key==='+'||e.key==='='){this.el.zoomIn.click()}
  ```
- 修复：在字母/`+`/`-`/`0` 分支前统一加 `if(e.ctrlKey||e.metaKey||e.altKey)return;`，并对命中的快捷键补 `e.preventDefault()`。

### P1-2 · Pareto 扫描在主线程同步执行 5 次全分辨率线性重采样，大图冻结数秒
- 位置：`D:\beadify\public\js\app.js:1348-1358`（`_buildScanJobs`），调用点 `1360-1361`
- 问题：`COLS=[29,48,64,96,128]` 每个列数调用一次 `this._gridPixels(cols,gh)`，即对最高 4096×4096 源图做 **5 次 O(w·h) 的线性光面积平均重采样**（约 8400 万像素的 JS 循环），全部发生在主线程。`openScan` 虽先绘制了 overlay，但随后的同步循环会让页面冻结数秒——期间 Escape/关闭按钮全部无响应。生成路径把同样的重采样留给 renderer 前的一次调用（用户可感知为一次卡顿），而扫描路径成倍放大了它，恰恰与本代码库对同步路径"分块让出线程"的既有处理（`Advisor.scanChunked` + `setTimeout(0)`）形成反差。
- 证据：
  ```js
  const COLS=[29,48,64,96,128];
  for(const cols of COLS){
    const gh=Math.max(1,Math.round(cols*h/w));
    const data=this._gridPixels(cols,gh);   // 每列数一次全分辨率重采样，同步
    ...
  }
  ...
  _runScan(seq){ const jobs=this._buildScanJobs(); ... }
  ```
- 修复：把 5 次重采样分片（每列数一个 `setTimeout`/`requestIdleCallback` 块，期间更新“正在准备扫描 i/5”），或干脆交给 worker（worker 路径本就存在，只是准备阶段留在了主线程）；也可先降采样到 2×最大网格分辨率再作为重采样源，将复杂度从 O(源) 降到 O(目标)。

---

## P2（改进建议与升级机会）

### 正确性

**P2-1 · 未生成图纸时点击“拼板”开关，胶囊显示 "undefined × undefined"**
- 位置：`D:\beadify\public\js\app.js:378, 1255-1260, 32`
- 问题：初始 `state`（第 32 行）没有 `gridW/gridH` 字段；`bindToggle('toggleBoard', ...)` 无条件调用 `updatePills()`，而 `updatePills` 直接模板化 `${gridW} × ${gridH}`，并把 `boardPill.hidden=false`。用户在上传图片前点一下“显示拼板”，头部胶囊即显示 `undefined × undefined`、`0 色`、`0 豆`、`0 板`。
- 证据：
  ```js
  bindToggle('toggleBoard',b=>{this.renderer.setBoard(b);this.updatePills()});
  ...
  updatePills(){ const{gridW,gridH}=this.state;
    this.el.gridPill.textContent=`${gridW} × ${gridH}`;
    ...
    this.el.boardPill.hidden=false; }
  ```
- 修复：`updatePills` 开头加 `if(!this.state.result){...还原占位符; return}`，或在 `state` 初始化与 `loadSettings` 中固化 `gridW:0,gridH:0`。

**P2-2 · 有图片时 beadSize 滑块改动永不持久化**
- 位置：`D:\beadify\public\js\app.js:360-361`
- 问题：`input` 处理器防抖后只 `generate()`，无 `saveSettings`；`change` 处理器的 `saveSettings()` 在 `else` 分支里——恰好覆盖“没有图片”的情况。于是“上传图 → 拖滑块 → 生成 → 关闭页面”的设置丢失（除非之后碰巧触发了其它会保存的动作）。
- 证据：
  ```js
  ...sizeTimer=setTimeout(()=>{this.computeSizeHint();if(this.state.src)this.generate()},400)});
  this.el.beadSize.addEventListener('change',()=>{clearTimeout(sizeTimer);this.computeSizeHint();
    if(this.state.src)this.generate();else this.saveSettings()});
  ```
- 修复：`change` 分支改为先 `this.saveSettings()` 再判断是否生成（presets 路径 363 行正是这么做的）。

**P2-3 · worker `ready` 心跳不续命看门狗，慢网络首载会被误降级为同步**
- 位置：`D:\beadify\public\js\app.js:254`（对照注释 1049-1051 与 286）
- 问题：注释声称“每条 worker 消息都续命”，但 `ready` 分支 `return` 前不调用 `_renewWatchdog()`。首次访问、worker 脚本（module worker 及其 import 链）在慢网络下载超过 6s 时，看门狗误判“沉默”→ 重启一次（再等 6s）→ `_workerFails=2` → 整个会话降级为同步处理，之后每次生成都冻结主线程，与“慢设备 survive”的设计意图相悖。
- 证据：
  ```js
  if(m.type==='ready'){this._workerReady=true;return}   // ← 未 _renewWatchdog
  ...
  if(m.type==='alive'){this._renewWatchdog();return}
  ```
- 修复：`ready` 分支补 `this._renewWatchdog();`（`_pendingJob` 存在时它会自行续命，无 pending 时是 no-op）。

**P2-4 · 扫描任务无看门狗：worker 挂起时进度条永久停在“正在扫描 x/y”**
- 位置：`D:\beadify\public\js\app.js:1363-1367`
- 问题：生成路径有 6s liveness 看门狗与一次性重启，但 `scan` postMessage 完全没有对应机制；worker 若在扫描中途挂起（不 crash，只是沉默），`scanProgress` 永远不更新、`scanApply` 永远 disabled，用户只能手动关闭。
- 证据：
  ```js
  if(this.worker){
    this.worker.postMessage({type:'scan',jobs,seq},jobs.map(j=>j.src.data.buffer));
    return;   // ← 之后仅依赖 seq 过滤，无超时
  }
  ```
- 修复：为扫描单独设一个（可放宽到 10-15s 的）看门狗，触发后 toast 报错并 `closeScan()`，或复用 `_workerFailed` 的重启链。

**P2-5 · “豆数”两处口径不一致：beadPill 计入越界陈旧索引，statBeads 不计**
- 位置：`D:\beadify\public\js\app.js:1257` vs `1452-1454, 1461-1462, 1486`
- 问题：`updatePills` 的 total 用 `result.filter(v=>v>=0).length`（只要 ≥0 就算），而 `getColorCounts` 明确跳过 `v>=palLen` 的陈旧索引（undo/restore 对齐色板后短暂存在），`updatePalette` 的 `statBeads` 又从 counts 累加。色板切换未重生成的窗口期，头部 `beadPill` 与侧栏 `statBeads` 会给出两个不同的总数；且 `filter` 为计数分配了一份整副本（counts 已含同样信息）。
- 证据：
  ```js
  const total=this.state.result?this.state.result.filter(v=>v>=0).length:0;   // 1257
  ...
  if(v<0||v>=palLen)continue;   // 1453：counts 的口径
  ... statBeads.textContent=total;   // 1486：来自 counts
  ```
- 修复：`updatePills` 直接复用 `counts` 累加值（或 `counts.reduce((s,[,c])=>s+c,0)`），统一口径并省掉 O(n) 分配。

### 健壮性

**P2-6 · 粘贴路径 `getAsFile()` 可返回 null，`loadFile(null)` 会抛 TypeError**
- 位置：`D:\beadify\public\js\app.js:331`（对照 drop 路径 329 的 `if(f)` 守卫；`loadFile` 首行 943 直接 `file.type`）
- 问题：`DataTransferItem.getAsFile()` 对 `kind==='string'` 的 image/* 项返回 null（部分应用粘贴图片 URL/富文本时的形态），`loadFile(null)` 在 `file.type.startsWith` 处同步抛错，事件监听器内未捕获。drop 路径有空值守卫而 paste 路径没有，属明显不对称。
- 证据：
  ```js
  window.addEventListener('paste',e=>{const items=e.clipboardData?.items;if(!items)return;
    for(const it of items)if(it.type.startsWith('image/')){this.loadFile(it.getAsFile());break}});
  ```
- 修复：`const f=it.getAsFile(); if(f){this.loadFile(f);break}`（`loadFile` 首行再加 `if(!file)return` 双保险）。

**P2-7 · `loadSettings` 对 `mode`/`beadSize` 缺校验，损坏的 localStorage 会让 generate 同步抛错且无提示**
- 位置：`D:\beadify\public\js\app.js:142-143`（对照 150-153 对 metric/stockStep 的白名单校验）
- 问题：`if(s.mode)this.state.mode=s.mode`、`if(s.beadSize)this.state.beadSize=s.beadSize` 无类型/取值验证。损坏或手改的存储（`beadSize:"abc"` / 1e9 / `mode:"garbage"`）会让 `computeDims` 产出 NaN/巨数，`generate()` 在 `new ImageData(...)`（1099 行）同步抛 TypeError——此时 loader 尚未显示（`showLoader` 在其后），点击按钮只剩控制台报错，用户无任何反馈。
- 证据：
  ```js
  if(s.mode)this.state.mode=s.mode;
  if(s.beadSize)this.state.beadSize=s.beadSize;
  ...
  if(['de2000','oklab','itp','hellwig'].includes(s.metric))this.state.metric=s.metric;  // ← 别的字段都校验了
  ```
- 修复：`mode` 用 `['perfect','medium','basic'].includes(s.mode)` 白名单；`beadSize` 校验 `Number.isFinite` 并夹到滑杆 min/max。

**P2-8 · 载入成功后不重置 `fileInput.value`，二次选择同一文件无任何反应**
- 位置：`D:\beadify\public\js\app.js:325, 998`
- 问题：`change` 读文件后不清空 input 值（只有 `clearImage` 清），用户在未移除图片的情况下从文件选择器再选**同一个**文件，浏览器不触发 `change`，应用表现为“点了没反应”。
- 证据：`this.el.fileInput.addEventListener('change',e=>{if(e.target.files[0])this.loadFile(e.target.files[0])});`（无 `e.target.value=''`）
- 修复：读取后立即 `this.el.fileInput.value=''`。

### 性能与内存

**P2-9 · 大图双份全分辨率常驻内存（最高约 134MB）**
- 位置：`D:\beadify\public\js\app.js:958-962, 1131-1140`
- 问题：50MB 文件上限 + 4096 cap 下，源 canvas（≈67MB）之外，`_srcPixels` 把整幅 `getImageData`（≈67MB）缓存到 `_srcGrid`/`_srcCache` 生命周期内，加上 `keep`/`_srcGrid` 网格副本。多图连续上传依赖 GC 回收旧 `_srcCache`（换 canvas 才失效），低内存移动设备峰值压力大。
- 证据：`this._srcCache={c,data,w:c.width,h:c.height};`（4096²×4 bytes ≈ 67MB）
- 修复：源图超过某阈值（如 2048）时在缓存前先降到 2×目标网格分辨率（重采样只吃低分辨率源，质量几乎无损）；或在 iOS `memorywarning`/页面隐藏时释放 `_srcCache`。

**P2-10 · `cellSize` 每个拖动 tick 同步写 localStorage**
- 位置：`D:\beadify\public\js\app.js:366`
- 问题：`input` 事件每个像素变动都 `saveSettings()`（JSON.stringify 全量 + 同步 setItem），拖动一次触发几十次；同文件的 beadSize 用了防抖，这里没有。
- 证据：`this.el.cellSize.addEventListener('input',()=>{...this.renderer.setCellSize(v);this.updateZoomLabel();this.saveSettings()});`
- 修复：把 `saveSettings` 挪到 `change` 事件（或复用 400ms 防抖）。

### 安全（加固）

**P2-11 · `updatePalette` 的 innerHTML 插值绕过现成的 `esc()`**
- 位置：`D:\beadify\public\js\app.js:1469-1483`
- 问题：`b.name/b.code/b.brandName/convBrand.name/r.entry.code` 等直接内插进 `innerHTML` 与 `title` 属性。当前数据全部来自打包的静态品牌表，**不可利用**；但本对象就有 `esc()`（657 行）且各 mixin 对用户数据一律 esc（如 app-stock.js:206），此处是全库唯一不设防的 innerHTML 组装点——一旦未来接入自定义色板/用户命名色（库存导入、混拼扩展），即成 XSS 入口。
- 证据：
  ```js
  row.innerHTML=`<div class="pi-swatch" style="background:${b.hex}"></div>
    <div class="pi-info"><div class="pi-name">${b.name}</div>... ${b.brandName?`<span class="pi-brand-tag">${b.brandName}</span>`:''}...`
  ```
- 修复：统一过 `this.esc(...)`；或改用 DOM API/textContent 组装（`renderConvSheet`/`buildMetrics` 已是这种写法，顺带消除风格分裂）。

### a11y 与 UX

**P2-12 · Tab 陷阱在对话框无 focusable 时放行焦点逃逸**
- 位置：`D:\beadify\public\js\app.js:603-614`
- 问题：`if(f.length){e.preventDefault();...}` 之后无条件 `return`。当顶层 `aria-modal` 对话框内所有控件被禁用/不可见（`_focusables` 过滤后为空）时，Tab 不被拦截，焦点逃到被 aria-modal 声明为“不存在”的背景内容。
- 修复：`f.length===0` 时也 `e.preventDefault()`（把焦点钉死在对话框容器 `tabindex=-1` 上）。

**P2-13 · 两个对话框同批关闭时 `_focusStack` 只弹一层，焦点还原错位**
- 位置：`D:\beadify\public\js\app.js:548-576`
- 问题：MutationObserver 回调是批处理的：若两个 `hidden` 变更合并到一次 `apply()`，`open=[]` 分支的 do-while 只 pop 出一个 opener 并 focus；栈里残留另一层，之后开/关对话框的焦点还原会指向错误元素（弹到已断开元素时循环才继续 pop，部分自愈但不可靠）。
- 修复：关闭时按“当前打开数与栈深度的差值”批量 pop，只 focus 最外层仍连接的 opener。

**P2-14 · `beforeunload` 在已保存后仍然拦截关闭**
- 位置：`D:\beadify\public\js\app.js:341`
- 问题：只判 `this.state.result`，而云端保存/本地归档都不清除 result，用户“已保存→关页”仍被确认弹窗打断，形成狼来了效应。
- 修复：保存成功后置 `this._dirtyUntilUnload=false` 之类的干净标记，`beforeunload` 改判“有未保存修改”（编辑器 mixin 改色/重生成时置脏）。

**P2-15 · 杂项 UX/a11y**
- `app.js:331`：任意对话框（如库存导入 textarea）聚焦时粘贴图片会在对话框背后换图并弹 crop——粘贴入口应受 `_anyOverlayOpen()` 门控。
- `app.js:675-688`：toast 的 action 按钮动态插入无 `role="status"`/`aria-live` 通告，读屏用户不知道有可点操作；toast 容器若未在 index.html 声明 live 区域建议补上。
- `app.js:461`：hoverTip 定位用硬编码 `r.width-160`，与 CSS 实际宽度漂移时可能越界。
- `app.js:694 + 1181`：`selectMode/selectTier/selectBrand` 触发 regenerate 后，`onProcessDone` 又 toast“图纸已生成”，与紧随其前的操作 toast 相互覆盖（后者 2400ms 内顶掉前者）。

### 可维护性

**P2-16 · `qualityScore` 的三元回退是死代码**
- 位置：`D:\beadify\public\js\app.js:1287-1290`
- `Advisor` 是模块命名空间导入，恒为真值，`Advisor?Advisor.scoreOf(mean):Math.max(...)` 的 else 分支永不可达。
- 修复：删成 `return Advisor.scoreOf(mean)`（已核实 advisor.js:67 有同映射的 `scoreOf`）。

**P2-17 · `URL.revokeObjectURL` 双重调用**
- 位置：`D:\beadify\public\js\app.js:950, 961`
- `img.onload` 开头已 revoke（并注释“regardless of staleness”），非 stale 路径第 961 行又 revoke 一次（幂等无害，但注释与代码意图混乱）。
- 修复：删掉 961 行或收敛到一处。

**P2-18 · 注释与常量漂移**
- 位置：`D:\beadify\public\js\app.js:26-27 vs 28-29`、`533-535`
- 注释说 "ten overlay elements"，`OVERLAYS` 实为 11 个；`_bindOverlayFocus` 上方注释同样写“ten”。后续增删 overlay 时这类计数注释必然继续撒谎。
- 修复：删计数表述，改"OVERLAYS 中的全部对话框"。

**P2-19 · 同步回退路径 loader 进度条全程 0%**
- 位置：`D:\beadify\public\js\app.js:1217-1223`（`onProgress:null`）
- worker 失效降级为同步后，`syncProcess` 不上报进度，大图同步处理期间 loader 停在 0%（主线程冻结也确实无法重绘，但至少完成后应把条填满/隐藏前置为 100%，避免“看似卡死”的最后一帧）。
- 修复：`syncProcessJob` 完成时先把 `loaderBar.style.width='100%'` 再 `hideLoader()`；有余力可按行分块让出线程并上报进度。

---

## 已核实为非问题（防复审计误报）

- `esc()`（657 行）并非死代码：app-stock.js:206、app-cloud.js:217-218 等均经 `this.esc()` 使用。
- `pushHeat` 传 `this._deviation||null`（1251 行）安全：renderer.js `rotateGrid` 首行 `if(!data||n===0)return{data,w,h}`。
- `_runScan` 同步路径 `.then` 无 `.catch`（1380 行）不会产生未处理 rejection：advisor.js `scanChunked` 内部 try/catch 返回 `{error}`/`null`，Promise 不 reject。
- `init()` 中 `loadShared(sid)`（122 行）不会悬挂 loader：app-cloud.js:92 全程 try/catch + toast。
- worker 消息协议的 `jobId` 新旧丢弃 + `palTok` 色板身份闸 + `_loadSeq` 载图竞态防护（287-307, 946-977）经推演未发现可复现竞态；`beforeunload`/全局 drop 拦截（338-341）已覆盖误拖导航丢工作的场景。

---

## 统计

| 级别 | 数量 |
|---|---|
| P0 | 0 |
| P1 | 2 |
| P2 | 19 |
| **合计** | **21** |
