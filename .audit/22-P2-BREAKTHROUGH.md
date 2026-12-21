# 第七轮：33 条 P2 全数突破（13 代理并行修复 + 主线整合）

> 日期：2026-11-07。**输入**：20 号报告的 P2×34（P2-10 已随第六轮 P1-1 统一令牌守卫根治，
> 本轮实际 33 条）。**方式**：13 个并行修复代理按**独占文件所有权**分组（同一文件全库
> 仅一个代理可写，其余只读），每条 P2 均按「根治性结构修复 + 回归测试钉死 + 变异/实证
> 验证」三段式落地；主线负责跨代理契约（stockResultRefresh 钩子）、schema-parity 补
> 断言、全量门禁与版本递增。**门禁（主线亲测）**：`npm test` **51 套件** + smoke 全绿
> （All tests passed）；`npm run lint` 0 错 0 警；`npm run version:bump` 已执行
> （app.js ?v=32b89af2 / style.css ?v=bcaedd4f / CACHE beadify-00ed6430，version.test
> 26 文件图自洽）。9 个代理对 12 处修复做了**变异测试**（人为回退修复 → 断言必红）。

## 1. 修复清单（33 条，按 20 号报告分组）

### A. 安全兜底 / HTTP 语义（P2-1/2/3/4）

- **P2-1 · lib/static.js:322-334** — db 后缀闸门从「未解码 pathname」移到 `resolvePublic`
  **解码后**按 `path.basename(r.file)` 判定，`/db%2Esqlite` 不再绕过；后缀族扩到
  `\.(sqlite|db)(-(wal|shm|journal))?$`（SQLite 边车文件全列入）。resolvePublic 是纯
  字符串/路径运算，拒绝仍发生在任何文件系统访问之前（保持「路径式 403 而非 ENOENT
  伪装」既有保证）。测试：static.test 4 例（%2E 两族 + journal 边车 + %2D 编码破功），
  真实落盘文件证明是 403 而非 404。
- **P2-2 · lib/static.js:239-256** — `tryRange` 增设 `If-Range`（RFC 9110 §14.4）：非
  精确匹配即整体忽略 Range（含 416 路径一并抑制），跨部署断点续传不再拼出新文件旧偏移
  的 206 分片。两处设计取舍入注：HTTP-date 形态按规范允许视为不匹配（安全全量重传）；
  刻意**不做弱转强**——强 mtime+size 校验器会让共享缓存合法拼合分片（§15.3.7.3），
  反而把拼接风险引进缓存层。测试 7 例（精确回显 206 / 失配 200 / W/ 弱器 / 日期形态 /
  416 抑制 / SPA fallback 双臂）。
- **P2-3 · server.js:985-1008** — og:title 快路径：PAT_CACHE 条目新增 `name` 字段
  （:759-766，模式行不可变故权威），暖缓存再验证以同输入同表达式铸出**字节一致** ETag
  并直接 304，**零 PostgREST 往返**；冷缓存走原 DB 路径不变。取数用裸 `PAT_CACHE.get`
  （非 patCacheGet）——分享页流量不刷新响应缓存 LRU。测试：计数 mock 证明暖 304 时
  dbHits 停在 2（末次 DB 命中后再无往返）且 ETag 与冷路径逐字节相同（无 304/200 摆动）。
- **P2-4 · schema.sql:142-144** — `REVOKE ALL … FROM anon, authenticated` 后仅
  `GRANT SELECT, INSERT`（TRUNCATE 不受 RLS 约束的口子随 ALL 一并封死；service_role
  不动，DELETE 功能保持）。schema-parity 新 §3c：全文件唯一 `GRANT…TO anon` 行
  deepStrictEqual 钉死（回退到更宽授权即红）。

### B. lib 基础设施（P2-5/6/7）

- **P2-5 · lib/redis.js `_updateRefs()`（7 处调用点）** — ref 纪律从「调度时一次性判定」
  升级为中心化谓词：`pending.length>0 ⇒ ref`，队列入队/超时清空/settle/重连武装四类
  路径统一调用。宕机期间排队 → 队列超时清空后，已 ref 的重连 timer 立即回退 unref，
  「idle client never pins the loop」不变量恢复。测试用 `timer.hasRef()` 直接钉住
  三态翻转（armed-unref → 入队 ref → 清空 unref）；变异：删 `_expire` 的调用 → 恰红。
