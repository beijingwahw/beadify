# Beadify 只读审计 · 06-features-b

审计人：资深前端代码审计员（只读，未修改任何项目文件、未运行测试/构建/安装依赖）
日期：2026-11-05
附加验证：用独立脚本（位于系统临时目录，未触碰项目）将 `appearance.js` 的 Hellwig 公式与 `tools/oracle/appearance_reference.json`（colour-science 0.4.7 生成）做了数值比对；跨文件核对了 `app.js`、`brands.js`、`renderer.js`、`shared.js`、`pdfwriter.js`、`colormath.js`、`index.html` 中的相关调用点。

## 覆盖清单

| 文件 | 总行数 | 实际读取行范围 |
|---|---|---|
| D:\beadify\public\js\app-export.js | 327 | 1–327（全部，读到最后一行） |
| D:\beadify\public\js\app-assembly.js | 282 | 1–282（全部） |
| D:\beadify\public\js\appearance.js | 236 | 1–236（全部） |
| D:\beadify\public\js\app-shopping.js | 143 | 1–143（全部） |
| D:\beadify\public\js\compareimage.js | 117 | 1–117（全部） |
| D:\beadify\public\js\shoppingimage.js | 98 | 1–98（全部） |

分级说明：P0=严重；P1=重要缺陷或明显性能问题；P2=改进建议与升级机会。

---

## P0（严重）

无。安全面核实结论（依据，非臆测）：

- 所有 `innerHTML`/`document.write` 插值点（exportPrint 115-116/129-132、renderCompare 231-236、renderAsmColors 176、renderShopping 76-85）插入的均为打包在 `brands.js` 内的常量色卡数据（code/hex/name/series），无任何用户可控字符串进入 HTML；唯一的用户输入 `compareFilter` 只用于小写比较（app-export.js:203、319），从不拼入 HTML。当前无 XSS 路径。
- 下载文件名全部由内部枚举/尺寸拼接（`beadify-${gridW}x${gridH}-${mode}.png`、`beadify-crossref-${src.id}...`、`beadify-shopping-${T.id}...`），无用户输入，无文件名注入。
- 所有 Blob URL 均有 revoke：exportCsv:80（1s）、exportCompareCsv:272（1s）、exportPrint 弹窗路径:137（10s）/iframe 路径:147（1s）、shared.js `downloadBlob`:22（10s）。无泄漏。
- PDF 字符串经 `esc()` 清洗（pdfwriter.js:16-19：剔除非可打印 ASCII、转义 `\()`），用户文件名 `srcName` 进入 PDF 前被净化。

---

## P1（重要缺陷 / 明显性能问题）

### P1-1 打印版依赖背景色渲染，浏览器默认打印设置下表头白字白底、色板色块全空
- 位置：`app-export.js:124`、`app-export.js:126`、`app-export.js:115-116`（CSS 定义于 120-127）
- 问题：打印文档的 CSS 完全依赖背景色：表头 `th{background:#1a1614;color:#fff}`，色板格是 `<span style="background:${b.hex}">` 空背景元素。Chrome/Edge/Safari 打印对话框默认关闭“背景图形”（`background` 属性会被剥除），而整段 CSS 没有任何 `-webkit-print-color-adjust:exact` / `print-color-adjust:exact`。默认设置下打印结果是：表头白字落在白纸上（整行不可读），色卡清单的色样圆点全部空白——色样列是该打印页的核心信息。
- 证据：`th{background:#1a1614;color:#fff;text-align:left;padding:4px 6px}`（124 行）；`.sw span{display:inline-block;width:14px;height:14px;border-radius:50%;border:1px solid #999;...}`（126 行，填充靠内联 background）；`<td class="sw"><span style="background:${b.hex}"></span></td>`（115 行）。
- 修复：在打印 CSS 中加 `*{-webkit-print-color-adjust:exact;print-color-adjust:exact}`（或至少给 `.sw span` 与 `th`）；同时给 `th` 留无背景兜底（深色文字 + 底边框），保证即使背景被剥也不至于白字白底。

