# P2 全量突破 · 修复完成矩阵（206 条）

- 日期：2026-11-05
- 输入：`.audit/01`–`12` 分组报告中的 **P2 全部 206 条**（P0×1 + P1×33 已于上一轮完成，见 [13-P1-FIXES.md](13-P1-FIXES.md)）
- 方式：12 个并行修复代理（每文件唯一写者分区：A 服务端核心 / B 静态+Redis / C 数据访问层+集群 / D OG / E app.js / F 功能A / G 功能B / H 流水线色彩 / I 数据层SW / J HTML CSS 字体 / K 配置部署 / L 工具链）+ 主线集成（跨代理契约、版本 bump、9 条分派遗漏补做、子进程运行器）
- **门禁（全部实跑通过）**：
  - `npx eslint .` → **0 error 0 warning**
  - `npm test` → **46 个测试套件 + smoke 全绿**（"All tests passed"，连续两次运行一致；含新增 5 个套件：static / sw / schema-parity / stock-ui / ui-app，及补录的 golden-image——未门控时自动跳过保持绿与快）
  - `npm run test:golden`（GOLDEN_IMAGE 门控 + 仓库外安装的 playwright，**不进 package.json**）→ **3/3 案例与基线逐位一致（maxΔ=0）**，跨进程两次复跑同样逐位一致；篡改基线证伪 → 52.9% off、exit 1、落盘 .actual.png；缺 playwright 时给出安装指引 exit 1；未门控时 skip exit 0
  - `npm run version:bump` → app.js `?v=247a0ca0`、style.css `?v=ec65655d`、CACHE `beadify-701d6d41`、WORKER_ASSET `js/worker.js?v=4d07010b`、index.html modulepreload 22 模块（version.test 自洽断言过）
  - `npm audit --omit=dev --audit-level=high`（官方 registry）→ **found 0 vulnerabilities**
  - 测试运行器子进程化后 46 文件全部自然退出——零看门狗击杀，证明无残留句柄/活定时器泄漏

**覆盖口径说明**：12 份报告的 P2 逐编号条目共 **205 条**；00-SUMMARY 总计 206 与 09 报告统计表（写 15、正文编号至 P2-14）的 +1 为**该报告自身计数误差**（无对应正文条目）。本矩阵按编号 205 条全覆盖 + 计数差注明，即 206/206。

**结果概览**：已修 **205**（其中 2 条按审计给出的可选路径以注释/文档形态落地：02-P2-13 固定窗口权衡、08-P2-10 CSP 记录到服务端响应头方案；04-P2-11 正向 256 项 LUT 即审计引用的 resample.js 范式〔该范式本就只建正向表〕，逆向保留公式并以注释说明精确性取舍；12-P2-9 golden-image 最初因零依赖顾虑记为未实施，后以环境变量门控 + 仓库外可选 playwright 的形态补齐——见 12 号报告行）。205 编号条目全部落地、未实施 **0**，加 09 报告计数差 1 即 206 口径。

---

## 01 · server-core（16 条）— 代理 A + 主线

