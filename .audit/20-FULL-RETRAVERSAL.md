# 第五轮：全库 100% 逐行重遍历（修复后最终态复审）

> 日期：2026-11-07。**定位**：前四轮（报告 01–19）的 140 项发现已全部修复并封账，本报告是对**当前最终工作区**（基线 a020f99 之后 +8221/−1433、~85 个新文件，19 号报告封账后零漂移）的全新视角全量复审——重点核验①修复本身引入的回归、②前四轮的盲区、③此前封账主张的真实性。
>
> **方式**：15 个并行只读审计代理分组逐行遍历全部源码（server 核心组 / lib×2 / app.js / pipeline 渲染组 / features×3 / HTML-CSS / config-schema / deploy-CI / tools / tests×3），主线独立补审 golden-image.test.js 与 **app-shopping.js**（分组遗漏发现后 161/161 行逐行补审，发现并入 P1-1/P2-10/§3）及全部交叉面（SW 清单×index.html×文件树、端口表、金样夹具、og 尺寸、路由×客户端协议、npm outdated/audit 官方源）。**每条 P1/P2 均由主线回源码复核**（对比度数学、eslint 合并语义、golden CI 缺陷等另做了实证复测）；全程零文件修改（本报告除外）。
>
> **门禁基线（主线亲测）**：`npm test` 48 套件 + smoke 全绿；`npm run lint` 0 错 0 警；`npm outdated` 零输出。`npm audit --registry=https://registry.npmjs.org`：**生产依赖 0 漏洞**；dev 链 6 个 moderate（eslint 10.14.0 / c8 12.0.0 钉住的 minimatch 10.2.6 / glob 13.0.6，GHSA-g3hv-75wg-m249 与 GHSA-3g3m-2fjr-6pw4）——上游尚无修复版，`audit fix --force` 只会降级 eslint；属 dev-only 知情接受项（更新 19 号报告「audit 不可用」口径）。
>
> **结论：P0×0 / P1×9 / P2×34 / P3×约 165**，全部为**前四轮未报告的全新发现**（逐项 grep .audit/ 去重核实）。其中 2 条修正了此前封账报告的失实主张（见 §4）。

---

## 1. P1 清单（9 条，全部经主线源码复核）

### 前端正确性 / 数据错误（2）

**P1-1 · app-export.js:224-241（+ app-shopping.js:31-59）— 对照表与采购清单双入口零守卫：品牌切换重生成窗口内旧索引×新调色板，静默展示/导出错误跨品牌色号**
`openCompare()` 无任何守卫；`openShopping()`（app-shopping.js:12）仅有 `_pendingJob` 检查——但该检查在 `generate()` 的**双 rAF 派发窗口内为 null**（_pendingJob 在 `_dispatchGenerate` 才置位），同样放行。触发链（两入口共用）：已生成图纸（MARD 221 色）→ 切品牌到优肯（408 色）→ `applyPalette()` 立即换 pal/_palTok 但**不失效 `_countsCache`**（app.js:1805-1811 的陈旧索引防护 `v<palLen` 只在新调色板更短时有效——MARD→优肯后旧索引全部在界内）→ 双 rAF 窗口 + worker 数秒飞行期间打开对照表/采购清单 → used 页签与 `shoppingRows()` 把旧图纸索引经 `this.pal()[idx]` 解读为优肯条目——色号、用量、convert 跨品牌对照列全部静默错误；`exportShoppingCsv/Image` 在同窗口可把错误数据**持久化导出成文件**，直到 applyResult 后 `_refreshResultOverlays` 重渲染才自愈。对照表/采购清单是采购决策依据（前轮审计原话）。**修复：`getColorCounts` 按 `_resultPalTok` 盖章并在失配时返回空/重算（根治陈旧缓存）；openCompare 补守卫；`_exportBlocked()` 下沉令牌校验（见 P2-10）。**

**P1-2 · app.js:1320 + app-cloud.js:26 + app.js:1469 — 首次成功生成后「生成」主按钮永久禁用（setResultEnabled 整合修复的回归）**
`generate()` 借用的 `setResultEnabled(false)`（app-cloud.js:26 `set('generateBtn',!b)`）连带禁用生成按钮本身，而成功路径 `applyResult`（app.js:1469）手工恢复的 7 个按钮不含 generateBtn；错误路径（:328/:341/:1433）、loadFile（:1164）、云恢复（app-cloud:19）都恢复，**唯独最常见的成功路径不恢复**。桌面主按钮从此点击无效；移动端 mbGenerate 经 MutationObserver（:605）同步禁用，点击落入 :591 误报「请先上传图片」。替代路径（模式卡切换/空格键）仍可生成，故无数据丢失，定为 P1 顶格。**修复：applyResult 改调 `this.setResultEnabled(true)`（或把 generateBtn 补进手工清单）。**

