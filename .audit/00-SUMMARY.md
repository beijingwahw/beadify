# Beadify 全库代码审计总报告

> **状态更新（2026-11-05）**：必修清单中的 **P0×1 + P1×33 已全部修复并验证**，逐条矩阵见 [13-P1-FIXES.md](13-P1-FIXES.md)。**P2×206 已全部处理完毕**（编号 205 条全部落地、未实施 0：含 2 条按审计可选路径以注释/文档形态落地，及 12-P2-9 golden-image 真浏览器比对——以 `GOLDEN_IMAGE=1` 环境门控 + 仓库外可选 playwright 的零依赖兼容形态实施，`npm run test:golden`，3 案例与基线逐位一致；另 1 条为 09 报告自身计数误差），门禁：lint 0 错 0 警、**全量 46 测试套件 + smoke 全绿（子进程运行器）**、golden 门 3/3 maxΔ=0、版本哈希已 bump、`npm audit --omit=dev` 0 漏洞；逐条矩阵见 [14-P2-FIXES.md](14-P2-FIXES.md)。

- 审计日期：2026-11-05
- 方式：只读逐行审计（未修改任何项目文件、未运行测试/构建/安装依赖）
- 覆盖：仓库全部源文件 **100% 逐行遍历**（约 15,700 行）。排除项仅：`public/fonts/*`（字体二进制）、`package-lock.json`（生成物）、`tools/oracle/appearance_reference.json`（生成的测试参考数据，按生成物抽查结构）。
- 抽查验证：总报告汇总前，对 14 条最高严重度发现逐一回到源码复核行号与代码证据，全部吻合（含 `brands.js:183-190` FULL/ORDER 双包装对象依据）。
- 依赖版本检查（npm outdated）：`@supabase/supabase-js` 2.112.3 → 2.119.0（minor，可升）；`eslint` 9.39.5 → 10.14.0（major，devDep）。Node 20 已于 2026-04-30 EOL，engines/CI 仍在维护无补丁运行时。

## 分组报告索引

| 报告 | 范围 | P0 | P1 | P2 |
|---|---|---|---|---|
| [01-server-core.md](01-server-core.md) | server.js / db.js / dev-server.js | 0 | 3 | 16 |
| [02-lib.md](02-lib.md) | lib/ 全部 9 模块 | 0 | 2 | 19 |
| [03-app.md](03-app.md) | public/js/app.js | 0 | 2 | 19 |
| [04-pipeline.md](04-pipeline.md) | pipeline / renderer / worker / colormath / colorscience / resample | 0 | 3 | 18 |
| [05-features-a.md](05-features-a.md) | app-stock / app-cloud / app-editor / advisor / cloud | 0 | 3 | 12 |
| [06-features-b.md](06-features-b.md) | app-export / app-assembly / appearance / app-shopping / compareimage / shoppingimage | 0 | 3 | 17 |
| [07-data-sw.md](07-data-sw.md) | brands / localdb / pdfwriter / sw / shared / sw-register | 0 | 2 | 13 |
| [08-html-css.md](08-html-css.md) | index.html / style.css / fonts.css / manifest | 0 | 7 | 23 |
| [09-config-deploy.md](09-config-deploy.md) | 3×schema / package.json / eslint / ci.yml / .env.example / README / deploy/ | 0 | 1 | 15 |
| [10-tools.md](10-tools.md) | tools/ 全部（含 oracle） | 0 | 1 | 22 |
| [11-tests-a.md](11-tests-a.md) | test/ 前 12 个大文件 | 1 | 3 | 22 |
| [12-tests-b.md](12-tests-b.md) | test/ 其余 29 个文件 | 0 | 3 | 10 |
| **合计** | | **1** | **33** | **206** |

## 总体结论

代码库整体质量**显著高于平均水准**：安全面（路径遍历三重防护、SQL 全参数化、timingSafeEqual、q 值感知编码协商、零依赖自研 RESP 客户端）、测试面（oracle 固定值、字节级 socket 断言、性质对拍）都有扎实的防御性设计。未发现公网可直接利用的注入/XSS/路径遍历/SSRF/认证绕过；前端 innerHTML 插值点当前全部来自打包静态品牌表，无可利用输入。