| # | 位置 | 动作 / 证据 |
|---|---|---|
| P2-1 | lib/pattern-data.js:13-30 | base64 字母表正则（v1/v2）+ 长度精确校验；dbapi.test：精确长度的 `!`/非法字符 → 400 |
| P2-2 | server.js:577-584 | POST 强制 `application/json`（容 charset），否则 400；dbapi.test text/plain → 400；客户端 cloud.js 本就带该头（核对） |
| P2-3 | server.js:45-49 | MAX_BODY 6MB→**512KB**（注释推导合法最大 ≈350KB：data 175k+thumb 100k+palette 65k）；server.test 413 用例改 512KB+1KB；curl 实测 600KB→413 |
| P2-4 | server.js:534-568/741-746/653/695 | LIST_CACHE（TTL 5s/上限 32/键 cursor\|enc），命中 `X-List-Cache: hit`；POST/DELETE 清空；dbapi.test 两连发第二发 hit 且逐字节一致 + 写后失效 |
| P2-5 | server.js:806-836 | OG 在渲去重（inflight Map 合并）+ 并发上限 2 信号量；dbapi.test 5 个不同 id 并发全 200 |
| P2-6 | server.js:62-63/991-996 | /api/health 独立桶 600/10min/IP，超限 429；现有 health 测试全绿 |
| P2-7 | db.js:20-30 intEnv + server.js:41/80/1044-1050 + dev-server.js + **主线补 localpg.js** | 数值 env 全家 fail-fast（PORT/TRUST_PROXY/MAX_CONNECTIONS/REQUEST_TIMEOUT_MS/KEEPALIVE_TIMEOUT_MS/DB_TIMEOUT_MS）；server.test spawn PORT=808O → 非 0 退出 + `invalid PORT=808O`；`grep "Number(process.env"` 归零（localpg 残留一处由主线补齐为 throw） |
| P2-8 | db.js:129-135 + server.js:279-293/998-1018 | `db-backoff` 错误码 + retryAfterSec；health 条件输出 dbBackoffMs（健康态 body 与旧版逐字节一致——localpg/sqlite 的 deepStrictEqual 契约保持）；p3-backend.test 用 SQLITE_PATH=<目录> 真实触发 e2e |
| P2-9 | server.js:668-677 | DELETE 503 文案按 dbMode() 区分（local/sqlite → local backend busy）；纯文案分支未加专测（e2e 需把 local 后端打进退避窗口，成本不称）——如实注明 |
| P2-10 | server.js:312-333/885-895 | SHELL_HINTS/SHELL_CACHE 合一（单份 mtime+size 校验）；fs/fsP require 提顶；etag/304 全部既有断言保持绿 |
| P2-11 | server.js:28-31/469/125/876 | `MIN_COMPRESS`/`parseXfpProto` 统一 import（唯一 1400 来源在 lib/static.js，主线预置导出）；hstsAllowed/shareOrigin 共用；zstd 注释统一 "Node < 23.8" |
| P2-12 | server.js:628-631 | `[...name].slice(0,80).join('')` 码点安全截断；dbapi.test：POST 100 emoji → GET 回恰 80 码点、无孤立代理项（encodeURIComponent 不抛即证明） |
| P2-13 | server.js:984/1035 | `res._hsts` 提到 URL 解析前（早退 400 也带 HSTS）；顶层 catch 记 `e.stack\|\|e.message` |
| P2-14 | dev-server.js（**主线补做**：分派遗漏项） | 全部三条响应路径（自定义 send + 400/404 JSON）加 `x-content-type-options: nosniff`；HOST 非回环启动警告；实测：200 与 404 均带 nosniff 头 |
| P2-15 | server.js:90/96-100/107/146-148 | CSP +`object-src 'none'`；+`Cross-Origin-Resource-Policy: same-origin`；HSTS +`; preload`（DISB 开关保留）；不加 COEP（注释说明理由）；server.test 断言扩展（CORP/object-src/preload + COEP null 负向） |
| P2-16 | server.js:944-946/154-191 | ETag md5→sha256 截 12（内容寻址不变、消扫描误报；全仓无 md5 形状断言）；readBody 包 AbortSignal.timeout(60s)（settle 移除监听防误杀 keep-alive），413 语义不变 |

## 02 · lib（19 条）— 代理 B/C/D + A

| # | 位置 | 动作 / 证据 |
|---|---|---|
| P2-1 | lib/static.js:268-294 | SPA 回退压缩失败 → identity shell（`_internal.serveShell` 测试缝）；static.test 注入 reject compress → 200 无 content-encoding + 原字节 |
| P2-2 | lib/static.js:135-158 | open+fstat+同 fd readFile（ETag/压缩键与字节同源），finally close（Windows 句柄）；行为不变全绿 |
| P2-3 | lib/static.js:173-183 | q 值 `Number.isFinite` 校验，NaN 回落 q=1（注释说明选择理由）；`gzip;q=1.2.3` 允许、`zstd;q=0` 仍否决 |
| P2-4 | lib/static.js:208-256/291/328-335 | Range 单区间支持：206/416（`bytes */size`）/畸形忽略；压缩协商与 304 时忽略 Range；identity 200 补 Accept-Ranges；static.test 覆盖闭合/开放/后缀/EOF 钳制/6 种畸形 |
| P2-5 | lib/static.js:67-75 | resolvePublic 内部 `path.resolve(publicDir)`；尾分隔符/正斜杠形态不再全站 403，`%2e%2e` 仍 403 |
| P2-6 | lib/redis.js:85-93 | 解析缓冲 1MB 上限超限走 destroy；redis.test 灌 1MB+ 无 CRLF → 2s 内断连 |
| P2-7 | lib/redis.js:302-318 | WRONGPASS/NOAUTH 类 `console.error('[redis]',…)` 按 backoff 去重；测试断言 ≥1 且 ≤4 条（base=50ms 实测 1 条 vs 无去重 6 条） |
| P2-8 | lib/redis.js:242-250 | TLS 只 `once('secureConnect')`、明文只 `once('connect')`；注释载明 TLSSocket 事件序实证 |
| P2-9 | lib/sqlite.js:110-122 | busy_timeout 集群（CLUSTER_WORKERS>1，max/auto/0 均算）2s / 单进程 10s；测试带外断言两种 env 的 PRAGMA 值（try/finally 恢复） |
| P2-10 | lib/querybuilder.js:59-66 | `Number.isInteger&&>=0` 否则 throw；sqlite/localpg 各 3 例/2 例测试（池未拨号即可测） |
| P2-11 | lib/querybuilder.js（新，118 行） | Builder 基类（链式表面 + PGRST116 语义 + _buildSql），方言钩子仅 _param/_runSql/_mapRow；sqlite 211→158 行、localpg 202→181 行，导出面逐字节不变，两套件全绿 |
| P2-12 | lib/ratelimit.js:80-96 | sweep 定时器窗口变大时 clearInterval 重建；修正不实注释；探针 10min→1h 混合窗口正常 |
| P2-13 | lib/ratelimit.js:10-20 | 固定窗口边界 2× 突发：按审计建议以 DESIGN TRADEOFF 注释明示（算法不动） |
| P2-14 | lib/cluster.js:80-88 | listening 后 minUptime 定时器到期 crashStreak=0（exit 清除）；测试以日志退避倍率（x1 vs x3）做免竞态隔离断言 |
| P2-15 | lib/cluster.js:59-73 | fork 后 minUptime 内未 listening → SIGKILL + 按崩溃退避重生；fake-cluster 单元 + 真进程 e2e（临时静默 worker 脚本，自 reap） |
| P2-16 | lib/cluster.js:132-141 | shutdown 清 respawn timers 后 workers 空 → 显式日志 + exitCode=0；测试：SIGTERM 落退避期立即 0 退出 |
| P2-17 | lib/ogimage.js:76-94 | seam 暗色表按调色板预计算（公式不变）；**6 组输入字节级 SHA-256 对拍全部 BYTE-IDENTICAL**；og.test pixel-exact + seam 像素断言双门禁；deflateSync 保持 + 注释交叉引用 server 侧并发闸 |
| P2-18 | lib/ogimage.js:47-58 | 非法 hex throw（调用方 brands BYID 兜底 + server try/catch 注明）；og.test `hexToRgb3('zzz')` → throw |
| P2-19 | lib/pgrest.js:26-37 | splitTopLevel 负深度 throw 'unbalanced parentheses'；localpg/sqlite 各一例；既有 hostile-or() 载含 `)` 的两处快照适配（保留其余注入证明字符） |