### 服务端 / 配置 / 部署（4）

**P1-3 · server.js:674/716 — `LIST_CACHE.clear()` 不重置 `listCacheBytes`：任一次写操作后列表微缓存永久退化为 ≤1 条目**
字节只在逐条删除路径递减（:562/:568/:571-575）；`clear()` 清空 Map 后幽灵记账永驻。爬虫填满 16MB 预算 → 一次 POST/DELETE → `while(size>1 && (…||listCacheBytes>16MB))` 把后续每次缓存逐条删到只剩 1 条，永不自愈。这是 PAT_CACHE 变体预算同类修复（第二轮）漏掉 LIST_CACHE 整表失效路径的回归。**修复：封装 `listCacheClear(){LIST_CACHE.clear();listCacheBytes=0;}`，两处改调；顺带在 /api/health 暴露 list 缓存字节。**

**P1-4 · schema.sql:123-128 — created_at 防伪只封「过去」方向，未来时间戳可永久置顶画廊（修复防错了方向）**
注释自述目标是 "not forged into the past/**future** far away" 并点名危害为「permanently pinning rows to the gallery top + skewing the cursor」，但 WITH CHECK 只有下界 `created_at >= now()-interval '1 minute'`：泄露 anon key 者直插 `created_at=2999-01-01` 通过检查，恰好实现注释点名的攻击。**修复：补 `AND created_at <= now() + interval '1 minute'`。**

**P1-5 · .env.example:60 vs server.js:119 — `DISABLE_HSTS=0` 语义反转：照抄模板的 TLS 部署静默丢失 HSTS**
模板实值 `DISABLE_HSTS=0`（注释「置 1 完全禁用」暗示 0=启用），代码是裸 truthiness `if (process.env.DISABLE_HSTS) return false;`——字符串 `"0"` 为真。env 模板与代码唯一一处语义相反的对齐缺陷；其余开关均经 intEnv 严格解析。**修复：代码改 `=== '1'`，或模板该行改注释形态。**

**P1-6 · deploy/acme-renew.service:28-29,42 — ProtectSystem=strict 之下 `nginx -s reload` 必失败（EROFS）：acme 沙箱加固修复自身引入的回归**
`ReadWritePaths` 不含 `/var/log/nginx`；nginx CLI 在发 reload 信号前必须先打开配置声明的日志文件（本仓库 nginx.conf 未设全局 error_log，走 Ubuntu 默认 `/var/log/nginx/error.log`）→ strict 把 /var 挂只读 → open 返回 EROFS → exit 1，reload 永不送达。后果链：①timer 首次触发起单元每天假 failed（告警噪音）；②2027-01 续期窗口后新证书落盘但 nginx 持旧证书服务，而 beadify-healthcheck.sh:22 的证书哨兵读的正是**磁盘文件**（新日期）→ 整条兜底链被蒙蔽。**修复：ReadWritePaths 增加 `/var/log/nginx`，或 `ExecStartPost=+/usr/sbin/nginx -s reload`；修完实测一次 start 确认 exit 0。**

### 测试有效性（3）

**P1-7 · pipeline.js:679 + 全测试目录 — basic 档 + 库存整条路径（takeRgb/availRgb/availMemo/stockRev 版本推进）零覆盖**
`mode:'basic'` 的全部命中（advisor/ui-app/worker/pipeline:190）均不带 stock；该路径含备忘键、`REM[pi]--;if(REM[pi]===0)stockRev++` 版本推进、O(n) 回退扫描——UI 同时开库存+基础档即触发，任一回归测试全绿，而 pipeline.test 汇总语自称覆盖 "stock(overflow/swap)"。

**P1-8 · appearance.js/colormath.js 五对 Into 孪生 vs boxed 版本位一致性零覆盖（三道防线探测不到双实现分叉）**
test/ 对 `*Into` 零引用，pipeline.js 生产路径用 9 处 Into；oracle 打 boxed、管线测 Into、worker≡sync 两侧同用 Into——任一侧公式编辑（本项目 flat-LAB 重构历史上就静默杀过 saveLocal）全部探测不到。appearance.js:233 自称 "bit-identical" 无任何测试钉住。**修复：参数化等价测试，对 oracle 网格全点断言 `Into(out,...)` 与 boxed 逐分量 `===`。**