风险集中在六个主题：**①一项基准测试在损坏夹具上标定（唯一 P0）；②"删除≠撤回"与缓存记账失真；③协议/超时边界的资源回收（RESP 解析、pg 连接池）；④调色板切换窗口期的陈旧索引/token 竞态（导出崩溃、扫描串色）；⑤离线 PWA 升级路径可自毁离线壳；⑥a11y 系统性缺口（对比度/焦点/触控目标）**。

## 必修清单（P0 + P1 全 34 条）

### 安全（2）
1. **schema.sql:63** — `patterns public read` 整行放行使 anon key 持有者可经 PostgREST 读出全部 `del_token`，再走公开 DELETE 端点删任意图纸；`schema.sql:16-17` 与 README:235「泄露 anon key 也无法删库」的主张被端到端绕过。修复：del_token 改存哈希 / 列级 REVOKE / 拆旁表（三选一）。
2. **server.js:406-420**（P2 归入此处提醒）— POST 不校验 Content-Type、无 Origin 防线，跨站 `no-cors` text/plain 可写库（垃圾写入面）。非 `application/json` 拒 400。

### 服务端健壮性（5）
3. **lib/redis.js:62-68** — RESP bulk 长度未校验整数性：`$abc` → `len=NaN` → `subarray(NaN)` 返回整个缓冲 → `feed()` 同步死循环，worker 活挂死且 cluster 不重启（整进程 DoS）。加 `Number.isInteger` 校验走 destroy 路径。
4. **lib/localpg.js:163-178** — 查询超时只 race 弃等不取消查询，且 poolConfig 未开 `keepAlive`（pg 默认关）：网络黑洞可把 10 连接池钉死至 OS 级 TCP 超时，持续 504。开 keepalive + 超时后 `client.destroy()`。
5. **server.js:297-374** — PAT_CACHE 96MB 预算只计 raw，gzip/br/zstd 三变体不计入，最坏常驻 ~290MB（预算 3 倍），4G 盒有压力。变体长度计入预算。
6. **server.js:292/485-486/523** — DELETE 无法撤回已缓存内容：CDN immutable 一年 + 兄弟 worker L1 残留 + 同进程 GET/DELETE TOCTOU 把已删条目重新植入缓存。至少修复 TOCTOU（tombstone Set）。
7. **server.js:718-720** — share/SPA 主路由 catch 吞掉全部异常零日志，index.html 缺失时线上 500 无任何线索。补 `console.error(e.stack)`。

### 前端正确性（9）
8. **test/corebench.test.js:131（唯一 P0）** — ramp 夹具 `src[i*4+3]=255`（i 已含 ×4）：基准实际测的是 3/4 像素透明的条纹图，"v4 胜过 median-cut(≤0.98x)"阈值在损坏数据上标定（实测余量仅 4%）——错误信心。改 `src[i+3]=255` 并重新标定阈值。
9. **public/js/worker.js:53** — scanDone 回传实时 `PAL_TOK` 而非计算时快照（L42 快照了 pal 却漏了 token）：跨调色板切换的扫描，旧调色板分数被新 token 放行接受。入口快照 `const tok=PAL_TOK`。
10. **public/js/renderer.js:343/391-399** — exportCanvas 图例两处循环 `PAL[pi].name` 无陈旧索引防护（同函数珠子循环 L371 有防护且注释承认该状态真实发生）：调色板切换重生成窗口内导出直接 TypeError 崩溃。
11. **public/js/renderer.js:68** — setZoom 垂直锚点用整高（底边缘）、水平用半宽（中心），两轴不对称：每次按钮/键盘缩放视图纵向跳变约半个视口。改对称 `fy=(this._vh/2-ruler+this.panY)/cellz`。
12. **public/js/app-editor.js:209** — applySimplify 用 `renderer.setData` 绕过 `pushPattern()` 的视图旋转：旋转视图下「一键合并」底图与热图双重错位（doReplace:274 是正确写法）。改 `this.pushPattern()`。
13. **public/js/brands.js:216-221** — 混拼 convert 的 `t!==entry` 身份守卫恒真（STRICT 值来自 FULL 包装、UI 条目来自 ORDER 包装，永非同一对象）：自己品牌的珠被当作「严格跨品牌对照」返回，注释声明的不变量不成立。改用 `brand+code` 业务键比较或消除双包装。
14. **public/js/cloud.js:50-53** — `AbortSignal.timeout` 不可用（旧 Safari）且调用方未传 signal 时 fetch 完全无超时，违背「every call is bounded」承诺；`doSave` 的 finally 永不执行，保存按钮永久停在「保存中…」。AbortController+setTimeout 手工兜底。
15. **public/js/app.js:620-648** — 快捷键无修饰键守卫：Ctrl+T 触发 rotateView、Ctrl+R 触发 toggleRuler、Ctrl+=/0 浏览器缩放同时缩放画布（均无 preventDefault，双重动作）。字母/缩放分支前加 `if(e.ctrlKey||e.metaKey||e.altKey)return`。
16. **public/js/app-stock.js:428-433** — storage 事件触发全量 innerHTML 重建：多标签并发时另一标签保存会静默丢弃本标签正在键入、尚未 blur 提交的库存值与焦点。重渲染前保护 activeElement 或跳过。

