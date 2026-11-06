# Beadify 第二轮全库复审报告

> **状态更新（2026-11-06，第二轮修复后）**：本报告的 **P1×13 与 P2×93 均已全部修复并验证**，
> 逐条矩阵见 [16-RE-AUDIT-P1-FIXES.md](16-RE-AUDIT-P1-FIXES.md) 与
> [17-RE-AUDIT-P2-FIXES.md](17-RE-AUDIT-P2-FIXES.md)。P2 轮门禁：lint 0 错 0 警、
> 全量 48 测试套件 + smoke 全绿（含 CI 新增 golden 可选 job 与 17 个套件的回归扩展）、
> 版本哈希已 bump。**本报告全部 106 条（P0×0 / P1×13 / P2×93）就此闭环。**

- 日期：2026-11-06
- 方式：13 个并行只读审查代理对全部 112 个源文件 100% 逐行遍历（约 27,300 行，不含 `public/fonts/*`、`test/golden/*` 二进制基线、`package-lock.json`、`tools/oracle/appearance_reference.json` 生成物）；主线对 13 条 P1 逐条回源码复核（12 条完全吻合、1 条吻合但定性调整，见 P1-9）；全程零文件修改。
- 基线验证（主线亲测）：`npm run lint` 0 错 0 警；全量 46 测试套件 + smoke 全绿（exit 0）；`npm outdated`（官方 registry）零输出——依赖全量最新（supabase-js 2.119.0、eslint 10.14.0、engines ≥22.13、packageManager 已落地，上轮升级 Top 全部兑现）。`npm audit` 因 npmmirror 镜像不支持 advisory API 本地不可用（环境限制）。
- 结论：**P0×0 / P1×13 / P2×93**。上轮 34+206 修复经逐项回归验证**无回归**（见文末）；本轮发现全部为新问题或上轮修复的残留边界。

## 与上轮的关系

上轮必修清单的安全主张「泄露 anon key 也无法删库」对**存量行**仍不成立（P1-9）；上轮 CT 门禁修复挡住了写入但把限流顺序留在了门禁之前（P1-1）；上轮 del_token 哈希、SW 升级守卫、brands 业务键、tombstone、variant 记账等其余修复均验证无回归。

---

## P1 清单（13 条，全部经主线复核）

### 服务端（3）

**P1-1 · server.js:576-585 — 写配额在 Content-Type 门禁之前被消耗，恶意页面可跨站锁死受害者保存功能 1 小时**
`rateLimit('w:'+ip, 10, 1h)`（576 行）先于 CT 校验（582-585 行）执行，而 578-581 行注释自认 CT 门禁的威胁模型正是「跨站 no-cors text/plain 骑受害者 IP」。simple request 无预检：受害者访问任意恶意页面 → 10 个垃圾 POST 烧光写配额 → 本人 1 小时内保存全 429。同文件 692-694 行对 405/读配额做过同样的顺序修正，此处自相矛盾。**修复：CT 校验（零成本、无状态）提到 rateLimit 之前。**

**P1-2 · lib/static.js:339 — catch 仅识别 ENOENT/EISDIR，POSIX 下「文件下的路径」ENOTDIR 落入 500**
`/app.js/x` 在 Linux 返回 ENOTDIR，不满足 339 行条件 → 345 行 console.error + 500。公网任意 URL `/已存在文件.js/后缀` 可刷错误日志（日志洪水），本应 404/SPA 回退；Windows 返回 ENOENT 走 fallback，两平台行为分裂。**修复：条件加 `err.code==='ENOTDIR'`，按有无 extname 分流 404/serveShell。**

**P1-9 · schema.sql:69 — 存量明文 del_token 仍可被 anon key 读出，击穿文件头自声明不变量**
公开读策略 `FOR SELECT USING (true)` 无列级限制；schema.sql:13-15 自认存量行可能明文、server.js:246 对非 `sha256:` 值明文直比。链条：泄露 anon key → PostgREST SELECT 存量明文 token → 公开 DELETE → 明文比对通过 → 行被删除。22-23 行 "never delete rows" 仅对已哈希行成立。上轮 13-P1-FIXES 已声明「存量行按明文比对直至删除」为知情取舍，但线上无回填脚本、主张与事实持续矛盾，本轮升级为必修。**修复：一次性回填 `UPDATE patterns SET del_token='sha256:'||encode(sha256(del_token::bytea),'hex') WHERE del_token NOT LIKE 'sha256:%'`（Supabase 自带 pgcrypto），同时修正头注。**

### 前端正确性（7）