**P1-9 · test/schema-parity.test.js:50 — 列集对比的类型白名单静默忽略未知类型列：单方言加列不被拦截（该门禁存在的全部意义被入口洞击穿）**
正则 `^  ([a-z_]+)\s+(?:text|integer|int|uuid|boolean|timestamptz|jsonb)\b` 按枚举类型匹配：任一方言新增 `varchar/json/real` 类型列即不进 `cols`，`deepStrictEqual(cols, EXPECTED_COLS)` 照常通过。**修复：先匹配所有列定义行，白名单外类型显式 fail（未知即失败，而非未知即忽略）。**

---

## 2. P2 清单（34 条，按主题分组，全部经主线复核）

### A. 安全兜底 / HTTP 语义（4）
1. **lib/static.js:312-316** — db 后缀闸门测的是**未解码** pathname：`/db%2Esqlite` 绕过（闸门在 `resolvePublic` 解码之前），运维失误落入 public/ 的库可被整库下载（belt 1 仍护主场景，故 P2 顶格）。闸门移到解码后测试，顺带补 `-journal` 后缀。
2. **lib/static.js:239-256** — 206 Range 响应完全不校验 `If-Range`（全文 grep 证实零处理）：跨部署断点续传拿到新文件旧偏移的 206 分片，静默拼接损坏文件（RFC 9110 §14.4 MUST）。
3. **server.js:975→1001** — 分享页 og:title 必须先打 DB 才能算 ETag：每次带 If-None-Match 的再验证仍付一次 PostgREST 往返。pattern 行不可变（注释自认），title 可从 PAT_CACHE 条目直取，304 路径可完全免 DB。
4. **schema.sql:130-131** — 权限回收仅 DELETE；UPDATE/TRUNCATE 等 ALL 授权仍在（TRUNCATE 不受 RLS 约束，仅靠 PostgREST 不暴露该路由兜底）。改显式 `GRANT SELECT, INSERT`。

### B. lib 基础设施（3）
5. **lib/redis.js:361** — ref 纪律只在调度时刻评估：Redis 宕机期间排队的 entry 超时清空后，已 ref 的重连 timer（cap 10s + 连接 3s）不回退 unref，进程退出被 pin 最长 ~13s——违反自身「idle client never pins the loop」注释不变量。
6. **lib/cluster.js:96-99** — 优雅 drain 全部退出后 `drainTimer` 未 clear：主循环被其他句柄 pin 住时，10s 后 `proc.exit(1)` 覆盖成功的 `exitCode=0`，编排系统误判崩溃。
7. **lib/ogpool.js:84-93** — 健康池运行中一次瞬时 `new Worker` 失败（EMFILE/ENOMEM）即永久 latch `syncOnly`（:42 注释声明的 latch 条件是 "boot failed before ANY success"；error 路径有 `!servedOk` 门而 spawn 路径没有）→ OG 渲染退回主线程同步路径（每张 50-300ms 阻塞）且无恢复路径。