### P1-2 exportPng / exportPrint 未在异步导出期间禁用按钮，可重入触发重复的 16M 像素级重活
- 位置：`app-export.js:52-63`（exportPng）、`app-export.js:102-151`（exportPrint）
- 问题：`exportPng` 与 `exportPrint` 都 `await this.renderer.exportPngBlob(...)`，其间按钮保持可点。`renderer.exportCanvas`（renderer.js:323-402）在主线程同步绘制整幅导出画布（每豆 arc+fill，上限 16M 像素、约 64MB 位图），再异步 toBlob。大图纸（如 296×296，约 8.7 万豆）单次同步绘制即数百毫秒，期间无任何禁用/忙碌指示；快速双击 = 两次同步重绘 + 两个 64MB blob 同时存活 + 重复下载两次，低端手机上第二块画布分配可能失败。同文件其余导出均遵循“忙碌即禁用”纪律：`exportBoardsPdf`（30-31 行 `this.el.boardsPdfBtn.disabled=true`）、`exportCompareImage`（280/303 行）、app-shopping 的 `exportShoppingImage`（105/128 行）。唯独这两个最重的导出漏掉。
- 证据：exportPng 全函数（52-63 行）无任何 `disabled` 赋值；对比 `this.el.boardsPdfBtn.disabled=true;this.el.boardsPdfBtn.textContent='生成中…'`（30-31 行）。
- 修复：与 exportBoardsPdf 对称——进入时禁用 `exportPngBtn`/`printBtn`（可加文案变化），`finally` 中恢复；顺带消除重复下载与内存峰值叠加。

### P1-3 对照表弹窗打开期间 undo/redo：只杀掉流式填充不重建，留下旧图纸的用量数据（可能截断的表）
- 位置：`app-export.js:242-253`（分块渲染与令牌检查，属 exportMixin）；触发方 `app.js:1214`（`_refreshResultOverlays`）
- 问题：Ctrl+Z/Ctrl+Y 被明确设计为“任何弹窗打开时可用”（app.js:620-624 在 overlay 门禁之前处理；app-editor.js:261-264 注释确认）。当“色号对照表”停在“图纸用色”页签且用户执行 undo/redo 时，`_refreshResultOverlays`（app.js:1209-1215）对 compare 只做令牌自增：正在流式填充的 `step()` 在 `if(token!==this._cmpRenderT)return;`（app-export.js:246）处死掉，但 `tbody` 中已插入的行全部保留——如果填充尚在进行，表格被截断；如果已填完，则整表继续展示被撤销前的旧图纸用量统计，直到用户手动切换页签/品牌/筛选。对照表是采购决策依据，展示陈旧用量而无任何提示。同函数对 assembly（1210 行 `_refreshAssembly()`）和 shopping（1211 行 `renderShopping()`）都是重建，唯独 compare 只杀不刷。
- 证据：`if(this.el.compareOverlay&&!this.el.compareOverlay.hidden)this._cmpRenderT=(this._cmpRenderT||0)+1;`（app.js:1214，无 renderCompare 调用）；分块填充 `if(token!==this._cmpRenderT)return;`（app-export.js:246）。
- 修复：在 `_refreshResultOverlays` 中，compare 弹窗可见且 `_compareTab==='used'` 时改为调用 `this.renderCompare()`（其内部本就会自增令牌并以新 result 重建）；全色卡页签不依赖 result，可保持现状或一并重建。

---

## P2（改进建议与升级机会）

### app-export.js

- **P2-1 `78-80`、`267-272`：手写 anchor+createObjectURL+1s revoke，重复造轮子且 revoke 时长与共享工具不一致。** shared.js `downloadBlob` 特意把 revoke 从 1s 提到 10s（注释：多 MB 下载异步落盘会输给固定 1s），而 `exportCsv`/`exportCompareCsv` 仍内联 `a.href=URL.createObjectURL(blob);a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)`。当前 CSV 体积小无实害，但同一代码库两种下载路径两种寿命。修复：改用 `U.downloadCsv(filename,csv,true)`（本文件已 import `BeadifyUtil as U`）。
- **P2-2 `166`：`openCompare` 设置 `_cmpOpenT` 前未 `clearTimeout` 旧定时器。** `closeCompare`（174 行）会清，但连点“对照表”按钮会排两个 `renderCompare`：先到的同步渲染首块 60 行后被第二个的令牌顶掉，白做一遍整表头+首块。修复：166 行前加 `clearTimeout(this._cmpOpenT)`。
- **P2-3 `290-296`：导出对照图时摘要里的筛选词取实时输入框，行集却来自 120ms 防抖后的 `_compareFilter`。** `const q=this.el.compareFilter.value.trim()`（290 行）与 `this._compareFilter`（319 行防抖写入、`_compareRows` 203 行使用）在防抖窗口内不一致：输入后立刻点导出，卡片会写“筛选 X”而实际导出的是旧筛选（或未筛选）的行。修复：摘要也用 `this._compareFilter`（或导出前强制冲刷防抖）。
- **P2-4 `89-101`：`_printWhenReady` 的 Promise 执行器访问 `win.document` 未包 try/catch。** `const q=win&&win.document&&win.document.querySelector`（91 行）——部分引擎对已关闭弹窗访问 `.document` 会抛异常；执行器抛错 = Promise 永不 resolve，135 行的 print 与 137 行的 revoke 都不会执行，blob URL 泄漏且无打印。修复：执行器体包 `try{...}catch(e){res()}`。
- **P2-5 `129-132`：打印 HTML 经 `document.write` 写入同源弹窗，插值点无统一转义。** 今天安全（数据全部来自 brands.js 常量），但这是全库最高危 sink，且未来若色卡数据来源改为云端/导入将直接变成 XSS。修复：抽一个 `esc()` 工具并在 `${b.name}`、`${labelOf(b)}`、`title="${title}"` 等处统一使用。