**P1-3 · app.js:1113-1131 — clearImage 不作废在途生成任务，迟到的 worker 结果「复活」已删图片**
clearImage 不 `jobId++`/不清 `_genTimer`/`_pendingJob`；worker done 门 `m.jobId===this.jobId`（314 行）仍匹配 → applyResult 重新显示画布、启用导出、置脏 beforeunload；watchdog `_workerFailed`（1195-1217）还会 re-dispatch 二次落地。对照 restoreState（app-cloud.js:39）有完整对称处理。**修复：clearImage 补 `this.jobId++;clearTimeout(this._genTimer);this._pendingJob=null;`**

**P1-4 · app.js:1239 vs 1244 — generate 在 showLoader 之前同步执行重采样，首帧无反馈的主线程阻塞**
`new ImageData(this._gridPixels(...))`（1239）先于 `showLoader`（1244）；`_gridPixels`→`_srcPixels` 首次调用同步跑 `_capSourcePixels` 的 4096²→2048² 线性重采样（1288-1293），此后每次生成再同步跑 2048²→grid 全量平均。大图首次生成冻结数百 ms~1s 且 loader 未绘制；同库 `_buildScanJobs`（1582-1598 注释）已承认该类循环会「冻住页面」并改分块，generate 主路径未做。**修复：先 showLoader + 双 rAF 再重采样，或把 cap+downsample 移入 worker。**

**P1-5 · app-export.js:60/133 — `_resultPalTok` 在 undo/恢复存档路径后误报，合法导出被错误拦截**
`_resultPalTok` 仅在 applyResult 链盖章（grep 证实赋值点只有 app.js:332/1332/1363）；`_applySnapshot`（app-editor.js:250-266）与 `restoreState`（app-cloud.js:36-57）`_alignPalette` 重对齐并替换 result 后不盖章 → 从图库/分享载入图纸后导出 PNG/打印被「调色板已切换，请重新生成」拦截；对加载图纸重新生成会基于重建伪源图再量化，质量损失。**修复：两处末尾补 `this._resultPalTok=this._palTok`。**

**P1-6 · pdfwriter.js:68-69 — 图例文字继承色板 swatch 填充色且色块无描边，白色/浅色珠图例在白纸上不可见**
68 行 `rg ... re f` 设置填充色后，69 行 `BT ... Tj ET` 未复位填充色（PDF 文字用当前填充色绘制，无 q/Q 隔离）。白色（拼豆最常用底色）、奶油色的「编号 × 数量」近白色打印不可读，色块本身也无轮廓——该颜色用量信息整体丢失；封面与每板图例（legendOps 两个调用点 79/88/134）同样受影响。**修复：Tj 前插 `0.15 0.15 0.15 rg`；swatch 追加 `0.75 0.75 0.75 RG 0.5 w ... re S` 描边。**

**P1-7 · app-stock.js:438-453 — loadStockProfile 的「全量替换」前提永不成立：载入档案实际只覆盖当前编辑品牌**
`renderStockGrid:188` 无条件调 `stockMapFor(b)`，后者（33-39 行）无条件把品牌加入 `_stockDirtyBrands`；档案下拉唯一入口 `openStock` 必先 renderStockGrid。449-450 行替换 `stockData` 后调 `saveStockData`，此刻 dirty 必非空 → 21-27 行合并分支：重读 localStorage 旧值、只覆盖 dirty 品牌，档案中其余品牌被丢弃——与 448 行确认框「覆盖当前库存」承诺及 16-19 行注释意图直接矛盾（`exportStock` 只读路径同样标 dirty）。**修复：`loadStockProfile` 在 `saveStockData()` 前显式清空 `_stockDirtyBrands`；根治是 renderStockGrid 只读取 map、仅真实编辑路径标 dirty。**

**P1-8 · app-editor.js:226-230/266-280 — 颜色替换是唯一缺陈旧调色板防护的结果消费方**
Ctrl+Z/Y 先于 overlay 门控执行（app.js:703-707 注释自认）；`_applySnapshot` 换调色板但 `_refreshResultOverlays` 不刷新 replaceOverlay。此时 `_replaceFrom` 与 colorPicker 指向旧调色板：`openReplace` 229-230 行 `PAL[fromIdx].hex` 或 `doReplace` 279 行 `P[from].name` 在新调色板更短时 TypeError；索引恰好范围内则把语义不同的颜色静默替换进图纸并持久化。另一路径：品牌切换重生成期间点旧列表「换」。代码库同类消费方（onHover/renderer.js:149/190、getColorCounts、worker tok 门）全部设防，唯独此链路裸奔。**修复：openReplace/doReplace 入口校验 `PAL[idx]` 存在且 from 仍在 result 中，否则关闭对话框；把 replaceOverlay 纳入 `_refreshResultOverlays`。**

### 工具（1）

