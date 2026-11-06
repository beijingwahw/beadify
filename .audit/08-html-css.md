# Beadify 审计 08 · HTML / CSS / 字体 / Manifest（只读逐行）

审计日期：2026-11-05 · 审计方式：逐行人工阅读（Read 工具完整读取）+ 对比度手工计算（WCAG 2.x 相对亮度公式）· 未修改任何项目文件、未运行测试/构建。

## 覆盖清单

| 文件 | 总行数 | 实际读取行范围 | 是否读全 |
|---|---|---|---|
| D:\beadify\public\index.html | 654 | 1–654（全部） | 是 |
| D:\beadify\public\css\style.css | 693 | 1–693（全部） | 是 |
| D:\beadify\public\css\fonts.css | 185 | 1–185（全部） | 是 |
| D:\beadify\public\manifest.webmanifest | 17 | 1–17（全部） | 是 |
| D:\beadify\public\assets\favicon.svg | 7 | 1–7（全部，快速查看） | 是 |

行数已用 `wc -l` 复核。JS 文件不在本次范围；凡结论依赖 JS 行为处（焦点陷阱、抽屉 inert、动态生成控件）均已标注"需 JS 侧验证"。

---

## P0（严重）

无。未发现功能性破坏、安全漏洞或整站不可用的缺陷。

---

## P1（重要缺陷）

### P1-1 辅助文字令牌 `--text-mute` 对比度全面不达标（约 2.4–2.9:1，AA 需 4.5:1）
- 位置：`style.css:11`（定义）＋ 大量使用点（68、80、90、137、160、184、203、207、215、221、281、315、316、342、361、394、414–417、448、462、477、482、524、531、545、553）
- 证据：`--text-mute:#6b5e54`；背景 `--bg-elev:#221d1a` / `--bg-card:#2a2420`。手工计算：#6b5e54 对 #221d1a ≈ 2.67:1，对 #2a2420 ≈ 2.45:1，对 body 背景 #1a1614 ≈ 2.87:1——均远低于 4.5:1，且使用处多为 9.5–11px 小字（`.panel-label{font-size:11px;...color:var(--text-mute)}`、`.bc-sub{font-size:9.5px;color:var(--text-mute)}`、`.scan-sub`、`.brand-hint`、`.toggle-hint`、`.dropzone-sub` 等）。这些是操作性提示文本（非装饰），构成 WCAG 1.4.3 失败。
- 修复：将 `--text-mute` 调亮至约 `#8a7b6e` 以上并复核（对 #2a2420 需 ≥4.5:1，约需提到 #948577 量级）；或把承载信息的 hint 类改用已达标的 `--text-dim`（#a99c8f，实测 5.7–6.2:1，通过）。

### P1-2 两个 range 滑杆键盘焦点完全不可见（全局 :focus-visible 被更高优先级覆盖）
- 位置：`style.css:119`（对比 `style.css:33`）
- 证据：`:focus-visible{outline:2px solid var(--accent)...}`（33 行）vs `input[type=range]{-webkit-appearance:none;...;outline:none}`（119 行）。`input[type=range]` 优先级 (0,1,1) 高于 `:focus-visible` 的 (0,1,0)，无论源顺序，滑杆聚焦时 outline 恒为 none，且 120–123 行的 thumb 规则没有任何 :focus-visible 替代样式。键盘用户在"图纸列数"(index.html:192) 和"豆子渲染大小"(index.html:209) 上看不到焦点位置（WCAG 2.4.7 失败）。
- 修复：补 `input[type=range]:focus-visible{outline:2px solid var(--accent);outline-offset:2px}` 或给 thumb 加聚焦态（如 `box-shadow:0 0 0 3px var(--accent-soft)`）。

### P1-3 页面缺少 `<main>` 地标与 `<h1>`，首个标题是 h2
- 位置：`index.html:73-87`（header 内 logo 为 div）、`index.html:289`（canvas 区是 section）、`index.html:323`（`<h2>上传图片开始制作</h2>`）、`index.html:345` 等均为 h3
- 证据：全文档无 `<h1>`、无 `<main>`；主内容区 `<section class="canvas-area">` 未标记为主地标。屏幕阅读器用户无法用地标跳转/按标题导航，SEO 上页面缺一级标题与主内容信号。
- 修复：`.canvas-area` 所在 section 改为 `<main>`（或包一层 main），并将空态标题/站点名之一提升为 h1（如 logo 文本 `Bead<em>ify</em>` 用 h1 包裹，或把 323 行 h2 提为 h1 并理顺后续层级）。