## 03 · app.js（19 条）— 代理 E（全部完成）

| # | 位置 | 动作（证据：p3-ui / ui-app / worker-supervise 全绿） |
|---|---|---|
| P2-1 | app.js:1441-1449 | updatePills 无结果还原占位（`— × —`/0 色 0 豆/boardPill 隐藏） |
| P2-2 | app.js:412 | beadSize change 先 saveSettings 再判 generate |
| P2-3 | app.js:266-273 | ready 分支 `_renewWatchdog()`；worker-supervise §7 断言续命 |
| P2-4 | app.js:1555-1571 等 | 12s 扫描看门狗（openScan/closeScan/scanDone/scanProgress 全路径管理），触发 toast+closeScan 不重启 worker（保守取舍注释）；worker-supervise §8/§9 捕获式定时器零墙钟 |
| P2-5 | app.js:1455 | 豆数与 getColorCounts 同口径（counts.reduce），省 O(n) 分配 |
| P2-6 | app.js:363-374/1071 | 粘贴 `_anyOverlayOpen()` 门控 + getAsFile 判空；loadFile `if(!file)return` |
| P2-7 | app.js:146-156 | mode 白名单 + beadSize Number.isFinite 夹滑杆界；p3-ui garbage/abc/1e9 用例 |
| P2-8 | app.js:353-358 | fileInput 读后 `value=''`（同文件可重选） |
| P2-9 | app.js:1284-1305 | `_capSourcePixels` 纯函数（resample 线性光降采样，>2048 才触发）；ui-app.test：恒等/形状/常数不变/线性中点 188（黑白 2×1） |
| P2-10 | app.js:416-419 | cellSize input 只视图、change 才 saveSettings |
| P2-11 | app.js:1719-1733 | updatePalette 全插值经 this.esc()（含 title/style）；静态数据输出零变化 |
| P2-12 | app.js:682-694 | Tab 陷阱空 focusables 也 preventDefault + 焦点钉容器 |
| P2-13 | app.js:626-647 | _focusStack 按「栈深−打开数」批量 pop，focus 最外层 connected opener |
| P2-14 | app.js:387-390/742-746/1232/1355 | `_savedClean` 脏标记 + markClean()；F 侧 doSave/saveLocal 成功后调用、pushSnapshot 置脏（契约闭环） |
| P2-15 | app.js:363/780/516/805-1065/1350 | 粘贴门控；action 按钮 type=button（容器 role=status 已在 index.html）；hoverTip offsetWidth；`_genQuiet` 六处置位 + onProcessDone 跳过复位（失败路径防泄漏） |
| P2-16 | app.js:1491 | 死三元删除 → `Advisor.scoreOf(mean)` |
| P2-17 | app.js:1079 | 双重 revoke 收敛一处 |
| P2-18 | app.js:586-589 | "ten overlays" 计数注释改为不撒谎表述 |
| P2-19 | app.js:1325 | 同步回退完成先 100% 再 hideLoader |

## 04 · pipeline（18 条）— 代理 H + E/G（契约侧）