- **P2-6 · lib/cluster.js:103/148** — drain 全部退出置 `exitCode=0` 前先
  `clearTimeout(drainTimer)`（shutdown 对称位同加 belt）：主循环被其它句柄 pin 住时
  10s 强杀 `exit(1)` 不再覆盖成功的 0，编排系统不再误判崩溃。测试捕获 setTimeout/
  clearTimeout 标记 10s timer，断言 armed → cleared、`proc.exit` 未执行；变异红。
- **P2-7 · lib/ogpool.js:97** — spawn 失败路径补上 error 路径已有的 `!servedOk` 门：
  健康池一次瞬时 EMFILE/ENOMEM 不再永久 latch `syncOnly`（退回主线程 50-300ms 同步
  阻塞且无恢复），后续 dispatch 重试 spawn。测试双臂：成功前失败仍 latch（坏部署
  降级保正确）/ 成功后失败不 latch 且排队任务由新线程承接；变异红。

### C. 前端正确性 / 竞态（P2-8/9/11/12/13/14）

- **P2-8 · app-stock.js:158-172 + app.js:1548（跨代理契约）** — closeStock 因
  `_pendingJob` 跳过重生成时置 `_stockRegenAfterJob`；新 `stockResultRefresh()` 挂在
  stock mixin，由 app.js `_refreshResultOverlays()` 的 `this.stockResultRefresh?.()`
  （可选调用，稀疏 harness 安全）在任务落地后触发补生成——严格模式下已录入的色不再
  按 0 配出且无提示。flag 先清后 generate，杜绝自激循环。测试 7 断言组（挂起期 no-op、
  落地后单次触发、二次落地 no-op、无 flag no-op、无挂起立即生成）。
- **P2-9 · localdb.js:130-184** — fbFlush 配额降级只逐出**旧**条目（keepId 保护新存档），
  「清空写空状态伪装成功」路径删除；新存档独占仍写不进 → 抛类型化
  `QuotaExceededError`（与 saveLocal 既有 catch→「本地保存失败：…」toast 对接），
  addPattern 失败回滚内存缓存。测试：超配额存档 assert.rejects、旧条目/token 幸存、
  localStorage 永不为空。
- **P2-11 · app.js:1370** — `document.hidden` 时双 rAF 派发改 `setTimeout(kick,16)`
  兜底（后台 rAF 永不触发、看门狗仅在 _dispatchGenerate 内武装——kick 悬挂则 loader
  假死且无超时）；后台 timer 虽被节流但**会**触发，两臂汇入同一 kick。测试：rAF 永不
  触发 + hidden → 0 次 rAF、1 次短 timer、flush 后 _pendingJob 置位且看门狗武装；变异红。
- **P2-12 · app.js:348** — 丢弃分支以 `_genQueued`（generate() 入队前置位、kick 自清，
  含取消路径）精确刻画「新任务已排队」：此时不再弹「请重新生成」（多余的第三次生成）
  也不 hideLoader（抖动）；undo-realign 型丢弃（无排队）保持原提示防 loader 悬挂。
  测试三臂（竞态静默/无排队提示/无挂起原行为）；变异红。
- **P2-13 · renderer.js:38/50-64** — ResizeObserver 之外增订 `matchMedia('(resolution:
  <dpr>dpx)')`（值特定查询，变更后重订阅）路由进既有 `_resizeView()`：两显示器 CSS
  尺寸相同缩放不同时 RO 不触发、`_dpr` 永久陈旧持续模糊的盲区补上；`destroy()` 解绑
  防泄漏，无 matchMedia 环境特性检测跳过。新 renderer-dpr.test：查询串/重订阅/旧监听
  解绑/backing 重建 280→560/重绘 800→1600/双监听 API/特性缺失容忍全断言。
