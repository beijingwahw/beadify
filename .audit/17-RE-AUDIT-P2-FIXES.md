# 第二轮复审 P2 修复矩阵（15-RE-AUDIT.md · 93 条全量落地）

> **状态（2026-11-06）**：15-RE-AUDIT 报告的 **P2×93 已全部处理并验证**，逐条矩阵见下（12 组）。
> 门禁：`npm run lint` 0 错 0 警；**全量 48 测试套件 + smoke 全绿**（本轮新增 `test/golden` CI 可选 job
> 与 13 个既有套件的回归扩展）；版本哈希已 bump（`version.test` 自洽校验通过）；golden 门在无
> playwright 的本机按设计自跳过（本轮新增 CI `golden` job 让三画家对拍在 CI 真跑，continue-on-error）。
> P1×13 修复见 16-RE-AUDIT-P1-FIXES.md，本轮无回归。

## 修复矩阵

### A. 服务端健壮性 / HTTP 语义（9）

| # | 位置 | 修复 | 回归验证 |
|---|---|---|---|
| A1 | server.js 路由入口 | **HEAD 归一为 GET**（RFC 9110 §9.3.2）：`/api/patterns*`、`/api/og/*` 不再 405 合法 HEAD；Node 在响应构造时已按原方法关闭 `_hasBody`，字节自动抑制而头（含 content-length）保持 GET 形状 | server.test.js 新块：HEAD health 200+空体+content-length>0；HEAD patterns 503（同 GET，非 405）；HEAD og 非 405 |
| A2 | server.js apiOgImage | **OG L1 命中移到 requireDb 之前**（与 pattern L1 同序）：DB 30s 退避期内已缓存 PNG 照常应答，不再白耗读配额换 503 | 结构性对齐（既有 og.test/dbapi OG 断言全绿） |
| A3 | server.js LIST_CACHE | **16MB 字节预算**（同 PAT/OG 纪律）：敌手种入满额 thumb + 32 游标重放的 ~192MB 驻留被预算截断；TTL 清扫与 LRU 逐出同步记账 | 结构性；dbapi 微缓存行为测试（prime→hit→POST→miss）不变 |
| A4 | server.js readShell/shellHints | **单 fd fstat+read**（lib/static.js 同类修复的跟进）：换部署瞬间 ETag/压缩键与字节不再可能来自两个文件句柄 | 结构性；share ETag/304/压缩测试全绿 |
| A5 | db.js `floorEnv` + server/dev-server | 地板改经 `floorEnv`：显式低值仍被钳制但**在 stderr 点名公告**（不再 Math.max 静默改写）；dbEnv 三处换用 | server.test.js：PROBE_X=8 → 16 + `config: PROBE_X=8 is below the safe floor 16` 落 stderr；未设变量用默认值无告警 |
| A6 | server.js shareOrigin | PUBLIC_ORIGIN 未设且 Host 非 localhost 时**一次性 console.warn**（CDN 前置部署的缓存投毒面提示） | 结构性 |
| A7 | db.js getSvcDb | 开头补 `if(closed)return null`：排水期间不再重建 service 客户端（与 local/sqlite 路径对齐） | 结构性；closeDbs 闩锁测试不变 |
| A8 | db.js intEnv | `Number.isInteger` 分支：`PORT=3000.5` 在 env 门即退 1（不再流入 listen 的同步裸 RangeError） | server.test.js：PORT=3000.5 退出 1 + `invalid PORT=3000.5` |
| A9 | dev-server.js send | 补 **content-length**（与 prod send 同形）：dev 不再全量 chunked，HEAD/代理语义可复现 | p3-backend dev-server 断言 + 结构性 |

### B. lib 基础设施（9）