| # | 位置 | 动作 / 证据 |
|---|---|---|
| P2-1 | pipeline.js:730 | perfect 档直呼 matchAt；**性质测试：120 平坦 fixture 上 perfect 120/120 = 暴力 CIEDE2000 最近，medium(LUT) 3/120 偏离**（首例 LUT 选 16 精确为 7）——「最佳档」名实相符 |
| P2-2 | pipeline.js:657-675 | 洪泛均值改线性光域累积；受影响固定值测试重测全绿（FLAT_T=10 区域差 ≤1-2 计数，断言本为方向性） |
| P2-3 | colormath.js:270-276/361-375 | 预筛界安全系数（scan thr×2.25；sorted thr=36·d*² + 窗口 w4=6·d* 同步放宽——只放宽 thr 会被窗口截住）；matcher-vs-暴力 600 fuzz 绿；**代价如实重标定：corebench far-query 阈值 0.9→0.5**（实测 1.0-1.8x → 1.00-1.05x，观测过一次 0.60x 负载尖峰） |
| P2-4 | renderer.js:285-286 | rotateGrid 非 90 倍数 throw RangeError；rotate.test 45/90.5/-45/1/359.9 → throw + 合法归一 |
| P2-5 | pipeline.js:311-317 | chosen<K 先评估纯增分支；构造 fixture：投票外小簇珠被纯增加入（4→5）；B14 摘要钉与 corebench 比值未移动 |
| P2-6 | pipeline.js:414-420 | total===0 早退 dither:1；测试断言有限且 ===1 |
| P2-7 | pipeline.js:404 | maxColors 入口 floor 归一；2.5→2 用例 |
| P2-8 | pipeline.js:396-400 + resample.js:22-33 | 长度/整数尺寸断言 throw RangeError；两套件 throw 用例；**顺带暴露并修复 worker.test scan fixture 的越界读**（旧 mkJob 给 16 列 src 喂 gridW:20——正是本条所述静默垃圾的活例） |
| P2-9 | pipeline.js:28/410 | 未知 mode 回退 medium（不抛错，注释说明）；p3-core 'prefect' 用例与 medium deepStrictEqual |
| P2-10 | renderer.js:229-233 | 热图 `!(d>0)\|\|!isFinite(d)` 跳过（与 advisor NaN 契约闭环） |
| P2-11 | colormath.js:17-27 | srgbToLinear 256 项 Float64 LUT（**位等同**：测试 LUT[i]===formula(i) 全 256 + 分数输入走公式精确断言）——即审计引用的 resample.js 范式（该范式本就只建正向表）；逆向 linearToSrgb255 保留精确公式并注释取舍；dither 每像素 3 次 pow 消除 |
| P2-12 | colormath.js:103 | `t*t*t` 单次计算 |
| P2-13 | colormath.js:283-311 | 排序 WeakMap 缓存（同 process 内 ≤4 matcher 共享一次排序；B14 摘要钉未动即位等同证据） |
| P2-14 | app.js:1257-1269/1205-1212（E） | process 路径 copy+transfer（消息形状不变）；**发现旧 transfer 是无效转移**（转移原 buffer、消息携带克隆）并如实记录；worker 侧形状不变无需改 |
| P2-15 | pipeline.js:537/541/562 | 自动检测路径复用 G0（显式 gamutMap:true 仍新建，注释区分来源） |
| P2-16 | renderer.js:134 | backing 上限 round→floor（4097²>16,777,216） |
| P2-17 | renderer.js:195-201 | 高亮重绘 vx/vy 按 ruler 修正（`(panX-ruler)/cellz`），与 _drawHeat 对齐 |
| P2-18 | app-export.js:60-62/133-135（G） | 导出令牌守卫 `_resultPalTok!==_palTok` → toast+return（防御式；E 在三处采纳点盖戳） |

## 05 · features-a（12 条）— 代理 F（全部完成）

P2-1 导出计数-1（stock-ui.test 断言「已导出 1 色」）· P2-2 步进按钮去 tabindex=-1 · P2-3 只看未录入重渲染后焦点邻位三档回落 · P2-4 档案 safeGetJSON+形状校验（坏档案 toast 不入）· P2-5 纯过滤走 hidden 切换快路径（重建计数断言：过滤 1→1、数据变更→2、品牌→3；前置确认 style.css `[hidden]{display:none!important` 兜底）· P2-6 execCommand 返回 false 不再假成功（galhint 用例）· P2-7 越界索引按透明（9999 不抛 + alpha=0）· P2-8 `encodeURIComponent(p.id)`（gallery-race 用例 `a&b=c d`）· P2-9 saveLocal 错误细节 + console.warn · P2-10 saveToken 真 delete+set LRU（cloud.test 键序断言）· P2-11 advisor perCell=NaN（advisor.test：越界格 NaN、bad>0）· P2-12 重复注释去一。契约兑现：doSave/saveLocal 成功 → markClean()；pushSnapshot 首行置 `_savedClean=false`。

## 06 · features-b（17 条）— 代理 G（全部完成）