### app-assembly.js

- **P2-6 `45-48`、`55-58`：asmSortBtn / asmFocusBtn 状态只靠 class "on" 表达，缺 `aria-pressed`。** 同文件色板 chip 做对了（174 行 `chip.setAttribute('aria-pressed',...)`）。修复：`asmUpdateSortBtn`/`asmApplyFocus` 中同步 `aria-pressed`。
- **P2-7 `181-188`：换行/换板无任何 aria-live 播报。** `asmBoardLabel`/`asmRowLabel`/`asmHint` 都是普通 span，画布是静态 label 的 `role="img"`；键盘用户按方向键拼搭时屏幕阅读器完全静默。修复：给 `asm-pos` 容器加 `aria-live="polite"`（或单独的视觉隐藏 live region 播报 "板 2/9 行 14/29"）。
- **P2-8 `197-200`：renderAssembly 的过期几何防御路径调用 `asmRestore()` 但不调用 `asmSyncHighlight()`。** `_refreshAssembly`（28-34 行）是三件套（rebuild+restore+syncHighlight），而 renderAssembly 内联路径只做前两件——恢复到新行后 `asmHighlightColor` 可能已不在该行，`hlActive` 恒 false，高亮静默失效直到下次导航触发 sync。修复：197-200 行的分支补 `this.asmSyncHighlight()`。
- **P2-9 `109`：进度键只有网格尺寸（`gridW+'x'+gridH`），同尺寸的不同图纸互相继承进度。** 这是代码注释明示的设计取舍，但对用户不可见（打开新图直接跳到上次行号）。升级机会：键里掺入图案内容指纹（如 result 的简单 hash），或至少在“已恢复进度”toast 中提示可一键重置。

### app-shopping.js

- **P2-10 `15`：守卫条件 `!BRANDS.byId(this._shopBrand)` 恒为假，是死代码，真正的修复靠 renderShopping 的隐式补救。** `byId` 对未知 id 回退 MARD、对 'mix' 返回/注册联合品牌（brands.js:262 `return BYID[id]||BYID.mard`、247-248），永不返回假值。陈旧 `_shopBrand`（如上个混拼会话留下的 'mix'）在 openShopping 不会被清洗，靠 `renderShopping:66` 的 `if(sel.value!==this._shopBrand){this._shopBrand=this.state.brand;...}` 兜住；`exportShoppingCsv`（87-99）与 `exportShoppingImage`（103-129）直接读 `this._shopBrand`，正确性完全依赖“导出按钮必先经过一次 renderShopping”这一隐式顺序。修复：把 15 行改为真实校验（`BRANDS.LIST.some(b=>b.id===this._shopBrand)||(this._shopBrand==='mix'&&this.brand().mixed)`）。
- **P2-11 `95`：CSV 引号策略天真。** `csv+=...+'"'+r.sources.join('+')+'",'+...` 只外包一层引号，不转义内部引号；当前数据（字母数字色号）安全，但任何来源字段含 `"` 即破坏列结构。修复：标准 CSV 转义（`"`→`""`）。
- **P2-12 `87-99`、`103-113`：两个导出入口缺少与 app-export 兄弟函数对称的 `this.state.result` / `_pendingJob` 守卫。** 目前靠“按钮在弹窗内、弹窗必先过 openShopping 的守卫”间接安全；一旦入口复用（如快捷键、列表页直出）即破。修复：入口补 `if(!this.state.result){...return}`（与 exportPng:53 对称）。

### appearance.js