| # | 位置 | 修复 | 回归验证 |
|---|---|---|---|
| B1 | lib/redis.js parseOne | RESP 整数回复 `/^-?\d+$/` 校验（对齐 bulk 长度守卫）：`:abc` 不再变 NaN 流入限流恒假 | redis.test.js：`:abc`/`:1.5` 抛 `bad RESP integer`，`:-7` 正常解析 |
| B2 | lib/redis.js parseUrl | `decodeURIComponent` 包 try：坏百分号编码报 `invalid REDIS_URL`（非裸 URIError） | redis.test.js：`redis://us%zz:…` 断言 /invalid REDIS_URL/i；合法编码口令仍解析 |
| B3 | lib/redis.js exec | 逐条命令必须是**非空数组**：字符串命令按字符迭代成畸形帧→槽位永不结算→假死链判定的路径在入口拒绝 | redis.test.js：`['PING']`、`[[]]` 均拒绝 |
| B4 | lib/redis.js 全部错误点 | **挂 `.code`**（ER_CLOSED/ER_BATCH/ER_FULL/ER_TIMEOUT/ER_LOST/ER_RESP），exec 头注同步列出 | redis.test.js：三类可触发码逐一断言 |
| B5 | lib/static.js 304 分支 | 可压缩类型 304 补 `Vary: Accept-Encoding`（RFC 9110 §15.4.5：共享 ETag 下中间缓存须按编码分键刷新） | static.test.js：压缩 304 带 Vary；二进制 304 不带 |
| B6 | lib/static.js 压缩路径 | 普通路径压缩失败**降级 identity**（`.catch(()=>buf)`，对齐 serveShell 纪律），不再落外层 500 | 结构性（serveShell 既有 seam 测试同语义） |
| B7 | lib/querybuilder.js then | **惰性缓存 exec promise**：二次 await 不再重跑语句（insert 双写陷阱）；exec() 显式调用仍可重跑 | sqlite.test.js 新块：同一链 await 两次仅插入 1 行 |
| B8 | lib/querybuilder.js select/delete | `delete().select()` 不再翻转 `_kind`（DELETE 静默变 SELECT）；select 列清单作为 RETURNING 用，默认仍 `RETURNING id` | sqlite.test.js：`delete().select('id')` 真删行且返回列；旧行为断言不变 |
| B9 | lib/pgrest.js parseOr | term() 递归**深度上限 32**（深嵌套栈溢出的潜伏缺口闭合） | 结构性（白名单调用面不可达，防御性） |

### C. SQLite/pg 运维（4）

| # | 位置 | 修复 | 回归验证 |
|---|---|---|---|
| C1 | lib/sqlite.js 构造 | **busy_timeout 前移**（WAL 切换自身抢锁不再裸抛 SQL_BUSY）+ 整段 try/close（中途抛错不再泄漏 fd×重试次数） | sqlite.test.js WAL/写写冲突套件全绿 |
| C2 | lib/sqlite.js 守卫 + lib/static.js | win32 **realpath 父目录 + 全小写比较**（`PUBLIC\db.sqlite` 不再绕过）；静态层新增 `*.sqlite/*.db(-wal/-shm)` 后缀 **403 兜底**（复核注建议的两层都做） | sqlite.test.js public 拒绝两例 + static.test.js 新块：`/leak.db`、`/leak.db-wal` 403 |
| C3 | lib/localpg.js | pool idle 错误**记一行日志**（DB 重启/NAT 断链可观测，不再 `()=>{}` 全吞） | 结构性 |
| C4 | lib/ogpool.js stop | **实现向头注对齐**：stop() 先 dispatch，队列任务在窗口内排空（可复用空闲 worker、绝不新孵化）；超时才拒绝残余 | ogpool.test.js 6b：size-1 池 + 排队任务在 drain 窗口内逐字节正确解决 |

### D. 前端竞态 / 状态一致性（9）