**P1-10 · tools/backup-sqlite.js:86/106-107 — 同毫秒撞名重试产生脱离清理正则的 `-1-2` 双后缀孤儿；`-N` 后缀字典序使 `--keep` 紧张时先删刚校验通过的新快照**
86 行 `target.replace` 作用在已带 `-1` 的 target 上产出 `…-123-1-2.db`；BACKUP_RE（48 行）只允许单个 `(-\d)?` → 106 行 prune 永不匹配该文件（孤儿累积）。排序上 `'-'(0x2D)<'.'(0x2E)`：`…-123-1.db` 排在 `…-123.db` 之前，`--keep 1` 时 `slice(0, len-1)` 恰删掉新后缀快照、保留旧基名快照，111 行仍报 "backup ok"。**修复：后缀一律从原始时间戳基名重算；BACKUP_RE 放宽 `(-\d+)?` 或 prune 改按 mtimeMs 排序。**

### 测试有效性（2）

**P1-11 · test/run.js:17-25 — POSIX 分支 killTree 只杀直接子进程，隔离承诺在 Linux/macOS CI 落空**
头注释（8-10 行）自认「plain kill() orphans the grandchild servers」，但 POSIX 分支用的正是 `proc.kill('SIGKILL')`（树杀仅 win32 `taskkill /T` 成立）；runner 也不转发 SIGINT/SIGTERM。超时套件的孙进程（e2e server.js、mock-redis）在 GitHub Actions（Linux）上成孤儿继续持端口——正是 helpers.js:5-8 记载的「孤儿服务器毒害下一套件」故障模式。**修复：spawn 加 `detached:true`，杀 `-pid` 进程组；runner 加 SIGINT/SIGTERM 转发。**

**P1-12 · test/cluster.test.js:236-242 — e2e 环境未剥离 SQLITE_PATH，「db-off」前提可被开发机环境击穿**
env 只置空 `SUPABASE_*`/`DATABASE_URL`（空串 falsy），未删 `SQLITE_PATH` → dbMode 落选 sqlite → 258-260 行 `health.db===false` 断言在导出过 SQLITE_PATH 的机器上必挂，报错点远离根因。helpers.js 已有现成 `dbEnvClean`（server.test.js:40-44 在用），唯此套件漏防。**修复：改用 `dbEnvClean(process.env)` 叠加本套件变量。**

**P1-13 · test/server.test.js:281-295 — 写限流驱动循环白名单不含 503，「独立性」注释不成立**
287 行只允许 `[200,400,429]`；前面恰好发满 10 个 POST 才使循环首请求即 429。任何未来编辑删掉前面任一 POST，循环首个请求被限流放行 → db-off 服务器返回 503 → 在远离根因处失败；280 行注释 "independent of how many POSTs earlier sections sent" 只对「多发」成立。**修复：允许 503 但不重置 `w429`，或先显式打满写桶。**

---

## P2 清单（93 条，按主题分组）

### A. 服务端健壮性 / HTTP 语义（9）

- [P2] server.js:694/841 — HEAD 在 `/api/patterns*`、`/api/og/*` 一律 405，违反 RFC 9110 §9.3.2；`/api/health` 却放行——路由入口把 HEAD 归一为 GET 即可。
- [P2] server.js:846-852 — OG 缓存命中被 `requireDb()` 前置阻塞：DB 30s 退避期内已缓存图片也 503 且白耗读配额；把 OG_CACHE 命中分支移到 requireDb 之前（与 pattern L1 设计对齐）。
- [P2] server.js:537-554 — LIST_CACHE 仅 32 条目上限、无字节预算（PAT/OG 均有）：敌手种入满额 thumb（POST 允许 100k 字符×60 条/页）+ 32 个游标键重放，可占驻 ~192MB/worker；补字节预算或 thumb 上限降到 32KB。
- [P2] server.js:889-895/329-336 — readShell/shellHints 两次独立句柄 stat→read，部署换文件瞬间 ETag/压缩键与字节错配（lib/static.js:131-145 已修同类并注明，server.js 未跟进）；改单 fd fstat+read。
- [P2] server.js:1047-1053 — `MAX_CONNECTIONS<16`、`REQUEST_TIMEOUT_MS=0` 等显式低值被 Math.max 地板静默改写，违背「配置错误要响亮失败」原则（db.js:17-19）；intEnv 的 min 与地板对齐或打日志。
- [P2] server.js:869-881 — 未设 PUBLIC_ORIGIN 的直连部署中任意 Host 头进 og:image 绝对 URL（escHtml+HOST_RE 已防逃逸，缓存投毒面需按 Host 键控 CDN；知情设计，建议生产强制 PUBLIC_ORIGIN + 告警日志）。
- [P2] db.js:111-123 — supabase 模式 `getSvcDb()` 无视 closeDbs 闩锁，排水期间可重建 service 客户端（local/sqlite 路径受 113 行保护）；开头补 `if(closed)return null`。
- [P2] db.js:20-29 — intEnv 接受小数：`PORT=3000.5` 在 listen 处同步抛裸 RangeError（非异步 error 事件，1062 行处理器接不住）绕过统一错误处理；补 `Number.isInteger` 分支。
- [P2] dev-server.js:34-40 — send 从不设 content-length，全部 chunked；dev/prod 行为漂移点（HEAD/代理/预加载语义不可复现）。