- **P2-13 `168-189` 与 `193-205`：Hellwig 前向变换两份近似拷贝（`rgbToHellwig` 与 `rgbToHellwigJab`）。** 同一段 M16 矩阵乘、hwCompress、A 钳制重复实现，未来改公式极易只改一份导致 J 与 Jab 分歧（二者分别供 UI 关联量与匹配度量使用）。修复：抽公共的 `hellwigPre(r,g,b,cond)` 返回 `{a0,a1,a2,pa,pb,A}`，两个导出函数在其上分化。
- 升级机会：`createEuclidMatcher`（217-232）是 O(n) 线性扫描，当前 ≤~1200 联合色卡完全够用；若未来色卡 union 变大或匹配进入逐像素热路径，可换网格/KD 索引。
- **数值正确性已验证（正面结论）**：将本文件公式与 `tools/oracle/appearance_reference.json`（colour-science 生成）逐点比对，两档观察条件下 J/C/Q/M/J_HK/Q_HK 最大相对误差 6.3e-4（属注释所述 4 位小数 sRGB 矩阵公差），黑点 J=0/白点 J≈100 均成立。特别核实了最可疑的 `A=2*a0+a1+0.05*a2-0.305`（176/148 行）：该 −0.305 正是 colour-science Hellwig2022 的口径（只抵消三通道各 +0.1 的 0.305，非 CAM16 原始 −2.05）——若误改成 −2.05，J 偏差达 21–26%。**不是缺陷，但值得在此记录以防后人“修正”。** 另注：黑点饱和度 s 在 colour-science 参考值中是 4.05e8 的数值 artifact，本实现 `Q>1e-9?100*M/Q:0`（186 行）取物理极限 0，属有意的合理偏离（186-188 行注释已说明）。

### compareimage.js / shoppingimage.js

- **P2-14 两文件整套卡片布局引擎重复：** 常量（PAD/ROW_H/SWATCH/GAP/MAX_PX=16M 面积帽、SC=2）、measure→按面积收缩 scale→`floor` 定尺寸→分栏绘制的流程、页脚注释，两处各写一遍（compareimage 21-67 / shoppingimage 26-60）。修复：抽公共 card-painter（列宽测量、面积帽、分栏循环），两个文件只保留各自列定义。
- **P2-15 测量阶段字体抖动：** `mw(e,font,s)` 每次调用都 `e.font=font` 再 measureText（compareimage:19、shoppingimage:16），全色卡导出是 rows×(2+品牌数×2) 次交替字体测量（约数千次 measureText，每次字体切换令宽度缓存失效），一次性耗时可达几十上百毫秒。修复：按字体分组批量测量，或缓存 `(font,text)→width`。
- **P2-16 `shoppingimage.js:51、65`：`o.summary` 未兜底。** `mw(e,F.sum,o.summary)` 与 `e.fillText(o.summary,...)` 直用；同类的 compareimage 用了 `o.summary||''`（57、72 行）。当前唯一调用方总传值，但这是导出 API（测试驱动），缺省会画出字面量 "undefined"。修复：对称补 `||''`。
- **P2-17 `shoppingimage.js:18-24`：`fit()` 逐字符截断，每个字符一次 measureText。** `while(t.length>1&&mw(e,font,t+'…')>maxW)t=t.slice(0,-1)`——超宽的“图纸原色号”串（多源合并可堆到上百字符）触发 O(n) 次测量/行。修复：二分截断，或先按平均字宽估算起点。

---

## 已核实的正面设计（免复查）

- `getColorCounts`（app.js:1449-1456）按 `palLen` 过滤陈旧索引，exportCsv/print/对照表的 `PAL[idx]` 取值安全；`invalidateCounts` 在 applyResult/editor/cloud 各变更点均有调用。
- `_exportBlocked`（app-export.js:21-24）+ 各导出入口守卫，覆盖“生成中导出旧图”竞态；exportPrint 在 await 前完成 counts/PAL/brand 快照，不会撕裂数据。
- 拼搭的过期几何防御（app-assembly.js:197-200）、restore 钳制（135-137）、LRU+配额告警的进度存储（110-131）均正确。
- `byId` 的 'mix' 陷阱在 compare 侧用 `_realBrand`（app-export.js:17、182-183、216）正确防住（对照表/CSV/图片三条路径一致）。
- 弹窗 a11y 基建完备：11 个 overlay 均 `role="dialog" aria-modal`（index.html:399-602），全局 Escape 关闭 + Tab 焦点圈（app.js:577-637），色板 chip 为真按钮且带 aria-pressed。
- renderer 导出路径的 16M 像素帽 + floor + 把帽系数折进用户坐标系（renderer.js:359-367），与 compareimage/shoppingimage 的同名帽逻辑一致，均防住了 Safari 画布上限导致的 toBlob null。

---

## 统计

| 级别 | 数量 |
|---|---|
| P0 | 0 |
| P1 | 3 |
| P2 | 17 |