### C. 前端正确性 / 竞态（7）
8. **app-stock.js:151** — `closeStock` 的 `!this._pendingJob` 守卫：浮层内切严格模式触发生成（快照旧库存）→ 继续录入 → 完成时跳过重生成且无后续补生成——严格模式下已录入的色按 0 配出，无提示（注释自认此处必须重生成）。
9. **public/js/localdb.js:106-120** — `fbFlush` 配额降级静默丢图：新存档自身超配额 → `while` 降到 1 条仍写不进 → 清空写空状态成功 → `addPattern` 返回 id → UI toast「已保存到本地画廊」——刚保存的图纸丢失且谎报成功。
10. **app-export.js:21-24 + app-shopping.js:103/121 — `_exportBlocked()` 只查 `_pendingJob` 不查调色板令牌**（主线复核修正：令牌校验只内联在 exportPng:60/exportPrint:140 两处）：exportCsv、分板 PDF、对照表 CSV/图片、采购清单 CSV/图片共 6 个 result 派生导出路径均无令牌保护（且 `_pendingJob` 检查在双 rAF 派发窗口内失效）——当前靠按钮禁用等附带防护侥幸成立，任何未来提前启用按钮或新增路径即静默错色。**修复：令牌校验下沉进 `_exportBlocked()`，八个 result 派生入口统一调用（该函数头注释自称 "Guard every result-derived export entry"，实现未兑现）。**
11. **app.js:1330-1336/1369** — 双 rAF 派发在后台标签页停摆：kick 悬挂、loader 假「正在生成」且看门狗未武装（仅在 `_dispatchGenerate` 内武装），无超时兜底直到回前台。`document.hidden` 时改 setTimeout 兜底。
12. **app.js:324-330** — 调色板切换丢弃旧结果时误报「请重新生成」：新任务已在队列，提示用户做多余的第三次生成 + hideLoader 视觉抖动。丢弃分支检查 `_pendingJob` 改提示。
13. **public/js/renderer.js:36-53/177** — dpr 刷新只挂 ResizeObserver：两显示器 CSS 尺寸相同但缩放不同（1080p@100% vs 4K@200% 均最大化 1920 CSS px）时 RO 不触发，`_dpr` 永久陈旧持续模糊（全库无 `resolution` matchMedia，实证 grep 复核）。
14. **public/js/cloud.js + localdb.js:75** — 升级路径 `open(DB,3)` 无 blocked 超时：部署后旧标签（旧 bundle 无 onversionchange）滞留时新标签保存永久挂起、按钮卡死无提示。blocked 后 5-10s reject + toast。

### D. SW / PWA（1）
15. **public/sw.js:133-138 vs 156-157** — install shell 门禁检查的是裸键 `./js/app.js`，而注释自认「versioned entry js 才是 gate 依赖的资产」；版本化入口 put 失败被静默跳过 → base 成功 + 版本化失败 → install 通过 → activate 删旧缓存 → 该代缓存离线启动 503 直到下次 bump。**第一轮 07 号报告的原始建议明确包含 `js/app.js?v=…`，13 号落地修复只门了裸键——半实施遗留**。修复：把 `appAsset` 加入 missing 检查（一行）。