### B. lib 基础设施（9）

- [P2] lib/redis.js:55-60 — RESP 整数回复未做整数性校验：`:abc` → NaN 流入 ratelimit `n<=limit` 恒 false → 该键 fail-closed 拒绝且无协议错误暴露；对齐 70 行 bulk 的 `/^-?\d+$/` 校验。
- [P2] lib/redis.js:24-26 — decodeURIComponent 未包 try：`redis://us%zz:…` 抛裸 URIError 而非自解释的 'invalid REDIS_URL'。
- [P2] lib/redis.js:33-40/133-137 — exec 只校验批次形状不校验单条命令为数组：字符串命令按字符迭代成畸形帧 → 槽位永不结算 → 假 dead-link 判定销毁健康连接。
- [P2] lib/redis.js:129-132 — 注释宣称 "Errors are typed"、实现全为裸 Error 无 code；挂 `.code` 或修注释。
- [P2] lib/static.js:316-318 — 可压缩类型 304 缺 `Vary: Accept-Encoding`（serveShell 275 行带、200 路径 322 行有）：共享 ETag 下中间缓存可能把新鲜度更新到错误编码变体（RFC 9110 §15.4.5）。
- [P2] lib/static.js:329-332 — 普通路径压缩失败直接落外层 catch 变 500，违背 serveShell 284-289 的 identity 降级原则；加 `.catch(()=>send(…buf…))`。
- [P2] lib/querybuilder.js:72 — thenable 每次 then 都重新 exec：二次 await 双执行 SQL（insert 双写陷阱）；惰性缓存 promise。
- [P2] lib/querybuilder.js:38-44 — `delete().select()` 把 _kind 翻转为 select，DELETE 静默变 SELECT（仅豁免 insert）；补 delete 豁免 + RETURNING 用列清单。
- [P2] lib/pgrest.js:44-49 — term() 递归无深度上限，深嵌套 `and(and(...` 栈溢出且抛点在 exec 的 try 之外（当前调用面经白名单不可达，潜伏缺口）；加 depth 上限 32。

### C. SQLite/pg 运维（4）

- [P2] lib/sqlite.js:101-131 — 构造中途抛错句柄泄漏（无 try/close）；且 `journal_mode=WAL` 先于 `busy_timeout`：多 worker 冷启动竞态可抛 SQL_BUSY → 每次重试泄漏一个 fd + 30s 503 窗口。busy_timeout 前移 + try 包裹。
- [P2] lib/sqlite.js:95-99 — public/ 守卫 `path.relative` 在 Windows 不做大小写折叠：`PUBLIC\db.sqlite` 绕过守卫且静态服务照样可 GET（连同全部 del_token）；realpath 或 toLowerCase 后再比。（复核注：依赖「运营者把库指进 public」前置失误，故 P2 顶格，建议同时在静态层拒 `*.sqlite*` 后缀兜底。）
- [P2] lib/localpg.js:162-163 — pool idle 错误 `()=>{}` 完全静默：DB 重启/NAT 断链/认证过期不可观测；补 `console.error('pg pool idle error:', e.message)`。
- [P2] lib/ogpool.js:144-147 — stop() 立即 reject 队列任务，与头注「queued+active 都在有限窗口排空」矛盾；修注释或实现。

### D. 前端竞态 / 状态一致性（9）