| # | 位置 | 修复 | 回归验证 |
|---|---|---|---|
| D1 | app.js 滑块 | `sizeDebounced` 标志：拖动中停 ≥400ms 触发 debounce 后，松手 change 不再二次 generate（少一层无意义 undo 快照） | 结构性（闭包标志） |
| D2 | app.js loadFile | 提交新图时**全量清除旧结果态**（jobId/watchdog/_pendingJob/_genSeq/result/undo/redo/pills/导出钮——clearImage 的结果半区镜像）：跨图 Ctrl+Z 不再把 A 图网格贴上 B 源 | 结构性（与 clearImage 同语汇） |
| D3 | app.js _workerFailed | respawn 后 worker 仍为 null 的腿补 `_fallbackToSync`：任务不再悬挂、loader 不再永驻 | worker-supervise.test.js 5b：Worker 构造抛错 → 同步回退 + pendingJob 清空 + 提示 |
| D4 | app.js openScan | 开新扫描前先 post `scanCancel`：叠加扫描的旧任务不再在 worker 队列里白烧（拖慢后续 generate） | 结构性（worker 侧 token 递增幂等） |
| D5 | app-editor.js closeCrop/cropSkipGo + app.js Escape | 所有关闭路径（X/跳过/Esc/应用）统一 `closeCrop()`：**释放 `_cropSrc` 工作副本**（rotate 造成的 4096² 长驻内存） | ui-app.test.js：closeCrop 隐藏 + `_cropSrc/_cropRect` 置空 |
| D6 | app-cloud.js loadShared | `_shareSeq` 序号：URL 自动加载与用户点击交错时**慢响应整体丢弃**（含 catch 分支），loader 归属移交给最新加载 | gallery-race.test.js 新块：后发先至应用、迟到响应不动状态 |
| D7 | app-cloud.js 画廊 | `_galDeleted` 墓碑集（tab 切换重置）：在途分页响应里的已删 id 过滤，**幽灵卡不再复活** | gallery-race.test.js 新块：墓碑过滤 1 张、无墓碑渲染 2 张 |
| D8 | app-cloud.js saveLocal/删除按钮 | saveLocal **busy 禁用**（finally 恢复结果门控态）；两处删除 ✕ 在 DELETE 在途时禁用、失败恢复 | 结构性 + galhint saveLocal 路径全绿 |
| D9 | app-stock.js saveStockData | 合并分支遇**不可读存储**（null/非对象）中止合并、按全量写当前会话数据 + console.warn——一次普通编辑不再清光其它品牌库存并覆盖损坏串 | 结构性（p3-ui 多标签合并测试不变） |

### E. 前端 UX / a11y（8）

| # | 位置 | 修复 | 回归验证 |
|---|---|---|---|
| E1 | index.html + app.js | 质量模式 radiogroup **roving tabindex**（syncModeAria 维护：仅选中项 tabindex=0）+ **方向键选中并聚焦**（gal-tabs 同款契约） | ui-app.test.js：选中卡 tabindex 0、其余 -1 |
| E2 | index.html + tools/gen-icons.js | 新生成 **og-default.png（1200×630 珠阵卡）**，默认 og:image/twitter:image 指向它——静态声明的 1200×630 第一次为真 | og.test.js：断言新 URL + 直接读 IHDR 验证 1200×630 |
| E3 | index.html | 两个互补 `<aside>` 补 `aria-label`（图纸设置 / 色卡与统计） | 结构性 |
| E4 | index.html + style.css | **11 处 h3 全部升 h2**（弹窗/面板标题），h1→h3 跳级消除；4 处 CSS 选择器同步 | 结构性（无 JS/测试依赖 h3） |
| E5 | style.css | `.stat-chip .num.hot` 提亮至 `#f0685f`（4.26:1 → 过 AA 4.5），注释记录依据 | 结构性 |
| E6 | style.css | 四类文本控件（text-input/conv-select/cmp-select/cmp-filter/stk-input）补 `:focus-visible` 环（range 同款修复），键盘焦点不再只剩 1px 变框 | 结构性 |
| E7 | style.css ≤780px | `.stk-input` 纳入 16px 字号地板（iOS 聚焦库存格不再缩放视口） | 结构性 |
| E8 | sw.js 子资源分支 | 未缓存+离线的子资源**合成 503 Response**（对齐导航分支，respondWith 不再兑现 undefined） | sw.test.js 新块：离线子资源 resolve 出 503 + text/plain |

### F. 渲染 / 导出 / 性能（9）