- **P2-14 · localdb.js:83-112** — 版本化 `open(DB,3)` 的 `onblocked` 武装 8s 超时 →
  类型化 `BlockedError`（「请关闭其他 beadify 标签页后重试」），新标签保存不再永久
  挂起、按钮卡死无提示；成功/升级/出错路径清 timer，迟到的成功连接补 close 防泄漏，
  `dbp` 复位使下次操作重试。cloud.js 复核确认不含 IDB open（唯一版本化 open 点即
  localdb）。测试：mock 永不放行 + 捕获 timer（8s 零真实等待）断言单 timer/类型化
  拒绝/迟到连接关闭/后续重试。

### D. SW / PWA（P2-15）

- **sw.js:80/139-140/157-163** — install 壳闸门把**版本化入口** `js/app.js?v=…`（从
  extras 发现，bump 前为 null 时优雅退化为旧两键形态）纳入 missing 检查：版本化 put
  失败 → install 拒绝 → activate 不再删旧缓存，该代离线 503 直到下次 bump 的半实施
  遗留（07 号原始建议 vs 13 号只门裸键）闭合。测试：两失败臂（版本化键/裸键）均
  reject、skipWaiting 零调用；变异（回退裸键门禁）恰红。

### E. 前端 UX / a11y（P2-16/17）

- **style.css:20/134/241/374/416** — 新增专用变量 `--text-dim-strong:#b5a89b`、
  `--text-mute-strong:#b4a396`，仅用于选中态次级文本（mode-card.active/.brand-card.
  active/.conv-opt.active/.palette-item.pinned 四规则）：accent-soft 叠加复合底上
  4.32:1/3.46:1 → **4.98:1/4.75:1**（bg-card 最劣底；bg-elev/bg 更高），AA 4.5 达标；
  平面底全局色板不动。新 contrast.test：从 CSS 变量实算复合底亮度与 WCAG 比率（复算
  审计的 0.0405 数学），钉强变量三底全过 + 旧变量平面底既有阈值 + 四规则与强变量
  grep 级耦合（改回旧值/摘引用即红）——三处变异均红。
- **style.css:260/271** — loader/toast 静息态 `visibility:hidden`、`.show` 态
  `visibility:visible`，visibility 计入 transition（离散可动画：淡出期间保持可见，
  静息即移出无障碍树）——`role="status" aria-live` 的「正在生成…」不再对读屏全程
  曝光，淡入淡出保留。纯 CSS 修复，JS/App 零改动。contrast.test §4 钉住两规则族。

### F. 工具 / 数据安全（P2-18/19/20）

- **tools/backup-sqlite.js:105-125** — 撞名-覆盖路径的 unlink 失败烧共享 attempt 预算
  （>2 次硬错退 1 并点名文件），杀软持续占用时不再无限循环白付 VACUUM I/O。测试用
  目录占位（unlink 恒败的跨平台确定性形态）断言有界退出 + 错误文案。
- **tools/backup-sqlite.js:134-180** — prune 对留存候选复检：共享 `quickCheck`
  （重开只读 + `PRAGMA quick_check`，复用 node:sqlite，坏文件按 corrupt 逐出**不占**
  留存名额，集齐 keep 个健康快照即停）——「魔数完好的半途损坏」（VACUUM INTO 从页 1
  写，头部恒完好）不再绕过后缀门白占名额挤掉健康快照。测试：真头部截断体快照被逐、
  更旧的健康快照留任、日志计 corrupt。
- **tools/migrate-supabase.js:231-244** — `fetched===0` 抛 `EMPTY_SOURCE` 退 1（文案
  覆盖真空表/RLS 静默拒绝两因），`--allow-empty` 显式放行；`Prefer: count=exact` 刻意
  不加——计数走同一 anon RLS 过滤，两场景同返 0，无法判别（注释记因）。测试：无旗标
  双路径（正式/dry-run）拒绝、带旗标放行且校验照跑。
- **P2-34b · tools/backup-sqlite.js:184-187 + test/backup.test.js:18/102-104** — 工具
  改 `require.main` 门控并导出真实 `BACKUP_RE`，多位后缀断言从「自己正则匹配自己字符串」
  改为对真实模式断言（工具改名规则演化即红）。

### G. 配置 / lint / schema 对等（P2-21/22/23）