- [P2] app.js:411-416 — 滑块拖动停顿 ≥400ms 再松手：debounce 先触发、change 再触发，连续两次 generate + undo 栈多一层无意义快照。
- [P2] app.js:1074-1110 — loadFile 提交新图不清旧 result/undoStack：跨图 Ctrl+Z 把 A 图网格贴在 B 源上（显示/导出与源不符）。
- [P2] app.js:1195-1221 — respawn 后 worker 仍为 null 时直接 return：任务悬挂、loader 永不消失（`_genTimer` 已清、无兜底唤醒）；改走 `_fallbackToSync`。
- [P2] app.js:1532-1543 — openScan 不发 scanCancel：叠加扫描时旧任务在 worker 队列跑完（回包靠 seq 丢弃但计算不省），拖慢后续 generate。
- [P2] app.js:673 — Escape 关裁剪框与「跳过」语义不一致（后者自动 generate），且两路径都不释放 `_cropSrc`（最高 4096² 工作副本长期持有）。
- [P2] app-cloud.js:98-124 — loadShared 无并发序号防护：URL 自动加载与用户点击交错时慢响应覆盖后发加载（画廊已有 `_galSeq` 等价机制）。
- [P2] app-cloud.js:303-321 — 删除与「加载更多」分页竞态：在途分页响应把已删卡片重新 append（幽灵卡，点击报加载失败）。
- [P2] app-cloud.js:325-361/247-254 — saveLocal 与删除按钮异步期间不禁用：双击产生重复存档 / 重复 DELETE 报「删除失败」误导。
- [P2] app-stock.js:21-28 — 合并分支把「存储不可读」当空对象回写：`beadify:stock:v1` 损坏时一次普通编辑永久清掉其它品牌库存并覆盖损坏串（丧失手工修复机会）；`latest===null` 时中止合并走全量写。

### E. 前端 UX / a11y（8）

- [P2] index.html:165-188 — 质量模式 role="radio" 组无 roving tabindex、无方向键导航（同页 gal-tabs 已正确实现）；读屏听到 "radio, 1 of 3" 后方向键无反应。
- [P2] index.html:20/30-31 — 默认 og:image（512² 方图）与静态声明 1200×630 不符，按尺寸裁切的抓取器可能渲染异常。
- [P2] index.html:129/391 — 两个互补地标 `<aside>` 均无 aria-label，读屏地标列表无法区分。
- [P2] index.html:393 等 — 标题 h1→h3 跳级（唯一 h2 在空状态；8 个弹窗标题全 h3）。
- [P2] style.css:570 — `.stat-chip .num.hot` 前景 #e8554e 对 #2a2420 实算 4.26:1（16px/700 未达 large-text 门槛，AA 需 4.5）；提亮至 ~#f0685f。
- [P2] style.css:276/359/405/506 — 文本类控件 `outline:none` 特异度同分且源序靠后，压过全局 `:focus-visible`（range 已修同类，这四处漏）：键盘焦点仅剩 1px 边框变色，低于项目自身标准。
- [P2] style.css:505-506/668 — `.stk-input`（11px）未纳入 ≤780px 的 iOS 16px 字号防缩放规则：iPhone 聚焦库存格自动放大视口。
- [P2] sw.js:222-225 — 子资源「未缓存+离线」路径 respondWith 兑现 undefined（导航分支已修合成 503，此处未对齐；无功能退化，丢统一离线反馈）。

### F. 渲染 / 导出 / 性能（9）

- [P2] renderer.js:218-221 — `_drawHeat` 可视下界未做标尺修正，与 `_drawHighlight`（201 行已修）不一致：显示标尺时尺条下方 ~22px 热力覆盖缺失。
- [P2] renderer.js:125-135/378-380 — 后备画布与导出画布可同时各占满 16M 像素（~128MB+）：低端手机单次点击触发的最高内存路径；导出后显式置 `width=0` 或按需选 sc。
- [P2] renderer.js:346-429 — 导出 PNG 无 pHYs/DPI：72dpi 解释下 100% 比例打印物理尺寸失控（~2×），需手工缩放；注入 12 字节 pHYs chunk。
- [P2] app-export.js:149-198 — 打印流程 createObjectURL 之后抛异常则 blob URL 永不 revoke（两处成功分支的 setTimeout 之外无兜底）；finally 中按 revoked 标记补 revoke。
- [P2] app-export.js:82-99 — exportCsv 缺兄弟导出按钮的 busy 禁用纪律（双击两份 CSV + 两个 10s blob URL）。
- [P2] app-editor.js:320-323 — 点色卡行「换」按钮连带翻转该色 pin：stopPropagation 撤不回先注册的兄弟监听器；开头加 `closest('.pi-replace')` 短路。
- [P2] app-editor.js:64/96-98/335 — 正方形锁定的裁剪拖拽以包围盒左上角收缩而非保持固定对角（ne/nw/sw 拖拽固定角滑走，与 oppOf 注释承诺不符）；截方后按 oppOf 重算 x/y。
- [P2] pipeline.js:724/567-569 — 抖动循环每像素 3 次 linearToSrgb255（各含 Math.pow）再经 LUT 转回线性：linear→8bit→Lab 量化往返；`CM.linearToLab` 现成绕过（advisor 已用），perfect 档提速 + 消除 ≤0.5/255 量化。
- [P2] pipeline.js:577-582/445-447 — 研究度量（oklab/itp/hellwig）每像素 1-2 个 boxed triple 分配（de2000 路径已消灭）；补 `*Into` 变体。