### E. 前端 UX / a11y（2）
16. **index.html/style.css（选中态对比度）** — 此前修复只验证了纯色底：`--text-dim`(#a99c8f) 对 accent-soft 叠加底实算 **4.33:1**、`--text-mute`(#9c897b) **3.47:1**，均跌破 AA 4.5（主线重算亮度数学复核：叠加底 L=0.0405）。选中模式卡 `.mode-desc`、选中 `.conv-opt`/`.brand-card` 次级文本全部受影响。active 态单独提亮次级文本或降叠加透明度。
17. **index.html:383 + style.css:249-252** — loader（及 toast）`opacity:0` 不移出无障碍树：`role="status" aria-live="polite"` 的「正在生成拼豆图纸…」对读屏全程可见。默认 `hidden` 属性 + 显示时切换（与 hover-tip 模式对齐）。

### F. 工具 / 数据安全（3）
18. **tools/backup-sqlite.js:104-111** — 撞名-覆盖路径的 `continue` 不递增 attempt：Windows 杀软持续占用时 unlink 每轮失败被吞，无限循环且每轮付完整 VACUUM I/O——cron 表现为挂死。unlink 路径加独立尝试计数。
19. **tools/backup-sqlite.js:88-97/117-126** — 魔数门对「魔数完好的半途损坏」失效（VACUUM INTO 从页 1 开始写）：损坏快照走后缀绕开留存、prune 只按 mtime 从不复检——注释宣称要解决的「积损坏快照」场景对这类文件并未达成，保留名额可能保坏删好。prune 对留存快照做廉价校验。
20. **tools/migrate-supabase.js:194/236-239** — 源端空数组静默「成功」：RLS/权限拒绝返回 200+`[]` 与真空表不可区分，终检 `targetCount < fetched` 对 0 恒过——「migration complete: 0 source rows」exit 0。`fetched===0` 要求显式 `--allow-empty` 或以 `Prefer: count=exact` 核对。

### G. 配置 / lint / schema 对等（3）
21. **eslint.config.js:36-37 vs 65-85** — flat config 按块**并集**合并 globals（主线 stdin 探针实证：`public/js/__probe.js` 含 require/Buffer/process，0 个 no-undef 错误）：「浏览器代码不能悄悄用 require/Buffer」的声明未达成——误用 Node 全元 lint 放行、运行时才崩。第一块 files 排除 `public/**`。
22. **schema.local.sql:32-35 vs 76-101** — DO 块回填仅 6/10 约束（实测计数），注释却称 "re-adds **every** constraint"：name_size/brand_shape/thumb_size/palette_shape 四条不在列，ALTER 升级库与新建库约束面静默分叉（schema-parity 测试只读文本不读活库）。
23. **README.md:138 vs server.js:54-55** — 游标文档过时：写 `?cursor=<created_at>`，实际 `CURSOR_RE` 强制 `<uuid>@<timestamp>` 复合格式，按文档构造必 400。另 POST 返回体少写 createdAt、deploy/ 清单不全。

### H. 部署 / CI（3）
24. **.github/workflows/ci.yml:100-109** — golden job 从未真正运行（**修正 17/18 号报告「CI golden job 真跑」的失实主张**）：`npx playwright install` 只装浏览器二进制不装模块，`require('playwright')` 必失败，`continue-on-error: true` 把恒定失败吞成绿色——每轮白装 chromium 后零断言。改 `npm i --no-save playwright && npx playwright install …`。
25. **deploy/DEPLOY-2026-11-06.md:79-82** — ufw 重放脚本「先删后加」对行尾敏感：本仓库 `core.autocrlf=true`（实测）且无 `.gitattributes`（实测），工作树一旦物化为 CRLF，`grep …$` 锚定零匹配 → 删光旧白名单后一条也加不回 → 全站对 ESA 锁死。加 `.gitattributes`（`*.sh`/`*.service`/`deploy/*.txt` eol=lf）+ grep 结果为空即中止。
26. **deploy/esa-origin-pull-ips.txt:5-8 vs 138** — 头部「均被覆盖」声明与清单矛盾：47.97.242.0/24 仅上半段（.128/25）在列，`.0-127` 无条目——要么官方列表缺段（部分用户随机 502），要么头部观察记录失真，二者必居其一。回控制台复核。

### I. 测试基建（9）
27. **test/helpers.js:46-48** — `dbEnvClean` 只清 DB 选择器：REDIS_URL/PUBLIC_ORIGIN/TRUST_PROXY 行为型变量泄漏使 server/sqlite/dbapi/og 四套件的 health 深比较、XFF、og:image 断言在远离根因处假失败（该函数头注释自称解决 parent-env 泄漏）。
28. **7 份手抄 startServer 超时 reject 全不杀子进程**（server:48/sqlite:243/dbapi:121/localpg:145/og:120/ct-quota:26/p3-backend:34，实测 grep；另 golden-image 同型）——慢启动一次即泄漏孤儿 server 持续毒化端口（helpers.js:5-8 记载的故障模式）。
29. **test/pipeline.test.js:134-136** — perfect 档 + 库存（抖动循环字节化路径 pipeline.js:786）零覆盖。
30. **test/colormath.test.js:116-123** — "all-filtered returns -1" 断言不可达（`availMask.some(Boolean)` 前置使 `ref.best<0` 永不成立）：createMatcher 的 -1 路径实为零覆盖（死断言）。
31. **test/legend.test.js:57-61** — renderer.exportPngBlob 与 physPng（pHYs 注入/CRC/toBlob null 拒绝/降级）全仓库零覆盖——恰是 Safari 16M 上限与打印物理分辨率两条风险线的实现。
32. **test/sw.test.js:84-116** — SW `/api/*` 离线 JSON 503 分支零覆盖（连带 cloudErrMsg `code==='offline'` 端到端无验证）。
33. **test/sw.test.js:79-82** — activate 删旧缓存分支与 install 壳闸门失败分支均恒走反面（stub 使 match 恒 undefined、fetch 恒 ok）——SW 升级安全核心分支只有 happy path。
34. **test/localdb.test.js:239-264** — v1→v3 迁移事务失败原子性从未故障注入（mock 已支持 `failReqStore`，localdb.js:50 声明的「失败整体回滚、重试」无验证）；另 test/backup.test.js:96 多位后缀断言是同义反复（测试自己的正则匹配自己写的字符串，与工具 BACKUP_RE 零耦合）、test/p3-render.test.js:187-196 泄漏真实 10s revoke 定时器（stock-ui 已有捕获方案未复用）。

---

## 3. P3 清单（约 165 条，按文件分组一行式）

**lib/（16）**：redis 非auth握手失败静默重试零日志 / 单批命令数与 slots 无上限 / integer 回复 400 位数字串→Infinity 流入；ratelimit `hit()` 对 limit/windowMs 无防御（windowMs=0 使限流失效）；cluster 多 listen 计数虚高+uptimeTimer 覆盖泄漏 / 健康死亡判定用 fork 年龄可绕过退避；ogpool 僵尸 slot postMessage 抛 ERR_CLOSED_PORT + terminate promise 悬空；ogimage hex 长度非 3/6 静默错色（违背自身 throw 契约）/ decodeIndices 解码前无长度粗上限 / 每渲染 2.27MB rows 可复用；static 未过滤 Windows 设备名与尾点空格 / pickEnc 无视客户端 q 值、`identity;q=0` 不 406；sqlite 大小写折叠仅 win32（darwin 默认 APFS 同病）；localpg `DB_TIMEOUT_MS=0` 通过校验但使所有查询立刻超时（与 statement_timeout=0 语义自相矛盾）；png.js encodePng 无 rows 尺寸断言；pattern-data base64 padding 数量未与长度绑定（`ABC=` cells=3 通过校验但解码 2 字节）。

**server.js/db.js（3）**：readBody 超时/中断错误统一映射 400 invalid JSON 且无日志；GET/DELETE 的 id 校验晚于限流（与 POST CT 先行、OG 路径先行的纪律不一致，恶意页可烧访客 read 配额）；db.js intEnv 全空白值静默按 0 通过（`DB_TIMEOUT_MS=' '` → 0ms）。

**app.js（7）**：Space 穿透 role=radio 双路径触发（守卫只认 button）；同步扫描路径无 catch（异常时面板无提示）；同步扫描缺色板 token 门（与 worker 路径不一致）；`_genQuiet` 跨图片换入泄漏；6s 看门狗在「排队于长扫描后」场景可误杀健康 worker；hoverTip mousemove 高频读-写-读布局抖动；loadFile/clearImage 结果半区重置 15 行逐行重复（可提取 `_resetResultState()`，顺带修 _genQuiet）。

**pipeline/renderer（8）**：自动抖动 rich 分母混入透明格（与 flatFrac 口径不一致）；availMemo 键乘 4096 上界埋雷（色板>4096 时键碰撞选错珠）；interchangeRefine evalSet 双重内层循环 LRU Map churn（43 万次三连变动/场）；perfect+stock 字节往返 pow×3 保留（linearToLabInto 现成绕过）；inStock 闭包解引用可空 REM（不变式依赖调用点三元守卫）；_drawHeat cellz<2 负宽 fillRect 镜像涂抹；导出图例「共 N 色」计入被守卫跳过的陈旧条目；destroy 不解绑 bindHover 监听（渲染器+backing canvas 被画布闭包长期持有）。

**features（26，含主线补审 app-shopping.js）**：app-stock 配额失败静默+UI 谎报成功 / head/cell innerHTML 未 esc（与 app.js 加固政策不一致，未来自定义色板即 XSS）/ 1e999→Infinity→null 序列化；app-cloud 删除失败不回滚墓碑（未删图纸从分页消失）/ restoreState 泄漏 _genQuiet / 分页失败清空已加载卡片 / restoreFromRecord 半失败状态漂移 / 本地画廊全量物化完整载荷；cloud.js `abort(reason)` 旧引擎忽略→超时误报「已取消」；localdb available() 探针与 per-op 路由不一致 / 游标「流式」注释与内存行为不符；app-editor computeSimplify 签名未折入混拼成员（mix:mard+manman→+youken 签名碰撞命中陈旧建议）/ openReplace、renderSimplify innerHTML 未 esc / undo/redo 不清 _savedClean（beforeunload 拦截失效）；app-export CSV 脚注行列数不齐 / 混拼 PDF 标签口径 mard:A1 vs MARD A1 / exportCompareCsv 缺 300ms 重点击锁；**app-shopping exportShoppingCsv 缺 300ms 重点击锁（exportCsv 已修同型）/ renderShopping innerHTML 未 esc（同政策类）**；app-assembly 装配 chip 无品牌消歧（混拼两颗不同珠同显 A1）；brands 7 个死 uid 虚增 strictCount（COCO 显示 60 实际 54）/ CONVERT_CACHE 512 < 全表工作集（注释 "repeat renders instant" 失实）；advisor 全无效配置得满分支配 Pareto 前沿（bad 计数被丢弃）；cardpaint WIDTHS 测量缓存无界 / shoppingimage twMin 漏 footnote 宽 / pdfwriter legendOps height 死字段。

**sw/sw-register（2）**：导航 SWR 后台把新部署 HTML 原地覆写进当前缓存（壳与入口不一致的秒级离线窗口）；skipWaiting 无条件执行 + controllerchange 硬 reload 丢未持久化图纸（无 message 通道让用户确认）。

**HTML/CSS/manifest（11）**：twitter:card=summary 与 1200×630 横图不匹配（应 summary_large_image）；h1 内 `<em>` 语义强调；file input accept 与文案不一致；无修饰键单字符快捷键 WCAG 2.1.4 合规风险；`:focus-visible` 全局携带 border-radius:3px 副作用；body.asm-open 死规则；prefers-reduced-motion 未收敛 animation-iteration-count；字体链路根绝对路径 vs 其余相对（子路径部署耦合）；tab/chips 样式配方重复两份；fonts.css unicode-range 重叠（上游原样，建议注释说明）；manifest maskable 与 any 共用图标 + 缺 screenshots。

**tools（11）**：bump-version IMPORT 正则纯文本扫描（注释里的 import 被当真）/ commit 失败遗留 .tmp-bump-pid 无清理；fetch-fonts 下载无重试 / 固定 .tmp 名 + 崩溃残留；gen-icons tmp 失败残留（同模式）；migrate-supabase ids-file 开跑即截断丢上轮回滚清单 / `--batch`/`--ids-file` 非法值静默吞 / `pool.on('error')` 吞掉连接错误细节；preheat warm 无重试 / fetchRaw 响应体无大小上限；gen_reference.py 无 colour-science 版本断言（换版本静默重写 oracle 基准）。

**deploy（11）**：www 443 缺 http2 与 ssl_session_cache（与主 vhost 漂移）；全配置无 IPv6 监听但白名单放行 106 条 v6 段（死配置/误导排障）；自签证书注释矛盾（一年 vs -days 3650）；beadify.service 无 MemoryMax/CPUQuota；证书哨兵读磁盘不读线上（恰在最需要处失明）；全部告警出口被动可见无主动通知；未处理 acme.sh 默认 crontab 双轨；node-update-check 升级指引无 SHASUMS256 校验（镜像 tarball 直解 /usr/local）；dns.md 回源 Host 单一取值表述误导（重搭时 www 301 失效）；OSS 异地备份仍注释（单盘单点）；PERF-BASELINE 直连基线行不可复测未标注。

**tests（~70，择要）**：run.js 整份 env 透传（#27 根因）；PORTS 注册表失真（3999-4001 未注册、3987 无使用者）；mock-redis GET 不过期；server.test HEAD og 只断言 not 405；rawRequest 三处重复实现行为已分叉；sqlite.test CLUSTER_WORKERS 泄漏；dbapi mock server 无 error 监听 / 读路径未断言走 anon key；localpg 固定名 CA 文件 / statement_timeout 手抄公式；migrate `/b/` 区分度零 / 标量上限字面量对字面量（server.js 未参与）/ `??[]` 静默吸收多请求；cluster 30ms 墙钟余量 / 就绪日志断言过宽；redis AUTH 日志上界墙钟依赖、rediss://TLS、SELECT db>0、带用户名 AUTH、ER_FULL、connectTimeout 拨号超时五个分支零覆盖；static binary 304 断言逃生门可退化恒真 / `if-none-match:*`、`bytes=-0` 未测；og 渲染几何常量手抄；ogpool 活性断言快机跳过；preheat tmp 创建于 try 外 / 规范化正则手抄；ct-quota 关服无超时兜底；pipeline dither 断言对 basic/medium 退化为 NaN 探测（0.35 下限未直接钉）/ 全透明+maxColors、stock 长度不匹配零覆盖；corebench near 门纯计时 / K=1、K≥palLen 零覆盖；colormath hexToRgb 3 位展开与 null 零直接覆盖 / 全立方采样缝隙；resample 分数放大、双色半透明混合零覆盖；appearance dim/dark surround 零覆盖；advisor 拐点否决零覆盖 / sanity 析取式近恒真；brands nearestHex 近恒真 / setMixIds/mixId/MIX_CACHE LRU 零覆盖；worker transfer list 无断言 / 无数字 jobId 旁路、alive 心跳内容零断言；worker-dispatch ImageData shim 无校验 / 顶层替换在 try 外；worker-supervise setTimeout 不记录 ms（6s/12s 看门狗契约无断言）；assembly-race rAF 单槽 mock / replace、compare 刷新分支零覆盖；gallery-race 加载失败路径零覆盖 / 同进程注释过时（多文件）；mix 4 格只验 3 格；rotate NaN/零尺寸未钉；export-scale `_pxPerCell` 未断言；compare/shopping-image 常量复制 + rows=[] 零覆盖；print-wait catch 分支零覆盖；pdf inflate 失败静默降级；assets 禁复活正则精确匹配恒真失效面 / basename 折叠假设；galhint clipboard 成功路径零覆盖；p3-ui 缩略图断言弱于声明 / 四条关闭路径仅测方法本体；p3-backend poolConfig 双形态 OR / 三处 spawnSync 未过 dbEnvClean；p3-core performance 不回收 / 采样预算 1.7% 松量；p3-render ops 死插桩；ui-app 装饰性恒真；stock-ui innerHTML 仅空串清空 / tabindex 字符串匹配脆弱；localdb.test close 无失效语义；cloud save/load/list/sharedId 零覆盖；sw.test base 资产断言未抓取恒真；version 双源镜像（已声明取舍）；xref ΔE<20 上界偏松；golden-image startServer 超时泄漏（主线发现）。

---

## 4. 对此前封账主张的修正（2 条）

| 封账主张 | 本轮实证 | 结论 |
|---|---|---|
| 17/18 号：「CI `golden` job 让三画家对拍在 CI **真跑**」 | job 只装浏览器不装 playwright 模块，`require('playwright')` 恒失败，被 `continue-on-error` 吞绿——**从未执行过任何断言** | 失实（P2-24） |
| 13 号 #19（对应 07 号建议）：install 门禁含「shell+入口」 | 07 号原始建议明确为 `./index.html`、`js/app.js?v=…`（版本化）；落地只门了裸键 `./js/app.js` | 半实施（P2-15） |

另：19 号「npm audit 不可用」为环境限制所致口径——官方源实测可用，生产 0 漏洞、dev 6 moderate（上游无修复版）。

## 5. 升级机会 Top（从本轮发现提炼）

1. **正确性主线**：对照表/导出六入口统一令牌守卫（P1-1/P2-10）、applyResult 复用 setResultEnabled（P1-2）、created_at 双向容忍 + DISABLE_HSTS 严格解析（P1-4/5）、If-Range 与解码后 db 闸门（P2-1/2）。
2. **测试有效性主线**：Into/boxed 位一致性参数化测试 + basic+stock 用例（P1-7/8）——两处都是「双实现/双路径无对齐守卫」的结构性盲区；schema-parity 未知即失败（P1-9）；runner 层统一 env 清理与 startServer 封装（P2-27/28）。
3. **运维主线**：acme reload 沙箱修复（P1-6，续期窗口 2027-01 前必须落地）+ 证书哨兵改线上实取；`.gitattributes` 防 CRLF 全站锁死（P2-25）；golden CI 真跑（P2-24）。
4. **性能主线**：og:title 进程内缓存免 304 DB 往返（P2-3）；evalSet 的 LRU churn（P3）；perfect+stock Lab 直入（P3）；ogimage rows 复用（P3）。
5. **a11y 收尾**：选中态对比度（P2-16）与 loader/tree 曝光（P2-17）——此前修复只覆盖了静态底形态。

## 6. 总体评价

第五轮全量复审确认：前四轮的 140 项修复**绝大多数落地且无回归**（各组专项复核：RESP 校验、tombstone、CT 先行、SW 守卫、对比度静态底、Hellwig −0.305 口径、CIEDE2000、PDF 字节、双包装业务键等全部通过）；本轮 9 条 P1 中有 5 条是**前轮修复自身引入的回归或半实施**（LIST_CACHE 预算、setResultEnabled 整合、acme 沙箱、sw 门禁半实施、golden CI 空转），4 条是更深层盲区（对照表竞态、created_at 方向、DISABLE_HSTS 对齐、三处测试结构性盲区）。收敛趋势延续：无公网可直接利用漏洞、无数据丢失级缺陷；剩余风险集中在**修复的次级效应**与**双实现/多入口的一致性守卫缺失**两个主题。

— 第五轮审计主线，2026-11-07