- **eslint.config.js:66-73** — flat config 全局按块**并集**合并的入口洞：Node globals
  块 `ignores` 增 `public/**`，浏览器代码用 require/Buffer/process 恢复 no-undef 报错。
  双向实证：探针文件修复前 0 no-undef（洞复现）→ 修复后 3 错；`npx eslint public/js
  public/sw.js` 全树仍零问题（无合法双环境文件）；探针已删。
- **schema.local.sql:93-116** — DO 块补齐 name_size/brand_shape/thumb_size/palette_shape
  四条（IF NOT EXISTS 同款幂等、表达式逐字拷自 CREATE TABLE、顺序对齐）：ALTER 升级库
  与新建库约束面 6/10 → **10/10**。schema-parity 新 §3d：括号/字符串感知的约束提取器
  断言 DO 块与 CREATE TABLE 的约束集**名字与空白归一化表达式全等**（单方言漂移即红）；
  代理另用一次性解析器验证 10/10、零表达式漂移、顺序一致。
- **README.md（三处外科手术）** — 游标改 `<id>@<created_at>`（CURSOR_RE 实态，按旧文档
  构造必 400 的坑封掉）、POST 返回体补 `createdAt`、deploy/ 清单 6/15 → 15/15；主线
  顺手把 cloud.js:111 同款过时注释（"next is a created_at cursor"）改正。

### H. 部署 / CI（P2-24/25/26）

- **ci.yml:111 + 注释重写** — golden job 补 `npm i --no-save playwright`（装模块于
  装浏览器之前）：`require('playwright')` 不再恒 MODULE_NOT_FOUND 被
  continue-on-error 吞绿——CI golden 断言史上首次真正可执行。`--no-save` 不改
  package.json/package-lock（临时目录实测 node_modules 之外零 git 变更）。YAML 无
  tab、缩进与兄弟 job 对齐（grep -P 权威复核）。