### G. 性能 / 内存（其余）（5）

- [P2] pipeline.js:494-521 — basic 档缺货路径 availRgb 无 memo：常用珠耗尽后每像素全调色板 O(n) 扫描复活（508-511 注释声称已消灭的 25M 距离计算）；按（颜色键, 库存版本）memo。
- [P2] pipeline.js:606-616 — medium 档 1MB LUT 每次 process 重建、不跨调用复用；按 (palTok,metric,gamut) 挂调用方缓存。
- [P2] resample.js:12-14 — 重复构建 256 项 LUT（colormath SRGB_LIN_LUT 同一张表）；直接复用导出。
- [P2] app.js:32/1123/1728 — pinnedColor 双轨：`state.pinnedColor` 是永不读写的死字段，实际全走实例属性；删除或收敛，防后续持久化 state 时漂移。
- [P2] app.js:386-387 — window 级 drop 无条件 preventDefault：文本无法拖入任何输入框（含库存导入文本域）；仅当 `dataTransfer.files.length` 或目标非可编辑元素时拦截。

### H. 数据 / schema / 注入兜底（4）

- [P2] schema.sql:83-84（local:45-48 / sqlite:61-64 同）— 插入策略数据校验只匹配长度不匹配 base64 字母表，与 validPatternData「同一法则」注释不成立；绕过 API 直写仍可落定长垃圾；策略加 `~'^([A-Za-z0-9+/]+={0,2}|v2:…)$'`。
- [P2] schema.sql:24-45 — 五个 CHECK 只绑定新建表：ALTER 升级的存量表永远拿不到 grid/tier/mode/max_colors 兜底；DO 块按 pg_constraint 探测补齐或头注声明局限。
- [P2] schema.sql:74-90 — 插入策略不固定 created_at：泄露 anon key 可伪造任意时间戳永久置顶画廊并使分页游标失真；策略加 `created_at >= now()-interval '1 minute'`。
- [P2] ogimage.js:53-59 — `parseInt` 部分解析使「非法 hex 必然抛错」契约不成立（`'1zz'`→1 静默错色）；先全串正则再 parseInt。

### I. 部署 / CI / 运维（7）

- [P2] deploy/nginx.conf:114 — 注释称 server.js 上限 6MB，实际 MAX_BODY=512KB；`client_max_body_size` 收到 1m 免为注定 413 的请求白 buffering 8MB。
- [P2] deploy/acme-renew.service:24 — 续期未带 `-w` webroot（nginx 80 vhost 的 ACME 短路成摆设）+ 与 README:114 证书有效期口径矛盾（60 天 vs 3 个月）；显式 `-w /var/www/certbot` 并统一口径。
- [P2] deploy/acme-renew.service:20-27 — root 每日联网任务零沙箱指令（对照 beadify.service:28-51 完整加固）；补 NoNewPrivileges/ProtectSystem=strict+ReadWritePaths/PrivateTmp。
- [P2] deploy/nginx.conf:72-86 — www vhost 未显式 ssl_protocols（仅主 vhost 95 行有）：配置被拷到老 nginx 时 www 握手可能回落 TLS1.0/1.1；补一行声明。
- [P2] .github/workflows/ci.yml:11-13 — workflow 级 concurrency 组按 ref 聚合且 cancel-in-progress：同分支 push 会砍掉手动 dispatch 的 preheat --warm；组键加 event_name 或 preheat 独立组。
- [P2] .gitignore:11-13 — 缺 `*.db-journal` 与 `test/golden/*.actual.png`：`git add -A` 可能误提交含 del_token 哈希的日志边车或大调试 PNG。
- [P2] README.md:64 — 「建议开启 RLS（文件内有示例）」与 schema.sql 实际（无条件 ENABLE+建删策略+REVOKE）不符；改为「执行 schema.sql 即自动启用」。

### J. 工具链（7）

- [P2] tools/backup-sqlite.js:84-88 — existsSync 判冲突无法识别 VACUUM 半途失败的部分写文件：磁盘满时一轮产生 3 个损坏快照且后续从不复检；进入重试前校验魔数/quick_check。
- [P2] tools/bump-version.js:203-207 — 逐文件 tmp+rename 无 fsync、tmp 名固定 `.tmp-bump`（并发互踩）：头注「不可能混合态」强于实际；tmp 名加 pid + 措辞降级。
- [P2] tools/fetch-fonts.js:151-156 — 提交阶段字体先 rename、css 后写：窗口内混合态被 immutable 年缓存钉死；上游改名/删除的子集永不清理；css 先写或两步连写 + 未引用清理。
- [P2] tools/migrate-supabase.js:126-140 — 5xx/429 重试时首次响应 body 未消费/取消：每失败泄漏一个 undici socket 至 30s；丢弃前 `res.body.cancel()`。
- [P2] tools/migrate-supabase.js:212-217 — `--ids-file` 回滚清单只在全部页成功后写：页中途失败时本 run 已插入行无回滚依据；改增量 append。
- [P2] tools/gen-xref.js:83 — 外部数据集 color-name 值未校验直接内插进生成 JS 单引号串：上游被污染时可注入 brands.js 代码块；输出前校验 `/^[A-Z0-9-]+$/`。
- [P2] tools/gen-icons.js:34-36 与 oracle/gen_reference.py:93 — 裸 writeFileSync/write_text 非原子（截断 PNG/写坏 ground truth）；tmp+rename / os.replace。另 requirements.txt 只锁 colour-science 未锁 numpy（头注声称全锁）。