| # | 位置 | 修复 | 回归验证 |
|---|---|---|---|
| F1 | renderer.js _drawHeat | 可视下界**标尺修正**（与 _drawHighlight 同修）：显示标尺时尺条下方 ~22px 热力带不再缺失 | 结构性（同一代数复验） |
| F2 | renderer.js exportPngBlob | toBlob 回调里**立即 `width=0;height=0`** 释放导出位图（后备画布之外的第二块 16M 像素不再等 GC） | 结构性 |
| F3 | renderer.js physPng | 导出 PNG 注入 **pHYs 物理分辨率块**（5mm 珠距 → px/m）：72dpi 默认解释下 100% 打印 ~2× 失控消除；失败降级原 blob | renderer 模块导入检查 + 结构性（CRC32 与 lib/png.js 同算法重实现，浏览器 ESM 无法引 Node CJS） |
| F4 | app-export.js exportPrint | createObjectURL 之后全部路径经 `revokeUrl()`（成功分支 setTimeout 之外，**新建 catch 兜底**）：行构建/开窗/写文档抛错不再泄漏 blob URL | print-wait.test 既有 revoke 断言 + 结构性 |
| F5 | app-export.js exportCsv | **300ms 重击锁**（同步路径的 busy 等价物）：双击不再产出两份 CSV/两个 10s blob URL | 结构性 |
| F6 | app-editor.js 调色板 | pin 点击监听开头 `closest('.pi-replace')` 短路：点「换」不再连带翻转 pin（stopPropagation 救不回先注册的兄弟监听器） | 结构性 |
| F7 | app-editor.js 裁剪 | 方形锁收缩后**按 oppOf 重锚固定对角**（ne/nw/sw 拖拽固定角不再滑走），并钳回画布内 | 结构性（几何推导注释） |
| F8 | pipeline.js 抖动循环 | `matchAtLin`：!REM 完美档直接 **linearToLabInto**（新 Into 孪生）——消 3×pow 的 linear→8bit→Lab 量化往返（≤0.5/255）；研究度量/库存路径保持字节接口 | worker≡sync 逐位对拍 + pipeline 全部既有断言（红蓝格子精确索引）不变 |
| F9 | appearance.js | `rgbToIctcpInto` / `rgbToHellwigJabInto`（oklab 已有）：研究度量每像素 1-2 个 boxed triple 分配归零（运算序逐字相同，位相同结果） | appearance oracle 对拍零失配（既有测试） |

### G. 性能 / 内存（其余）（5）

| # | 位置 | 修复 | 回归验证 |
|---|---|---|---|
| G1 | pipeline.js availRgb | **（颜色键, 库存版本）memo**：版本仅在珠色 **1→0 耗尽**时递增（集合变化的唯一边界）——常用珠耗尽后的全调色板 O(n) 复活扫描（25M 距离）消灭 | pipeline 库存路径既有断言（swaps/out 计数）全绿 |
| G2 | pipeline.js + worker.js + app.js | medium 档 **LUT 跨调用复用**：调用方持有 `{key,lut}`（worker 按 PAL_TOK+metric、换调色板即弃；同步路径按 _palTok），pipeline 追加内容导出的 gamut 臂 | pipeline.test.js 新块：同键复用同一 Int32Array、异键重建、无缓存逐位一致 |
| G3 | resample.js | 复用 `CM.SRGB_LIN_LUT`（导出），删除自建 256 项重复表 | resample.test 位精确系列不变 |
| G4 | app.js state | 删除 `state.pinnedColor` 死字段（实例属性是唯一真轨），防未来整态持久化时漂移 | smoke 合并 + ui 套件全绿 |
| G5 | app.js window drop | 仅当目标**非可编辑元素**时 preventDefault：文本可拖入输入框（含库存导入文本域），文件拖栏外导航防护保留 | 结构性 |

### H. 数据 / schema / 注入兜底（4）

| # | 位置 | 修复 | 回归验证 |
|---|---|---|---|
| H1 | schema.sql 策略 + schema.local/sqlite CHECK | `data` 增加** base64 字母表律**（PG `~ '^(v2:)?[A-Za-z0-9+/]+={0,2}$'`；sqlite 用 NOT GLOB 双臂含 v2 前缀 substr）——定长垃圾不再直写落库 | schema-parity.test（长度律×字母表）全绿 |
| H2 | schema.sql + schema.local.sql | **DO 块按 pg_constraint 探测补齐五个 CHECK**（grid/tier/max_colors/mode/data_nonempty，local 另含 data_encoding），`NOT VALID`（存量垃圾行不炸迁移、新写全部生效）；local 头注同步 | migrate.test schema 形状断言 + localpg/sqlite 套件全绿 |
| H3 | schema.sql 插入策略 | `created_at >= now()-interval '1 minute'`：泄露 anon key 不能伪造时间戳永久置顶画廊/失真游标 | 结构性（策略形状由 schema-parity 把关） |
| H4 | lib/ogimage.js hexToRgb3 | 全串 `/^[0-9a-fA-F]+$/` 前置（`'1zz'`→parseInt 部分解析 1 的静默错色消灭），NaN 分支保留为纵深 | 结构性（og 渲染字节由 ogpool/og 套件对拍） |