- **.gitattributes（新）+ DEPLOY-2026-11-06.md:75-88** — 行尾敏感工件钉死 LF
  （*.sh/*.service/*.timer/deploy/*.txt，注释完整记载 ufw 重放「grep 为 0 → 删光白名单
  加不回 → ESA 全站 502」故障链）；重放脚本改**先验证后删除**：解析 0 条段即报错退 1，
  不再先删后加。`git check-attr` 实测四文件 eol:lf；全文档 bash 块 `bash -n` 通过；
  重放 grep 对修改后 ip 清单仍 146+106=252 段；四文件 CR 字节 0。
- **esa-origin-pull-ips.txt:5-15** — 头部「均被覆盖」失实声明改写：如实记录
  47.97.242.0/24 **仅半覆盖**（.128/25 在列、.0-.127 无条目）与两假设不可兼得，附
  控制台复核 TODO（日期+对什么+两分支处置）；清单条目零增删（不臆造数据）。

### I. 测试基建（P2-27/28/29/30/31/32/33/34）

- **helpers.js:58 dbEnvClean** — 补剥 `REDIS_URL/PUBLIC_ORIGIN/TRUST_PROXY/DISABLE_HSTS`
  （逐个给出翻转哪条断言的正当性；CLUSTER_WORKERS/DB_TIMEOUT_MS 审后排除并记因）；
  sqlite/dbapi/localpg 三套件从手抄 delete 清单收敛到共享 clean + 显式叠加。投毒父
  进程实测：修复前 health `redis:"degraded"`、og:image 变 evil 域（假失败复现）→
  修复后全绿；p3-backend D3 `TRUST_PROXY:'3'` 等显式叠加照常工作。
- **helpers.js:69/93 killTree+startServer** — 8 处手抄 startServer 超时路径全部
  killTree 后再 reject（win32 taskkill /T /F、POSIX 组杀，run.js 同款）：慢启动孤儿
  server 毒化端口的故障模式根除。7 套件改共享封装（各保留自身端口/超时/就绪语形态），
  server.test 由其属主代理内联同款；sqlite 一次真实超时被树杀后立刻可重绑（实测）；
  全部运行后 netstat 扫 3985-3998 零孤儿。
- **pipeline.test.js（P2-29）** — perfect 档 + 库存五断言组：单珠耗尽换次近（Lab 度量
  takeAt）、约束在档证明（有/无 stock 结果 notDeepStrictEqual）、调用方数组不动、
  全耗尽 out=N、**f=1 全强度抖动档**（真 Floyd-Steinberg 扩散下账本不变式 cnt≤stock
  且确定性且异于无库存跑）——pipeline.js:786 字节化 dither 环路两形态（f=0/f=1）均
  钉死；变异（拆 REM 臂）三组断言齐红。
- **colormath.test.js（P2-30）** — 死断言（some(Boolean) 前置使 -1 分支不可达）删除并
  直钉真实契约：全过滤 allow() 必答 -1（双指针走尽 + `Infinity>=Infinity` 停机）、
  空板 n=0 短路 -1（takeAt/takeRgb 的 OVERFLOW 判定依赖此答案）；变异（-1 改 0）红。
- **legend.test.js（P2-31）** — exportPngBlob/physPng 零覆盖补齐：pHYs 块位置（首个
  IDAT 前、gAMA 偏移证位）/长度 9/类型/4000ppm/unit=1/CRC 与**测试内独立按位 CRC-32
  重算**全等、插入点前后字节不变、toBlob null → reject（钉实际行为：抛「PNG 编码
  失败」无降级）、physPng 失败 → 原样回传原 blob（降级）、导出位图即位释放。
- **sw.test.js（P2-32/33）** — /api/* 离线 503 JSON 契约（status/content-type/
  `error==='offline'&&code==='offline'`——cloudErrMsg 所解析的精确字段）+ 非 api 路径
  纯文本兜底对照；activate 删旧缓存臂（旧删新留，当前缓存名从 sw.js 源码派生、bump
  免疫）+ install 壳闸门双失败臂。三处变异（body code 改 'net'/activate 全删/门禁回
  退）均恰红。
- **P2-34a/c** — localdb.test：v1→v3 迁移**故障注入**（failReqStore:'library' 模拟
  真实 IDB 升级事务回滚）→ 版本回 1、legacy 店与记录完好、无半迁移店；清障重开迁移
  干净重试（「失败整体回滚、重试安全」注释首次有证）。p3-render：10s 真 revoke timer
  改捕获式（套件退场 10.07s → 0.101s 实测）。

## 2. 验证矩阵（33/33）

| P2 | 修复证据（file:line） | 回归测试 | 附加实证 |
|---|---|---|---|
| 1 | static.js:322-334 解码后闸门+边车族 | static.test 4 例 | 真实落盘证 403≠404 |
| 2 | static.js:239-256 If-Range | static.test 7 例 | RFC 设计取舍双注 |
| 3 | server.js:985-1008+:759-766 | server.test 暖 304 dbHits=2 | ETag 字节一致断言 |
| 4 | schema.sql:142-144 | schema-parity §3c | 文本级（无活库，如实声明） |
| 5 | redis.js `_updateRefs`×7 | redis.test hasRef 三态 | 变异红 |
| 6 | cluster.js:103/148 | cluster.test timer 捕获 | 变异红 |
| 7 | ogpool.js:97 | ogpool.test 双臂 | 变异红 |
| 8 | app-stock.js:158-172 + app.js:1548 | stock-ui.test 7 断言 | 跨代理契约双向落位 |
| 9 | localdb.js:130-184 | localdb.test 配额组 | 旧断言（钉旧 bug）已替换 |
| 11 | app.js:1370 | ui-app.test 新块 | 变异红 |
| 12 | app.js:348 `_genQueued` | ui-app.test 三臂 | 变异红 |
| 13 | renderer.js:38/50-64 | renderer-dpr.test（新） | 双监听 API+缺失容忍 |
| 14 | localdb.js:83-112 | localdb.test blockHold | 捕获 timer 零真实等待 |
| 15 | sw.js:80/139/157-163 | sw.test 失败双臂 | 变异红；bump 免疫 |
| 16 | style.css:20/134/241/374/416 | contrast.test（新） | 4.98/4.75 实算+三变异红 |
| 17 | style.css:260/271 | contrast.test §4 | visibility 离散动画保淡出 |
| 18 | backup-sqlite.js:105-125 | backup.test 4b | 有界预算钉死 |
| 19 | backup-sqlite.js:134-180 | backup.test 8 | 真截断快照+quick_check |
| 20 | migrate-supabase.js:231-244 | migrate.test 双路径 | count=exact 不可判别记因 |
| 21 | eslint.config.js:73 | 探针 0→3 no-undef | 全树 lint 仍零问题 |
| 22 | schema.local.sql:93-116 | schema-parity §3d | 10/10 表达式全等 |
| 23 | README 三处 + cloud.js:111 | 程序化清点 15/15 | 旧串零残留 grep |
| 24 | ci.yml:111 | —（CI 侧） | 临时目录实测 --no-save 零清单变更 |
| 25 | .gitattributes + DEPLOY md:75-88 | git check-attr 四文件 lf | bash -n 全过；CR=0 |
| 26 | esa txt:5-15 | grep 仍 252 段 | 控制台复核 TODO（部署侧） |
| 27 | helpers.js:58 | 投毒父进程全绿 | 修复前假失败复现实录 |
| 28 | helpers.js:69/93 + 8 套件 | 各套件绿 | 真实超时树杀实测+netstat 零孤儿 |
| 29 | pipeline.test 新块 | 5 断言组 | 变异红；f=1 抖动档入账 |
| 30 | colormath.test 新块 | -1 契约直钉 | 变异红；死断言删除记因 |
| 31 | legend.test 新块 | pHYs/CRC/拒绝/降级 | 测试内独立 CRC-32 |
| 32 | sw.test 新块 | 503 JSON 契约 | 变异红 |
| 33 | sw.test 新块 | activate 删旧臂+失败臂 | 变异红 |
| 34a/b/c | localdb/backup/p3-render | 三处 | 迁移回滚/真实 RE 导入/10.07s→0.101s |

（P2-10 于第六轮随 P1-1 统一令牌守卫根治，见 21 号报告。）

**门禁**：`npm test` → **All tests passed**（51 套件 + smoke，merged App 244 方法）；
`npm run lint` → 0 错 0 警；`npm run version:bump` → app.js ?v=32b89af2、style.css
?v=bcaedd4f、CACHE beadify-00ed6430（version.test 26 文件依赖图 + preload 22 自洽）。

## 3. 残留与知情项

1. **部署侧待办**（本机不可达，如实声明）：①CI golden job 修复后**首次真跑**须在
   GitHub Actions 观察一次（字体栈亚像素差异按既定 continue-on-error 口径作告警）；
   ②ESA 控制台对 47.97.242.0-.127 复核（TODO 已入清单头部）；③`git add --renormalize`
   是独立用户决策（全仓大 diff），脚本硬化的先验证后删除已覆盖过渡期；④源站
   /root/esa-origin-pull-ips.txt 下次维护时用 LF 副本重传；⑤P2-4 的 SQL 为文本级验证
   （无活 Supabase）。
2. **浏览器/硬件侧**（契约已测、端到端待真环境）：stockResultRefresh 两标签联动、
   BlockedError 真浏览器 toast、跨显示器 dpr 切换（真机 Chromium 时序）、读屏实测
   loader 曝光（NVDA/VoiceOver）。
3. **代理知情取舍**（均为有意设计并留测试钉住）：If-Range 弱回显语义（弱器永不授权
   206，跨部署损坏已封、同 ms 碰撞沿用弱 ETag 既有接受度）；ogpool 成功后瞬时失败的
   排队任务等待下次 dispatch 重试（不加 ref 重试 timer，防重新引入 P2-5 类 pin）；
   migrate 的 count=exact 无法判别 RLS 拒绝与真空表故只用显式旗标；P2-1 使目录名恰为
   *.db 的 `/foo.db/` 从 SPA 壳统一改 403（更正确，无测试依赖旧行为）。
4. 20 号报告 **P3×~165** 未在本轮范围；生产代码两处观察（pipeline.js:517 availMemo
   键乘 4096 上界、:501-504 inStock 解引用依赖调用点三元守卫）为 P3 清单既有条目，
   代理只读上报未改。
5. 工作区仍未提交（累计 ~9676 行插入/43 个跟踪文件改动 + 大批未跟踪新文件）——建议
   尽快分主题提交固化（延续 19/21 号口径）。

— 第七轮修复主线（13 并行代理 + 主线整合），2026-11-07