### P1-4 移动端抽屉平移出屏后仍可聚焦（无 visibility/inert）
- 位置：`style.css:578-585`
- 证据：`.sidebar{left:0;transform:translateX(-102%);...}` / `.palette-panel{right:0;transform:translateX(102%)}`，仅用 transform 移出视口；关闭态没有 `visibility:hidden`，HTML（index.html:91、343）也没有 inert 切换标记。≤780px 下 Tab 键会依次落入不可见抽屉内的几十个控件，形成"隐形焦点"（键盘/读屏在窄窗口桌面、外接键盘的平板上可达）。
- 修复：关闭态加 `visibility:hidden;transition:transform .28s var(--ease),visibility 0s .28s`，打开态 `visibility:visible`；或由 JS 在开合时切换 `inert` 属性（需 JS 侧验证当前 app-*.js 是否已有处理）。

### P1-5 `backdrop-filter` 无 `-webkit-` 前缀，iOS ≤17 全部失效
- 位置：`style.css:41`（.topbar）、`style.css:166`（.canvas-toolbar）、`style.css:224`（.loader-overlay）、`style.css:249`（.modal-overlay/.gallery-overlay）、`style.css:593`（.mobile-bar）
- 证据：`backdrop-filter:blur(12px)` 等五处均无 `-webkit-backdrop-filter`。Safari 18.0（2024-09）才支持无前缀版本；本项目注释大量针对 iOS（viewport-fit=cover、safe-area、dvh、16px 防缩放，见 index.html:5、style.css:570-592、633-634），说明 iOS 是主要目标平台，iOS 17 及更早（2026 年仍占相当存量）上顶栏/工具栏/弹层/移动底栏毛玻璃全部退化为纯半透明（rgba 兜底存在，可读但不符设计）。
- 修复：五处均补 `-webkit-backdrop-filter:blur(...)` 同值声明。

### P1-6 库存批量导入 textarea 无任何编程式标签（可访问名称缺失）
- 位置：`index.html:493-495`
- 证据：`<div class="field-label">粘贴文本（当前品牌：<span id="stockImportBrand">—</span>）</div>` 后紧跟 `<textarea id="stockImportText" ... placeholder="每行一条...">`。`.field-label` 是 div、无 `for`，textarea 仅靠 placeholder（WCAG 视 placeholder 不构成名称）——4.1.2 失败。对照同文件正确做法：`<label class="field-label" for="saveName">`（406 行）。
- 修复：将该 field-label 改为 `<label for="stockImportText">`（注意 span 仍可嵌在 label 内）。

### P1-7 触控目标过小：18px/22px 按钮低于 24px 最低标准，移动端补丁也仅 30–36px
- 位置：`style.css:470`（`.stk-stepbtn{width:18px;height:18px}`，库存 +/- 步进，高频触控流，780px 媒体块无放大）、`style.css:273`（`.gal-del{width:22px;height:22px}`，移动端仅改透明度 664 行）、`style.css:219`（`.pi-replace` 22px，移动端 626 行补到 30px）、`style.css:625-628`（.modal-close 36px、.img-remove 34px）
- 证据：WCAG 2.5.8（AA，2.2 起）要求 ≥24×24，移动最佳实践 44×44。18px 的 .stk-stepbtn 是库存录入界面的核心 +/- 控件，且该界面明确面向手机（stock-gallery 880px、触控注释）。
- 修复：`.stk-stepbtn` 至少 24px（建议移动端 32–36px）；`.gal-del`、`.pi-replace` 移动端提到 ≥44px 或用 `::after` 扩大命中区（`position:absolute;inset:-10px`）。

---

## P2（改进建议与升级机会）

### 语义与 a11y