### I. 部署 / CI / 运维（7）

| # | 位置 | 修复 | 回归验证 |
|---|---|---|---|
| I1 | deploy/nginx.conf | `client_max_body_size 8m→1m` + 注释改为真实 MAX_BODY=512KB：注定 413 的请求不再白 buffering 8MB | p3-backend nginx 断言 |
| I2 | deploy/acme-renew.service | ExecStart 补 **`-w /var/www/certbot`**（80 vhost 的 ACME 短路真正可用，不再抢端口的 standalone）；口径统一 90 天有效期/60 天起续窗口（与 README 一致） | p3-backend ACME 路径断言 |
| I3 | deploy/acme-renew.service | **沙箱指令**：NoNewPrivileges + ProtectSystem=strict + ReadWritePaths（acme 目录+证书目录）+ PrivateTmp（对照 beadify.service） | 结构性 |
| I4 | deploy/nginx.conf www vhost | 显式 `ssl_protocols TLSv1.2 TLSv1.3;`（拷到老 nginx 不回落 1.0/1.1） | 结构性 |
| I5 | .github/workflows/ci.yml | concurrency 组键加 `event_name`：同分支 push 不再砍掉手动 dispatch 的 preheat --warm | p3-backend ci.yml 断言 |
| I6 | .gitignore | 补 `*.db-journal` 与 `test/golden/*.actual.png`（`git add -A` 不再误收凭据日志边车/大调试图） | 结构性 |
| I7 | README.md | RLS 表述改为「执行 schema.sql 即自动启用」（ENABLE+策略+REVOKE 是文件本体，非示例） | 结构性 |

### J. 工具链（7）

| # | 位置 | 修复 | 回归验证 |
|---|---|---|---|
| J1 | tools/backup-sqlite.js | 撞名旧文件先验 **SQLite 魔数**：VACUUM 半途失败的部分写占位被原位覆盖（不再 -1/-2 绕行积攒损坏快照） | backup.test 双撞名块 + 结构性 |
| J2 | tools/bump-version.js | tmp 名加 pid（并发互踩消除）+ 注释降级为诚实措辞（无 fsync，断电退化为「重跑工具」而非混合态） | version.test 临时副本路径 |
| J3 | tools/fetch-fonts.js | **fonts.css 先写**（混合态窗口收窄到相邻两写之间，注释记录取舍）+ **未引用 woff2 清理**（上游删改子集不再永久滞留） | fonts.test「磁盘无孤儿」断言首次有了实现支撑 |
| J4 | tools/migrate-supabase.js | 重试前 `res.body.cancel()`：5xx/429 不再每发泄漏一个 undici socket 至 30s | 结构性 |
| J5 | tools/migrate-supabase.js | `--ids-file` **页级增量 append**（run 开头截断）：页中途失败时已插行同样有回滚依据 | 结构性 |
| J6 | tools/gen-xref.js | 数据集 `color-name` 白名单 `[A-Z0-9-]` + `color` 6 位 hex 校验：上游被污染不能注入生成 JS 串 | xref.test uid 规则套件 |
| J7 | tools/gen-icons.js + tools/oracle | gen-icons 原子写（tmp+rename，pid 后缀）+ og-default 生成；oracle `os.replace` 原子写基准；requirements **numpy==2.5.4 锁死**（venv 实测版本，头注口径补齐） | gen-icons 实跑产出三文件；oracle 基准不变 |

### K. 测试有效性（15）