### K. 测试有效性（15）

- [P2] test/cluster.test.js:277-278 — EVAL「原子挂窗」断言只看命令形状不比对脚本正文：WINDOW_SCRIPT 改坏则限流整体退化而全部测试仍绿（mock 循环自证）；导出 WINDOW_SCRIPT 断言 `x.cmd[1]===WINDOW_SCRIPT`。
- [P2] test/localpg.test.js:317/359 — `resolve(assert.fail(...))` 反模式：实参求值同步抛，promise 永不 settle，以 uncaughtException 崩套件而非清晰断言。
- [P2] test/dbapi.test.js:340-344 — list 微缓存失效断言因果归属错误：观察到的失效由更早 DELETE 造成，TOCTOU 写路径什么也没钉住；先重建缓存项再断言写使其失效。
- [P2] test/sqlite.test.js:388-399 — sqlite 后端 DELETE 负路径零覆盖（错 token 403/哈希重放仅 supabase mock 钉住）；补真实 sqlite 行用例。
- [P2] test/sqlite.test.js:426-433 — Windows `srv.kill()` 异步终结与立即 rmDb 竞态，临时库三件套可能静默残留（注释为 admin 句柄处理了同类锁问题）。
- [P2] test/corebench.test.js:204-210 — farRatio≥0.5 距实测最差 0.60 仅 17% 余量，高负载 CI 偶发假失败；降级为记录或删除除断言。
- [P2] test/p3-backend.test.js:23-36 — 四台 e2e 服务器未过 dbEnvClean：开发者导出 SUPABASE_URL/DATABASE_URL 时多处断言环境依赖性失败（og.test.js 已示范正确做法）。
- [P2] test/p3-backend.test.js:135-145 — 刚批评完 `entries===48` 魔数又硬编码 ENC_CACHE 上限 48（lib/static.js 未导出）；导出常量后引用。
- [P2] test/p3-backend.test.js:36 — stopServer 的 4s SIGKILL 兜底 timer 退出后不清除不 unref：套件白等最长 4s；exit 回调 clearTimeout。
- [P2] test/p3-backend.test.js:170-175 等 — 三处注释声称「runner 同进程执行套件」与现实相反（每文件独立子进程）；更正防误导。
- [P2] test/galhint.test.js:144-147 — finally 里 delete 而非恢复 document/location（未保存 prev）；对齐其他套件纪律。
- [P2] test/worker.test.js:22/202-206 — shim 泄漏 `global.onmessage` 未清理（worker.js 经 `self===global` 写入）；finally 补恢复。同文件 122-131：scanDone 等待的 macrotask 预算与 `setTimeout(step,0)` 单跳调度强耦合，实现加 yield 即假失败。
- [P2] test/gallery-race.test.js:58-59 — `await LocalDB.clearAll()` 在 try 之外：它抛出则 parking fetch 桩泄漏且 finally 不执行（头注 CRITICAL 强调的正是这个）。
- [P2] test/mock-redis.js:163-169 — release() 把扣留回复广播给所有连接：偏离真实 Redis 语义，新增双客户端 hold 用例会静默 slot 错位；held 记录 `{sock,reply}` 只回原连接。
- [P2] test/redis.test.js:104-126 — AUTH 日志去重断言余量仅 1 条且依赖墙钟时序；改强断言（窗口内恰 1-2 条）。另 test/backup.test.js:92-98 — win32 守卫用例先删真实 `public/backups/` 再断言不存在，无法区分「守卫污染」与「本就存在」且可能删用户数据。另 golden-image 三画家真实字体度量验证默认 CI 从不运行：建议矩阵加可选 job 跑 `npm run test:golden`。

### L. 代码卫生（7）