- **P2-1** `index.html:103` — `<img id="imgThumb" alt="预览">`：alt 内容无信息量且与相邻 `imgName/imgDims` 重复。建议 `alt=""`（装饰性，名称由 105-106 行提供）或动态写入文件名。
- **P2-2** `index.html:123-146` — 三个质量模式卡片为单选组却用 `role="button" aria-pressed`（toggle 语义）；更准确是 `role="radiogroup"`（容器 122 行 `#modeGrid`）+ `role="radio" aria-checked`。同类：194-197 预设按钮（`<button data-val="29">29</button>`）仅 `.active` 类，无 `aria-pressed`，读屏不感知选中态，且可访问名仅为 "29"，建议加 `aria-label="设为 29 列"`。tier/metric/brand/maxcolors 网格由 JS 生成，需 JS 侧验证是否同样处理。
- **P2-3** `index.html:316` — `<canvas id="beadCanvas" aria-label="拼豆图纸">`：canvas 默认无 role，aria-label 暴露不稳定。建议加 `role="img"`（同文件 586、618 行的 cropCanvas/asmCanvas 已正确这么做）。
- **P2-4** `index.html:335-338` — 加载遮罩 `#loader` 及其 `loaderText` 无 `role="status"`/`aria-live`，长任务（大图 128 列生成）期间读屏无任何播报。建议遮罩加 `role="status" aria-live="polite"`。
- **P2-5** `index.html:380` — `.drawer-scrim` 可点击关闭但 `aria-hidden="true"`（交互元素对 AT 隐藏是反模式）；需确认 JS 提供 Esc 关闭作为键盘等价路径（需 JS 侧验证）。另 `index.html:439` — `role="tabpanel"` 的 `#galleryGrid` 无 `tabindex="0"`，键盘无法聚焦滚动面板。
- **P2-6** `index.html:96,109,241,251,258,264,268,272,283,303,306,309,365,383,387,391` 等装饰性内联 SVG 未标 `aria-hidden="true"`（仅 95、320 处标了）。按钮有文字兜底不影响名称，但会在 AT 树中产生噪声图形节点，建议统一补 `aria-hidden="true"`（或 `<svg focusable="false">`）。
- **P2-7** `index.html:315` — `role="application"` 会让读屏退出浏览模式，是重锤；aria-label 中已含操作说明属刻意设计，可接受，但建议在 JS 侧确认方向键/滚轮确有全键盘等价（需 JS 侧验证），并考虑提供图纸的文字摘要（色数/尺寸）作为替代。

### SEO 与 meta

- **P2-8** `index.html:16-22` — OG 集群缺 `og:site_name`、`og:locale`（zh_CN）、`og:image:width/height/alt`、`twitter:title`/`twitter:description`；全站无 `<link rel="canonical">`。`twitter:card content="summary"` 配 512×512 方图可行，但更适合做 `summary_large_image` + 专用横版分享图。注意保持 9-15 行注释所述"注入点必须在最前"的约束。
- **P2-9** `index.html:28-29` — 有 `apple-touch-icon` 与 `apple-mobile-web-app-capable`，但缺 `apple-mobile-web-app-status-bar-style`（建议 `black-translucent` 配现有深色主题）与 `apple-mobile-web-app-title`。

### 安全

- **P2-10** `index.html` 全文 — 无 CSP（meta 或文档化到 server.js 响应头）。积极面：零内联 script、零内联事件处理器、零外链脚本，源非常干净，具备上严格 CSP 的条件。建议在服务端配置 `default-src 'self'; img-src 'self' blob: data:; script-src 'self'; style-src 'self' 'unsafe-inline'`（本页 369/487/580/635 行仍有 inline style，见 P2-13），上 CSP 前需盘点 canvas/blob/worker 需求。

### 性能

- **P2-11** `fonts.css:7-32` — Fraunces `font-weight:300` 共 3 个 @font-face（vietnamese/latin-ext/latin），而 style.css 中 Fraunces 仅用 500（187）、700（202、252、504）、900（46）；300 无任何规则引用（unicode-range 使其不会被下载，无流量代价，但属死声明）。生成器 `tools/fetch-fonts.js` 可过滤未用字重。
- **P2-12** `fonts.css` 全文 — 升级机会：Fraunces 与 Spline Sans 上游都是可变字体，改用 variable woff2（每族每文字子集 1 个文件）可把"按字重重复下载同一文字子集"（Fraunces 500/700/900 latin 会下 3 次）降为 1 次，首屏后字体总请求与字节数明显下降。
- **P2-13** `index.html:369,487,580,635` — inline style（`style="font-size:11px;padding:6px 10px"`、`style="max-width:480px/560px/620px"`）。`.undo-btn` 类已存在（style.css:305）却仍内联；建议改为 `.modal--sm/.modal--md` 尺寸修饰类，兼收 CSP 收紧之利（P2-10）。
- **P2-14** `style.css:54,59,92,104,126,172,209?,271,309,331,344` 等约 15 处 — `transition:all`（如 `.beginner-toggle{...transition:all .15s}`、`.gal-card{...transition:all .2s var(--ease)}`）。低端机上会监听/触发所有可动画属性重绘，建议枚举具体属性（transform/border-color/background 等）。
- **P2-15** `index.html:69` — 唯一渲染阻塞 CSS `css/style.css?v=b68a6656` 属必要（防 FOUC），无问题；可选优化：对两个 latin woff2 加 `rel=preload`（当前 fonts.css 由 JS 注入 + swap，字体到达晚于首绘，属刻意取舍，preload latin 子集可再抢 100-300ms，注意与 immutable 缓存策略协同）。