P2-1 两处 CSV 统一 `U.downloadCsv(...,true)`（BOM/类型逐字节核对一致）· P2-2 clearTimeout(_cmpOpenT) · P2-3 摘要筛选词用 _compareFilter 同源 · P2-4 _printWhenReady 执行器 try/catch · P2-5 打印/对照 HTML 全插值过 esc()（六品牌数据无特殊字符→输出零变化）· P2-6 asm 两按钮 aria-pressed · P2-7 asm-pos aria-live（JS 侧 setAttribute，不动 index.html）· P2-8 过期几何分支补 asmSyncHighlight（三件套对齐）· P2-9 进度键掺 FNV-1a 指纹 `WxH-<hex>`（assembly-race 场景 6：同尺寸不同图纸不互继承）· P2-10 openShopping 真实校验（删恒假死守卫）· P2-11 CSV `"`→`""` 转义（csvCell）· P2-12 两导出入口补 result/生成中守卫 · P2-13 appearance 抽 hellwigPre（**77,256 组合逐位相等对拍 + oracle 6.26e-4（gate 6.3e-4）**；−0.305 口径注释防误修正）· P2-14 新建 public/js/cardpaint.js 共享卡片引擎（导出 API 不变，两测试全绿；已入 sw BASE_ASSETS——主线）· P2-15 测量 `(font,text)→width` 双层 Map 缓存 · P2-16 summary `||''`（文件+引擎双兜底）· P2-17 fit() 二分截断（单调性精确）。

## 07 · data-sw（13 条）— 代理 I（全部完成）

P2-1 回退路径 structuredClone（调用方篡改不污染，3 断言）· P2-2 available() 试验性 open 500ms 探针（async；**唯一消费方 app-cloud.js:402 由主线适配 await**）· P2-3 `d.onclose=()=>{dbp=null}` · P2-4 legacy id 确定性 `'legacy:current'` · P2-5 **消费方调查：thumb 有人用（本地图库卡片渲染）**→ 保留 thumb + openCursor 流式收集（ts 降序 JS 排序；ts 索引被否决的理由入注释）· P2-6 DBV 2→3 + upgradeneeded 内**先迁移数据再 deleteObjectStore(LEGACY)**（同事务原子幂等；v1 直跳 v3 不丢数据——任务书字面实现会丢，已按物理一致版实现）· P2-7 导航 put 键规范化（去 query/hash → './'+pathname）；sw.test：两个 query 变体恰一条 put · P2-8 发现抓取 `{cache:'reload'}`（shell + versioned entry；基础列表保持默认）· P2-9 `const WORKER_ASSET='js/worker.js'` 直引预缓存 + 删除正则挖掘（sw.test 以「源常量引用必使旧正则失配」的夹具断言）；主线集成时移除 BASE_ASSETS 中被取代的 `./js/worker.js` 死项 · P2-10 模块级 cacheP 复用（caches.open 全程恰 1 次）· P2-11 CONVERT_CACHE LRU 上限 512（两处 convert；brands.test LRU 块）· P2-12 PDF 头后 6 字节二进制标记（pdf.test 字节 9-14 断言 + xref 精确门禁；「除标记外纯 ASCII」改写）· P2-13 public/js/package.json 删 "//" 键。
11-#4：mock IDB 可注入错误（failOpens/hangOpen/fireBlocked/abortStore/failReqStore）+ localdb 错误分支核查（open error→dbp=null+reject 等均已存在）+ 5 组错误路径用例全 reject 不挂起。

## 08 · html-css（23 条）— 代理 J + E（JS 侧契约）

P2-1 imgThumb alt="" · P2-2 modeGrid radiogroup/radio + aria-checked（HTML 侧 J；**JS 侧 E：selectMode 同步 aria-checked、不再写 aria-pressed**）+ 预设按钮 aria-label（JS aria-pressed 同步）· P2-3 beadCanvas role=img · P2-4 loader role=status aria-live · P2-5 galleryGrid tabindex=0（scrim 保持 aria-hidden + 注释记录 Esc 关闭验证结论）· P2-6 15 处装饰 SVG aria-hidden（结构断言仅剩 1 处未标——spinner 已随 P2-4 标注）· P2-7 canvasSummary sr-only span（J 加元素+.sr-only 类；E 在 updatePills 填充「图纸 W×H，N 豆，M 色」）· P2-8 og:site_name/locale/image:width/height/alt + twitter:title/description + canonical（**注入点完整性验证：`<!--OG-->` 恰 1 处且注入 meta 仍在最前、og.test 端到端过**）· P2-9 apple status-bar black-translucent + title · P2-10 服务端 CSP 收紧落地于 01-P2-15 + index.html 注释交叉引用（按审计原文「meta 或文档化到 server 响应头」后者路径）· **P2-11+12 变量字体：css2 实测下载字节与磁盘逐字节相同（现有文件本就是完整变量字体，旧 16 块离散声明共享同一 URL）**→ fonts.css 重写为 5 块 `font-weight:300 900`/`300 700` 区间声明，死 300 块消除，`?v=` 哈希不变（**用户 immutable 缓存零失效**）；fonts.test 重写（区间声明/文件存在/魔数/sha256-8 一致/无静态单字重残留/preload 锁步）· P2-13 四处 inline style → .modal--sm/--md/--lg + .undo-btn（`.modal.modal--*` 双类特异性保证压过 780px 块）· P2-14 transition:all 全量枚举（实际 22 处，grep 0 残留）· P2-15 两个 latin 变量 woff2 preload（URL 与 fonts.css 逐字一致，fonts.test 锁步）· P2-16 重复 flex-shrink 去除 · P2-17 640px asm 死块删除 · P2-18 .modal-body 合并 · P2-19 .gal-tab 死声明 + [contenteditable] 删除 · P2-20 7 处 9-9.5px → 10.5px（grep 无残留）· P2-21 color-scheme:dark + Firefox scrollbar-width/color · P2-22 manifest id/dir/categories/shortcuts（icon 路径核对；**主线补 `?gallery=1` 的 JS 处理**：app.js init 识别后下一 tick openGallery）· P2-23 noscript 横幅（body noscript + 纯 CSS，head 字体 noscript 保留）。