### 前端体验/可靠性（8）
17. **public/js/app.js:1348-1366** — Pareto 扫描主线程同步执行 5 次全分辨率线性重采样（4096² 约 8400 万像素 JS 循环），大图冻结数秒且 Escape 无响应。分片让出线程或先降采样源。
18. **public/js/app-export.js:124/126** — 打印版 CSS 无 `print-color-adjust:exact`：浏览器默认「不打印背景」下表头白字白底、色板色块全空（色样列是打印页核心信息）。
19. **public/js/app-export.js:52-151** — exportPng/exportPrint 异步期间不禁用按钮，可重入触发重复 16M 像素同步绘制 + 双份 64MB blob（兄弟函数都有禁用纪律）。
20. **public/js/app-export.js:246 + app.js:1214** — 对照表弹窗打开时 undo/redo 只令牌自增杀掉流式填充而不重建：已插入的旧图纸用量行（或截断表）继续无提示展示——对照表是采购决策依据。
21. **public/sw.js:119-132** — install 永不失败 + activate 无条件删旧缓存：升级期断网/404 时新缓存为空仍清掉可用的离线壳，离线导航 resolve undefined 变硬网络错误。shell 缺失时 install 抛错保留旧版本。
22. **style.css:11** — `--text-mute:#6b5e54` 对深色背景仅 2.4–2.9:1（AA 需 4.5:1），被 20+ 处 9.5–11px 操作性提示文本大量使用，系统性对比度失败。调亮或改用已达标的 `--text-dim`。
23. **style.css:119** — `input[type=range]{outline:none}` 以 (0,1,1) 优先级压过全局 `:focus-visible`（:33）且无替代：两个滑杆键盘焦点完全不可见（WCAG 2.4.7）。
24. **index.html:73-323 / style.css:578-584 / style.css:41 等 / index.html:493 / style.css:470** — 无 `<main>`/`<h1>` 地标；移动抽屉仅 transform 移出屏仍可聚焦（隐形焦点）；`backdrop-filter` 五处无 `-webkit-` 前缀（iOS≤17 全失效）；库存导入 textarea 无可访问名称；18/22px 触控目标低于 24px 最低标准。