### CSS 质量 / 死代码 / 重复

- **P2-16** `style.css:91-92` — 同一规则内重复声明：`.img-remove{width:26px;height:26px;flex-shrink:0;...;transition:all .15s;flex-shrink:0}`（`flex-shrink:0` 出现两次）。
- **P2-17** `style.css:532-536` — `@media(max-width:640px)` 的 asm 三条规则是死代码：780px 块（679-683 行，位于文件更后）在同条件下以同优先级覆盖之（`.asm-nav` padding 11px vs 12px 的差异恰证明覆盖发生，最终生效 12px）。建议删除 532-536 的 asm 部分。
- **P2-18** `style.css:655 与 659` — 780px 媒体块内 `.modal-body` 声明两次（`{overflow-y:auto;min-height:0;flex:1}` 与 `{padding:14px}`），应合并为一条。
- **P2-19** `style.css:285` — `.gal-tab{...border:none;background:transparent;...font-family:inherit}` 与 22 行全局 button 重置（`button{font-family:inherit;...border:none;background:none;...}`）重复，三处声明全是死代码。另 27 行 `[contenteditable]` 选择器在本项目 HTML 中无匹配元素（无害的预留）。

### 响应式与可读性

- **P2-20** `style.css:207,315,363,414,416,482` 等 — 9–9.5px 字号（`.stat-chip .lbl{font-size:9.5px}`、`.bc-sub{font-size:9.5px}`、`.pic-de{font-size:9px}`、`.cmp-hex{font-size:9.5px}`、`.cmp-de{font-size:9px}`）：中文字符在 9px 下基本不可辨（CJK 笔画密度高），建议正文性小字下限提到 10.5–11px。
- **P2-21** `style.css:8-20,29-32` — 升级机会：`:root` 加 `color-scheme:dark`，原生 select 弹层/checkbox/自动填充底色将随深色主题，替代目前仅 webkit 的 `::-webkit-scrollbar` 三件套；同时补 Firefox 的 `scrollbar-width:thin;scrollbar-color:var(--border) var(--bg-deep)`。

### PWA manifest

- **P2-22** `manifest.webmanifest:1-17` — 结构完整（name/short_name/description/lang/start_url/scope/display/background_color/theme_color/orientation/icons 含 maskable）。可补：`"id": "./"`（PWA 身份稳定性，避免 start_url 变更致数据失联）、`"dir": "ltr"`、`"categories"`、`"screenshots"`（安装横幅富化）、`"shortcuts"`（如"打开画廊"）。192 图标仅 `"purpose":"any"`，如要全形态可加 maskable 版本（512 已是 `any maskable` 合并声明，可行）。

### 其他

- **P2-23** `index.html:66-68` — `<noscript>` 只补字体加载，无"本应用需要 JavaScript"提示；JS 不可用时页面呈现完整 UI 但所有按钮失效，用户无从得知原因。建议 noscript 内追加一条横幅说明。
- **favicon.svg` — 7 行完整读取：结构良好（viewBox 32、渐变、4 豆点），无发现问题；可选加 `<title>` 供 AT，但作为 favicon 非必需。

---

## 统计

| 级别 | 数量 |
|---|---|
| P0（严重） | **0** |
| P1（重要缺陷） | **7** |
| P2（改进建议与升级机会） | **23** |

P1 分布：对比度 1、焦点可见 1、地标/标题 1、移动抽屉焦点 1、backdrop 兼容 1、表单名称 1、触控目标 1。