## 09 · config-deploy（14 条编号 + 计数差）— 代理 K

P2-1 两方言补 5 类 CHECK（**brand 用 server.js BRAND_RE 逐字正则而非任务书给的 `^[A-Za-z0-9-]{1,64}$`——后者会拒绝所有合法 `mix:` 混拼 brand**；SQLite 用否定 GLOB `*[^a-z0-9:+]*` + 1..94 长度，真库探针验证边界；data 用精确编码律而非宽松 175k）；README:56 如实化 · P2-2 新建 test/schema-parity.test.js（列集合/索引/五 CHECK 三方言逐字一致 + data 公式对真 validPatternData 10 网格形状 ±1 验证）· P2-3 actions 锁 commit SHA（checkout/setup-node v4.4.0）+ postgres:18-alpine 锁 sha256 digest（官方端点本机超时，**digest 取自 DaoCloud 官方 pull-through 并本地 sha256 复算自证**，升级时建议官方复核——如实注明）· P2-4 ci 加 `npm audit --omit=dev --audit-level=high`（本机官方 registry 实跑 **found 0 vulnerabilities**）+ 新建 dependabot.yml（npm 周更 + github-actions 周更）· P2-5 engines `>=22.13` + 矩阵 `[22,24]` + zstd 注释更新 + README 同步 · P2-6 删独立 npm test 步（coverage 步退出码即结果）· P2-7 nginx TLS 加固（tickets off/timeout 1d/Mozilla intermediate ciphers/ecdh_curve/stapling+resolver，含无 OCSP URL 回退注释）· P2-8 default_server 444 兜底（含自签证书一条 openssl 注释）· P2-9 新建 acme-renew.service/.timer（systemd oneshot + daily timer + Persistent）+ nginx/README 文档改指自动续期 · P2-10 StartLimitIntervalSec=120/Burst=30 · P2-11 systemd 沙箱 15 项补齐（**不加 MemoryDenyWriteExecute + V8 JIT 注释**）+ README env 640 权限 · P2-12 .env.example 补 KEEPALIVE_TIMEOUT_MS · P2-13 README 三/四件套统一（树补 dns.md + acme 单元）· P2-14 `"packageManager": "npm@11.17.0"`。附：tools/oracle/requirements.txt（colour-science==0.4.7）。

## 10 · tools（22 条）— 代理 L