- [P2] public/js/brands.js:99-104/193-195 — FULL/ORDER 双包装对象是持久陷阱（当前守卫正确用业务键）：未来任何 `===`/indexOf/Set 按引用比较将静默失败；ORDER 复用 FULL 条目或冻结业务键约定。
- [P2] pipeline.js:330-368/73-82 与 colormath.js:237-283 — pickSubsetLegacy、createScanMatcher 生产不可达（仅 corebench 引用，头注已声明保留意图）；标注「测试专用参照实现」防误用。
- [P2] colormath.js:279 — createScanMatcher 第二循环 thr 再赋值为死赋值（候选集循环前已收集）；删除防误导。
- [P2] pipeline.js:404 — 就地修改调用方 options（o.maxColors 写回）；改局部变量。
- [P2] pipeline.js:474-476 — forEach 回调内 `const o`/`const src` 遮蔽外层同名；重命名。
- [P2] localdb.js:188-191 — getPattern 提前 return null 未 await histP：遗留未处理 rejection（控制台噪音/误报）；补 `histP.catch(()=>{})`。
- [P2] app-stock.js:524-525 — storage 同步只监听 `beadify:stock:v1`：档案列表跨标签不刷新，选中已删档案静默重置；对 `beadify:stockProfiles:v1` 也响应。

---

## 上轮修复回归验证（无回归确认）

| 上轮修复 | 本轮验证方式 | 结论 |
|---|---|---|
| P1-1 del_token 哈希化（server.js:229/242/246/640） | dbapi 端到端断言仍在；**发现存量行残留面（本轮 P1-9）** | 新行✓ / 存量行缺口 |
| P1-4 tombstone TOCTOU（server.js:726-728） | 主线逐行推演 check-then-set 原子性 | ✓ |
| P1-3 PAT_CACHE variant 记账 | 逐行推演 patVariant/patEvict/patCacheDel 组合 | ✓ |
| P1-5 RESP bulk 整数性（redis.js:70） | 测试断言在；**整数路径 `:abc` 仍漏（本轮 P2-A）** | ✓/留边 |
| P1-9/10 worker tok 快照 + setZoom 锚点 + 图例越界守卫 | 五处 PAL[idx] 守卫 grep 确认；zoom 代数复验 | ✓ |
| P1-19 SW install/activate 守卫 | 实测推演 install throw / activate 有壳才删 | ✓ |
| P1-18 brands 业务键 + CONVERT_CACHE 键扩展 | 768 uid 全扫回归测试在；实算对照 | ✓ |
| P1-14 stock storage 焦点回填 | p3-ui 过；多标签真机冒烟仍建议 | ✓ |
| P1-27/32 恒真断言修复 + worker≡sync 对拍 | 逐条与实现对照（tests-a/b 组） | ✓ |
| P2 系列（print-color-adjust、backdrop 前缀、transition:all 清零、--text-mute 对比度、触控目标、h1/main 地标、a11y name 等） | data-ui 组实算/实测逐项复验（对比度 4.58-5.63:1、前缀 6/6、transition:all 0 处） | ✓ |
| 升级 Top（Node≥22.13、packageManager、supabase-js/eslint 升级、actions 锁 SHA、dependabot） | 主线 npm outdated 官方源零输出；config 组 gh api 解引用验证 SHA | ✓ 全部兑现 |

## 升级机会 Top（从本轮 93 条 P2 提炼）

1. **性能主线**：抖动循环 `linearToLab` 直入（消 3×Math.pow + 量化往返）、缺货 availRgb memo、medium LUT 跨调用缓存、导出内存双画布叠加削减——预期大图生成/导出全线提速。
2. **健壮性主线**：RESP 整数校验、sqlite busy_timeout 前移+句柄防护、static ENOTDIR、LIST_CACHE 字节预算、readShell 单 fd。
3. **安全兜底**：存量 del_token 回填 SQL、schema base64 字母表策略、created_at 防伪造、sqlite public 守卫 realpath + 静态层后缀拒绝。
4. **测试基建**：runner POSIX 进程组树杀、dbEnvClean 全覆盖、WINDOW_SCRIPT 正文断言、sqlite DELETE 负路径、CI 可选 golden job。
5. **运维**：acme 续期 webroot+沙箱、nginx body 上限对齐、gitignore 补漏、CI concurrency 分组。

## 总体评价

代码库在两轮系统性修复后安全面与测试面仍显著高于平均水准（本轮安全面复验：SQL 全参数化、路径三重防护、XFF 信任窗口、timingSafeEqual、CSP/CORP、CI SHA 钉死全部通过；CIEDE2000/Hellwig oracle 数值对拍零失配）。本轮 13 条 P1 全部是**边界条件与状态机收尾**类问题（顺序、快照缺失、残留存量、平台差异），无架构级缺陷；P2 以性能与防御性加固为主。上轮 206 条 P2 处理后新暴露的多为更深一层的次级问题，收敛趋势明显。