| # | 位置 | 修复 | 回归验证 |
|---|---|---|---|
| K1 | test/cluster.test.js + lib/ratelimit.js | `WINDOW_SCRIPT` 导出 + **断言 EVAL 正文逐字等于脚本**（旧断言只看命令形状，脚本改坏限流退化仍全绿） | cluster.test.js 本身 |
| K2 | test/localpg.test.js | 两处 `resolve(assert.fail(...))` → **reject(new Error(...))**（原反模式：实参同步抛、promise 永不结算、以 uncaughtException 崩套件） | 套件退出路径 |
| K3 | test/dbapi.test.js | 微缓存失效断言**重建因果**：先 miss→hit 点火缓存项，再 POST，断言窗口内 miss（旧版归因于更早 DELETE，写路径什么也没钉住） | dbapi.test.js 新块 |
| K4 | test/sqlite.test.js | 真实 sqlite 后端 **DELETE 负路径**：无 token 401 / 错 token 403 / 正确 200 / token 重放 404 | sqlite.test.js 新断言 |
| K5 | test/sqlite.test.js | rmDb 前**等待 server 'exit'**（win32 kill 异步终结与句柄释放的竞态闭合） | 结构性（Windows 本机即验） |
| K6 | test/corebench.test.js | farRatio **降级为记录输出**（0.5 地板距实测最差 0.60 仅 17% 余量，高负载假失败）；近场 ≥5x 门槛保留 | corebench 绿 |
| K7 | test/p3-backend.test.js | 四台 e2e 服务器改 **dbEnvClean**（开发机导出的 SUPABASE_*/DATABASE_URL 不再击穿 db-off 前提） | 结构性 |
| K8 | lib/static.js + test/p3-backend.test.js | `ENC_CACHE_MAX` 导出并引用（上限改名不再静默作废断言语义） | p3-backend.test.js |
| K9 | test/p3-backend.test.js | stopServer 的 4s SIGKILL 兜底 **exit 时清掉并 unref**（套件不再白等） | 结构性 |
| K10 | test/p3-backend.test.js | 三处「runner 同进程执行套件」注释**更正**为每文件独立子进程 | 注释 |
| K11 | test/galhint.test.js | finally **保存并恢复** document/location（不再 delete 全局） | 结构性 |
| K12 | test/worker.test.js | `global.onmessage` finally 恢复（self===global 写入泄漏）；waitScanDone 改**墙钟期限**（原 tick 预算与 setTimeout(step,0) 单跳调度强耦合，实现加一个 yield 即假失败） | worker.test 绿 |
| K13 | test/gallery-race.test.js | `LocalDB.clearAll()` 移入 try（它抛出不再泄漏 parking fetch 桩/跳过 finally） | 结构性 |
| K14 | test/mock-redis.js | held 记录 `{sock,reply}`，release **只回原连接**（真 Redis 语义；双客户端 hold 用例的槽位错位隐患消除） | redis.test 断连/重连路径 |
| K15 | redis/backup/golden 三合一 | AUTH 去重断言收紧 **1-2 条**（dedupe 门是 `now-last≥backoff` 且 backoff 领先排程，窗口内确定性恰 1 条）；backup win32 守卫改**唯一探针目录**（不删真实 public/backups、不混淆存在与污染）；CI 新增 **golden 可选 job**（装 chromium 真跑 test:golden，continue-on-error） | redis.test/backup.test/ci.yml |

### L. 代码卫生（7）

| # | 位置 | 修复 | 回归验证 |
|---|---|---|---|
| L1 | public/js/brands.js | FULL 与 ORDER **共享同一 entry 对象**（byCode 索引）：`===`/Set/indexOf 按引用比较不再静默失败；uid 标注一次覆盖两视图 | brands.test 768 uid 全扫 + 转换链 |
| L2 | pipeline.js / colormath.js | pickSubsetLegacy、createScanMatcher 标注 **TEST-ONLY REFERENCE**（防误接入生产路径） | 注释 |
| L3 | colormath.js createScanMatcher | 第二循环 `thr` 再赋值**死存储删除**（候选集已收集，注释说明为何更新无意义） | corebench 位相同结果 |
| L4 | pipeline.js process | maxColors 归一化改**局部变量**（不再写回调用方 options） | pipeline.test.js 新块：o.maxColors 原样 |
| L5 | pipeline.js forEach | 遮蔽外层 `o`/`src` 的局部改名 `off`/`coords` | lint + 全绿 |
| L6 | localdb.js getPattern | 提前 return 前补 `histP.catch(()=>{})`（遗留未处理 rejection 消除） | localdb 套件 |
| L7 | app-stock.js storage | 监听扩展到 `beadify:stockProfiles:v1`：档案列表跨标签刷新，点已删档案不再静默重置 | 结构性 |