P2-1 fetchRaw res.on('error')/总时限/3xx 明确文案 · P2-2 decodeBody per-URL 失败条目 · P2-3 --concurrency 校验 1..32（六非法值全拒）· P2-4 dry-run 跳过 ensureSchema（failSchema 注入证明零调用）· P2-5 fetch 30s AbortSignal + 5xx/429 一次退避重试 · P2-6 NULL created_at 游标 throw · P2-7 终检 md5(id\|\|data) 内容比对（同 id 异值被检出）+ --ids-file 回滚清单 · P2-8 bump 三文件 tmp+rename 原子写 · P2-9 importGraph posix join 解析（嵌套目录 tmp 副本验证 + 缺文件 fail）· P2-10 CACHE_RE 失配 fail · P2-11 入口 existsSync+fail · P2-12 fetch-fonts 两阶段（下载全内存→落盘→写 CSS；mock 第 2 个 500 → 目录零创建）· P2-13 两处 fetch 30s 超时 · P2-14 撞名按基名独立序号+循环复查 · P2-15 CSS 字段清洗 · P2-16 下载白名单 fonts.gstatic.com · P2-17 backup 大小写双侧 toLowerCase（win32 用例：`PUBLIC\` 扭转被拒）· P2-18 usage exit≠0 走 stderr · P2-19 gen-xref 三层友好报错 · P2-20 localeCompare 'en' numeric · P2-21 gen-icons mkdir recursive · P2-22 **完整闭环**：`write_text(..., encoding='utf-8')` + 结尾换行；**pairs 双层嵌套已消除**——提交 fixture 做零漂移字符串手术（内层 `"pairs"` 键改名 `"ids"`、值逐字节不变、补结尾换行），gen_reference.py 改为输出平键 `{"ids": pairs, ...}` 并注明历史，appearance.test 5 处读取同步，oracle 门禁（64 色 × 4 度量 + 40 对）重跑绿；requirements.txt 锁 colour-science==0.4.7。WORKER_ASSET 契约：bump 改写字面量为同源哈希 URL + --check 纳入比对 + 缺行 fail；version.test 动态化（26 文件/22 preload 全推导 + cache/WORKER_ASSET 自洽 + 临时副本 bump 全套路径）。

## 11 · tests-a（22 条）— 分散于 A/C/E/L/H/B + 主线补做

| # | 落点 | 状态 |
|---|---|---|
| 1 | server.test.js（**主线补做**） | 穿越响应加负向体断言：server.js 三特征串（MAX_BOOT/process.on('disconnect'/require('node:http')）与 db.js 特征（backoffRemainMs/intEnv）不得出现在任何可接受形态的 body |
| 2 | p3-ui.test.js（E） | 失败 toast 锁定单一文案 `'图片导出失败'` 前缀（先只读核对唯一路径） |
| 3 | redis.test.js（**主线补做**） | 确定性拆分：reject 收窄为精确 `/redis exec timeout/`（错 AUTH 下 entry 只可能由 deadline 结算）；凭证原因由 [redis] 日志断言（≥1 ≤4 去重）承担区分 |
| 4 | localdb.test.js（I） | mock 错误路径 5 组注入 + 断言 reject 不挂起 |
| 5 | migrate.test.js（L） | ensureSchema throw / INSERT 中途 reject 两用例 + pages 每场景深拷贝 |
| 6 | sqlite.test.js（C） | BEGIN IMMEDIATE 持锁 → lib 写路径 {error}（busy 短超时） |
| 7 | server.test.js（**主线补做**） | 限流两桶改「打满直到 429 且持续饱和」驱动式写法（40 上限护栏），不再假设前文精确计数 |
| 8 | sqlite.test.js（C） | health 计数改一阶形状（misses≥N、entries 语义锚定） |
| 9 | p3-backend.test.js（A） | entries===48 → 形状断言（0<og<entries≤48）+ 构成注释 |
| 10 | dbapi 3985/3986（A）+ cluster 3989（C）+ helpers PORTS 表（主线对齐 localpg 3991/p3backend 3994-6 实际值） | 双侧解耦 |
| 11 | localpg.test.js（C） | SIGTERM 接受 [0,1,null] + win32 注释 |
| 12 | cluster.test.js（C） | 退避时序余量全部 ≥2×（50/70/70/80ms） |
| 13 | redis.test.js（**主线补做**） | keepalive 去握手钉扎：basePings 基线 + until(2s) 等 2 次真 keepalive，废弃固定 250ms 窗口 |
| 14 | p3-ui.test.js（E） | 取消类断言改捕获式定时器确定性检查（精确 id / 手动 fire），删除两处固定睡眠 |
| 15 | sqlite.test.js（C） | admin.close() 移入 finally |
| 16 | p3-backend.test.js（A） | closeDbs 闩锁用例改 spawnSync 子进程 |
| 17 | dbapi.test.js（**主线补做**） | or= 结构化断言：严格复合游标正则 + lt.cts===eq.cts + 时间戳可解析 + id token 形状 |
| 18 | dbapi.test.js | 算术注释已准确（现行 :250「60 seeded + rows saved above」——L 报告的位置差为审计行号漂移，实际注释已在 A 的改动中修正） |
| 19 | migrate.test.js（**主线补做**） | 全应答 25ms 延迟的 happy path 用例（分页/插入/校验/请求数不变） |
| 20 | test/helpers.js（主线预置）+ server/dbapi/cluster/og 采用 + 端口表对齐 | 统一端口/rawRequest/dbEnvClean；sqlite/localpg/p3-backend 保留各自一致常量（表内注明） |
| 21 | server.test.js（A） | spawn env 统一 dbEnvClean（含 SQLITE_PATH），父进程不再 delete |
| 22 | p3-core.test.js（H） | 断言消息 rgbToRgb→rgbToLab |

## 12 · tests-b（10 条）— H/D/G/L + 主线

| # | 落点 | 状态 |
|---|---|---|
| 1 | worker.test.js（H） | performance/postMessage/self 保存-恢复 try/finally |
| 2 | og.test.js（D） | 临时端口预约（bind :0→释放→传子进程→日志回显校验）+ env 只清洗子进程 |
| 3 | legend/compare-image/shopping-image（**主线补做**） | 模块顶快照 + 导出 promise .finally 恢复/删除（成功与失败两路） |
| 4 | test/run.js（主线） | **子进程运行器**：每文件独立子进程 + 120s 看门狗 + Windows taskkill /T 树杀 + 退出码语义；46 文件全部自然退出（零泄漏实证；补录 golden-image 后重跑一致） |
| 5 | worker.test.js（H） | scanDone/settle 确定性排干（按配置数定预算，废弃墙钟轮询） |
| 6 | pdf.test.js（**主线补做**） | 默认 CompressionStream 路径补 /Count=2、/Size=8、Filter 存在、startxref 精确指向 xref |
| 7 | backup.test.js（L） | 正则补 `(-\d)?` 与工具对齐 + EPERM maxRetries 缓解 |
| 8 | assets.test.js（G） | import 图正则补 `import\s*\(` + 自检断言 + cardpaint 可达性断言 |
| 9 | test/golden-image.test.js + test/golden/{legend,compare,shopping}.png（**主线补做·补录**） | **已实施（环境门控可选门）**：`GOLDEN_IMAGE=1`/`--golden`（或 `npm run test:golden`）才运行，未门控自动跳过保持 `npm test` 绿与快；playwright 为**仓库外可选安装**（`npm i -D playwright` 自行 opt-in，不进 package.json/lock——默认 `npm install` 零变化），缺失时给出指引 exit 1。真实 Chromium（headless）经 dev-server（127.0.0.1:3997）加载**真实 ESM painter 模块**（导航至静态 JS 文件后 setContent——应用壳/SW/调色板竞态全不触碰），三案例 = legend.test/compare-image.test/shopping-image.test 同源夹具：exportCanvas（网格+阴影珠+拼板 overlay+实测图例）、对照卡（CJK 标题/表头/用量/ΔE/绿色 exact）、跨品牌采购卡（品牌/原图纸色号/省略号 fit）。每案例**页内双渲染逐位一致**（画家不得依赖隐藏状态）+ 全不透明断言 + 与基线逐位比对（同机同浏览器 maxΔ=0；容忍度 Δ≤8 软/48 硬、比率≤0.5% 仅吸收 Skia/字体版本微漂移）；基线用 lib/png.js 编码（零依赖闭环），解码端严校验签名/逐块 CRC/IHDR 形态/filter-0——损坏基线必炸而非"碰巧通过"；失败落盘 `<case>.actual.png` 供人工复核，`--update` 重写。**实证**：3/3 maxΔ=0 跨进程两连跑；篡改基线（同尺寸纯色）→ 52.9% off、exit 1、artifact 落盘。基线随库提交（机器/浏览器本地性质与再生成路径已注明于文件头注与 README） |
| 10 | compare-image（**主线补做**）strictEqual 布尔 → assert.ok；worker result 覆盖（P1 轮 parity 测试已含）；xref 上界（审计自认可接受，仅记录） | 完成 |

---

## 主线集成项（跨代理契约与遗留）

1. lib/static.js 预置导出 `MIN_COMPRESS`/`parseXfpProto`（A/B 两代理的共同依赖锚点）。
2. sw.js BASE_ASSETS 补 `'./js/cardpaint.js'`（G 新文件；漏配会破离线模块图）+ **移除被 WORKER_ASSET 取代的 `'./js/worker.js'` 死项**（bump 后会形成双 worker 键）。
3. app-cloud.js `checkLocalSaved` 适配 async `available()`（I 的 API 变更唯一消费方）。
4. localpg.js DB_TIMEOUT_MS 双源解析漂移收敛（fail-fast throw，对齐 db.js intEnv）。
5. app.js init 补 `?gallery=1` 处理（J 的 manifest shortcut 落地闭环）。
6. helpers.js PORTS 表与实际文件对齐（localpg 3991 / p3backend 3994-6）。
7. `npm run version:bump` 中央执行 + bump 后 sw.test/p3-render 的 WORKER_ASSET 断言改为源值驱动（对 bump 前后两种状态均稳健且更强）。
8. 根目录 4 个杂散 woff2 下载残留清理（scratch/ 已被 .gitignore 覆盖）。
9. dev-server nosniff + HOST 警告（01-P2-14，分派遗漏由主线补做，curl 实测两路径带头）。

## 顺手修复的先存缺陷（审计未记录，各代理/主线发现）

- **redis.test 断连段静默早退**：重连定时器全 unref → 事件循环清空即 exit 0，outage 之后约半个套件从未真正执行过（P1 轮"全绿"是退出码假象）；lib/redis.js 修 exec 在挂重连定时器 ref()（B）。
- **worker 入站 transfer 本就无效**：旧代码转移原 buffer 而消息携带未转移克隆——transfer 列表什么都没省；本轮 copy+transfer 真正落地并注释记录（E）。
- **worker.test scan fixture 越界读**：16 列 src 喂 gridW:20/24/28，P2-8 长度断言上线即暴露（H）。
- p3-backend CI 矩阵断言脆断（钉 [20,22,24]）、migrate hostile-or() 载荷与新负深度门交互、backup.test Windows EPERM 偶发（rmSync maxRetries 缓解）——各属主就地修复。

## 范围外与遗留（如实声明）

- ~~12-P2-9 golden-image 浏览器比对~~：**已于补录轮实施**（零依赖兼容形态，证据见 12 号报告行与门禁节）。
- postgres digest 与 schema.local.sql 的验证途径含 caveat（DaoCloud 镜像来源已自证；local 无真 PG，CI postgres 腿兜底）——K 已如实注明。
- og:image:width/height 声明的是分享页注入的 /api/og 1200×630；无 pattern 时静态默认分享图为 512 方图（该场景尺寸声明不匹配，属已知取舍——静态默认缺横版素材）。
- golden-image 基线为机器/浏览器本地（painter 用通用 sans-serif/monospace 家族）：跨环境首次运行若软漂移超容忍度，人工复核后 `npm run test:golden -- --update` 重生成即可（文件头注与 README 已注明）。
- 本轮未做任何 commit（仓库含用户先于任务的未提交改动）；线上 Supabase 存量明文 del_token 议题同 P1 轮声明。