### 测试有效性（6）
25. **test/p3-core.test.js:163** — 恒真断言 `assert.ok(yields===0||true,'noop')` 且 yields 从未递增（死代码+死断言）。
26. **test/migrate.test.js:198-215** — 「schema.sql ↔ server.js 校验对等」块从未引用 server.js，期望公式为手抄常量：server 侧漂移时该「对等」测试依然绿色。
27. **test/localdb.test.js:121-228 + cloud.test.js / galhint / export-scale** — 全局 indexedDB/localStorage/fetch 替换无 try/finally：断言失败即泄漏（cloud 泄漏的是永不 resolve 的 hangFetch，会把一个回归级联成后续套件 120s 超时）。
28. **test/print-wait.test.js:59/65** — 只断言 `revoked===0`，app-export.js:137 的 10s 延迟 revoke（blob 泄漏防护卖点）零覆盖，且真实定时器泄漏进共享进程。
29. **test/worker.test.js:121-123 vs worker.js:16** — 实现明文声称「worker 与 sync-fallback 逐位一致」，却无任何 worker 结果 vs `Pipeline.process` 的对拍断言。
30. **test/localpg.test.js:234-239** — SIGTERM 优雅退出断言 `code===0` 未做 Windows 适配（cluster.test.js 已接受 `[0,1,null]`），本机配 DATABASE_URL 跑 integration 必挂。

### 工具/运维（4）
31. **tools/oracle/_dbg_pipeline.mjs（整文件）** — 626 行调试副本全仓零引用，已与生产线 pipeline.js 整体分叉并残留 `__dbg` 插桩：核心算法双份维护漂移风险。删除或机制化生成。
32. **schema.local.sql / schema.sqlite.sql** — name≤80、thumb≤100KB、data 长度匹配等完整性兜底只存在于 schema.sql 的 RLS 插入策略，另两份完全缺失，README:56「约束一致」不实。
33. **package.json:9 + ci.yml:26** — Node 20 已 EOL 半年，engines `>=20.19` 与矩阵 `[20,22,24]` 仍在维护无补丁运行时。抬到 `>=22.13`、矩阵 `[22,24]`。
34. **deploy/（nginx 证书无自动续期）** — 3 个月有效期证书靠人工提醒，到期即全站 TLS 中断（nginx.conf:11-12）；配套：nginx 无 default_server 兜底、systemd 未设 StartLimit、actions 未锁 SHA。

## 升级机会 Top（从 206 条 P2 中提炼）

1. **依赖/运行时**：supabase-js 2.112.3→2.119.0；Node 下限抬至 22.13；加 `packageManager` 字段；CI 加 audit-ci + Dependabot + actions 锁 SHA。
2. **性能**：colormath/pipeline 每像素 6+ 次 `Math.pow` 建 256 项 LUT（resample.js 已有现成范式，预期 dither 主循环省 20-40%）；OG 渲染移 worker_threads；sqlite busy_timeout 在 cluster 下降到 1-2s；worker 入站像素改 transferable 零拷贝。
3. **前端**：字体改可变字体 woff2（3 次下载→1 次）；`transition:all` 15 处枚举具体属性；大图 `_srcPixels` 超 2048 先降采样（省 ~134MB 峰值）。
4. **架构**：localpg/sqlite 的 Builder 90 行重复抽基类；三份 schema 以单一源生成；test/run.js 改每文件子进程执行（根治全部全局泄漏类问题）；bump-version 临时文件+rename 原子落盘。
5. **算法**：perfect 档直呼 matchAt（当前与 medium 只差 dither，匹配输入被 4-bit LUT 量化）；洪泛区域均值改线性光域；CIE94 预筛界加安全系数。

## 做得好的（值得保持的设计，防"修复"时误伤）

- static.js `resolvePublic` 解码失败/NUL/规范化严格前缀三重防护；pgrest 全参数化 + ident 白名单；sqlite 拒绝 DB 落 public/。
- timingSafeEqual 删除令牌比较、401→404→403 顺序、限流先于 body 读取。
- CIEDE2000 逐项对照 Sharma 2005 无误；sRGB↔Lab 断点连续；蛇形 FS 扩散核镜像正确；resample.js box 权重精确。
- appearance.js Hellwig 与 colour-science oracle 逐点比对最大相对误差 6.3e-4（含 −0.305 口径核实——勿"修正"为 −2.05，否则 J 偏差 21-26%）。
- worker jobId/palTok 双闸、多标签 localStorage 品牌级合并、SW claim 防刷新循环、PDF 字节格式逐项正确。
- 测试的 oracle 固定值/性质对拍/字节级断言水准远高于平均。