## 设计取舍记录

- **A1 HEAD 归一在路由入口 mutate `req.method`**：Node 在响应构造时（'request' 事件之前）已按原始
  HEAD 关闭 `_hasBody`，后续写体自动丢弃——归一后处理器全部按 GET 计算完整头（含 content-length，
  RFC 正确的 HEAD 表示），无需每处 send 分支特判。
- **A5 选择「公告」而非「抬 min」**：REQUEST_TIMEOUT_MS=0 在 Node 语义里是合法的「禁用」，把 min
  提到地板会让它无法表达；floorEnv 保留地板但把改写暴露在 stderr，操作者可见可裁。
- **F8 只给 de2000+无库存路径开直通**：研究度量转换器是 RGB 原生（oklab 内部自做线性化），库存路径
  需要 takeAt 的字节接口——两者维持原路；主产品路径（完美档默认 CIEDE2000）拿到全部收益。
- **F3 pHYs 以 5mm 标准珠距定义物理尺度**：cs·sc·ks 设备像素/珠 ÷ 0.005m = px/m，100% 打印即真实
  珠大小；chunk 注入失败降级原 blob（打印增强绝不弄挂导出）。
- **G2 缓存挂调用方而非模块级**：worker 与同步路径各自持有（PAL_TOK/_palTok 生命周期不同），模块级
  Map 会把测试与多 App 实例的调色板互相污染；key 未命中即重建，正确性从不依赖缓存。
- **H2 用 NOT VALID 而非 VALIDATE**：校验会扫描并在存量垃圾行上炸掉整个迁移（Supabase 场景等于
  拒绝升级）；NOT VALID 对全部新写生效，正是「兜底」的职责边界。
- **J3 取「css 先写」而非内容寻址文件名**：fonts.test 与 index.html preload 锁死 `-latin.woff2?v=`
  形状；改名方案需联动 preload 重写与测试迁移，收益（µs 级窗口→零）不抵范围。注释如实记录残留窗口。
- **K6 far 档降记录**：两 matcher 结果位相同（上方钉死），far 计时不含正确性信息；0.5 地板在忙机
  上是掷硬币，删除比放宽更诚实。

## 本轮变更文件清单

源码：`server.js` · `db.js` · `dev-server.js` · `lib/static.js` · `lib/redis.js` ·
`lib/querybuilder.js` · `lib/pgrest.js` · `lib/sqlite.js` · `lib/localpg.js` · `lib/ogpool.js` ·
`lib/ratelimit.js`（导出）· `lib/ogimage.js` · `public/js/app.js` · `public/js/app-editor.js` ·
`public/js/app-cloud.js` · `public/js/app-export.js` · `public/js/app-stock.js` ·
`public/js/pipeline.js` · `public/js/worker.js` · `public/js/renderer.js` · `public/js/resample.js` ·
`public/js/appearance.js` · `public/js/colormath.js` · `public/js/brands.js` · `public/js/localdb.js` ·
`public/js/sw.js` · `public/index.html` · `public/css/style.css`
schema：`schema.sql` · `schema.local.sql` · `schema.sqlite.sql`
部署/CI：`deploy/nginx.conf` · `deploy/acme-renew.service` · `.github/workflows/ci.yml` ·
`.gitignore` · `README.md`
工具：`tools/backup-sqlite.js` · `tools/bump-version.js` · `tools/fetch-fonts.js` ·
`tools/migrate-supabase.js` · `tools/gen-xref.js` · `tools/gen-icons.js`（含新 og-default.png）·
`tools/oracle/gen_reference.py` · `tools/oracle/requirements.txt`
测试：`test/run.js` 未动；`test/helpers.js` 未动；改动/扩展 `cluster/localpg/dbapi/sqlite/corebench/
p3-backend/galhint/worker/gallery-race/mock-redis/redis/backup/og/server/static/sw/ui-app/
ogpool/pipeline` 十七个套件
