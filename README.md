# Beadify 拼豆图纸生成器

将任意图片转化为拼豆图纸：三种质量模式（完美复现 / 中等质量 / 基础呈现）、多品牌色卡（MARD / 黄豆豆 / 小舞 / 漫漫 / 优肯 / COCO）与**跨品牌混拼**（多品牌联合色板，还原度更高、按品牌分开采购）、**严格色号对照**（黄豆豆/小舞与 MARD 通用色号；优肯 M 系、漫漫按官方对应/同源色样严格对照，无对应色号时退为近似对照并标注 ΔE）、**线性光重采样**（物理正确的降采样，高对比细节不再发暗）、库存匹配（按实际持有量配色 + 限色名额只给有货的豆色）、采购清单、引导拼搭、云端保存与分享。内置**质量智能**：还原度评分（CIEDE2000 平均色差换算）与逐豆**偏差热力图**；**质量-成本顾问**自动扫描 29/48/64/96/128 列 × 三种质量模式，输出 Pareto 权衡曲线并推荐最优配置（跨配置评分在**参考尺度**进行——每个配置的豆格渲染回最细网格再与源比对，分辨率损失如实计入 ΔE；此前各配置只与「自己已被降采样抹平的源」比，29 列与 128 列同分、knee 落在糊配置上，实测修正后细部图 29/48/64/96/128 列的参考 ΔE 从 ~8.2 单调降到 2.7。推荐点是**边际收益拐点**——按列数最优链上的离散最大曲率（继续加豆、还原度增益由升转降处），替代旧的「最佳分 -3 内最便宜」规则：后者在参考尺度的分层下会退化成直接选最高分=最大尺寸）；**分板 PDF 导出**按 29×29 拼豆板分页输出矢量图纸与色号图例（零依赖 PDF writer）；**分享链接 OG 预览图**由服务端零依赖渲染 1200×630 社交卡片（`/?p=ID` 自动注入 og:image/og:title）；**本地图纸库**（IndexedDB 多记录存档：多张图纸 + 完整撤销历史离线可用，画廊内「云端/本地」双 Tab，旧版单存档自动迁移；无 IndexedDB 环境降级为 localStorage 小容量兜底）。

## 技术栈

- 前端：原生 **ES Modules** + Canvas（无框架、无构建）：index.html 只加载一个 `type="module"` 入口（`js/app.js`），算法库与六个功能 mixin 全部经静态 import 组织；Web Worker 为 module worker（`{type:'module'}`），Service Worker 离线缓存
- 后端：Node.js 原生 `http`（零框架），存储可选：Supabase（PostgREST）或本机/自建 PostgreSQL 直连（`DATABASE_URL`，`node-pg`），无凭据时自动降级为纯本地模式；可选多进程（`CLUSTER_WORKERS`，`node:cluster`）+ Redis 共享限流（零依赖 RESP2 客户端）
- 测试：`node:test` 风格轻量断言脚本，覆盖颜色数学、编码、管线、服务器；Node ≥ 22.13 直接 `require(esm)` 加载前端模块（含 UI 冒烟，因此 c8 覆盖率看得见 app*.js/renderer.js）。注意：本地 Windows 下 `child.kill()` 为硬终止，server.js 的覆盖率仅在 CI（Linux 信号→优雅退出）中计入

## 快速开始

```bash
npm install
npm start          # 生产服务器（默认 http://localhost:3000）
npm run dev        # 开发用无缓存静态服务器（改文件即时生效）
npm test           # 运行全部测试（需要 Node >= 22.13：测试直接 require 前端 ESM 模块）
npm run test:one -- test/server.test.js  # 单套件快跑（改哪个测哪个；等价 node test/run.js server.test.js）
npm run coverage   # c8 覆盖率（算法层 + UI 层；server.js 于 CI/Linux 下计入）
npm run lint       # ESLint 检查
npm run test:golden # 可选 golden-image 真浏览器比对（默认跳过；见下）
```

**golden-image 真浏览器门（可选，仓库零依赖不受影响）**：几何套件（legend / compare-image / shopping-image）用与断言共享的字体模型 mock 掉了 `measureText`，能证明「布局跟随测量」，但无法证明「测量符合真实字体」。`test/golden-image.test.js` 是其补充门：在真实 Chromium 里驱动同一批 painter（真实系统字体 + 真实 Skia 光栅），将画布像素与 `test/golden/` 下的基线 PNG 逐位比对（同机同浏览器重跑两次必须逐位一致，容忍度仅吸收 Skia/字体版本微漂移）。playwright **不进 package.json**——需要时自行安装：

```bash
npm i -D playwright && npx playwright install chromium   # 可选 opt-in，不影响默认 npm install
npm run test:golden                                      # GOLDEN_IMAGE=1 亦可直接门控
npm run test:golden -- --update                          # 画家有意改动后，人工复核 diff 再重写基线
```

### 环境变量（`npm start` 用）

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `PORT` | 否 | 端口，默认 `3000` |
| `HOST` | 否 | 监听地址，默认 `0.0.0.0`（`npm run dev` 默认 `127.0.0.1`） |
| `SUPABASE_URL` / `SUPABASE_ANON_KEY` / `SUPABASE_INSTANCE_ID` | 否 | 三者齐全才启用云端 API；缺失时 API 返回 503，前端纯本地可用 |
| `SUPABASE_SERVICE_KEY` | 删除功能必需 | service-role key（仅服务端持有，绕过 RLS）。schema.sql 已撤销 anon 的 DELETE 权限，未配置时 DELETE 返回 503 |
| `DATABASE_URL` | 否 | 本机/自建 PostgreSQL 直连（`postgresql://user:pass@host:5432/db`），与 `SUPABASE_*` 互斥——同时设置时 `SUPABASE_URL` 优先。首次查询自动应用 `schema.local.sql`（幂等，需 PostgreSQL ≥ 13）；此模式无 RLS/anon 拆分，删除保护即应用层 `del_token` 门控（数据库不应暴露给本机以外；连接串指向非本机地址时启动即打印醒目警告） |
| `SQLITE_PATH` | 否 | 内嵌 SQLite 数据库文件路径（如 `data/beadify.db`，父目录自动创建），需 Node ≥ 22.13（`node:sqlite`）。与 `SUPABASE_*`/`DATABASE_URL` 互斥（优先级最低）；首次查询自动应用 `schema.sqlite.sql`（幂等）。WAL 模式 + 进程内同步调用——读取未命中缓存也是 µs 级；删除保护同本机模式（应用层 `del_token` 门控）。**路径落在 `public/` 内直接拒绝启用**（库文件与 `-wal` 边车会被静态服务当普通文件吐出——`del_token` 落库已是 `sha256:` 哈希、泄露的不再是可用删除凭证，但全部图纸数据会变成公开下载，且存量行可能仍是明文） |
| `PUBLIC_ORIGIN` | 否 | 分享链接 og:image 的公开基址（如 `https://doutu.design`）。未设置时按 Host 头推导（严格格式校验，非法回退 localhost）；TLS 反代后建议显式设置 |
| `DB_TIMEOUT_MS` | 否 | 单次 DB 调用超时，默认 `15000`，超时归一化为 504 |
| `MAX_CONNECTIONS` / `REQUEST_TIMEOUT_MS` | 否 | 并发连接上限（默认 512）/ 请求完整到达超时（默认 120000） |
| `TRUST_PROXY` | 否 | 可信反代跳数 N：限流按 `X-Forwarded-For` 链**右数第 N 跳**（自家代理追加的窗口）取真实客户端 IP。`1` = 单层 nginx；`2` = ESA 边缘 + nginx 链式（deploy/ 形态，真实客户端固定在右数第 2 跳）。链首是客户端可伪造的，故不取链首。**不要**在直连公网时开启，否则限流可被伪造头绕过 |
| `DISABLE_HSTS` | 否 | 置 `1` 完全禁用 HSTS 头（默认仅在 TLS 直连或可信代理 https 时下发；`X-Forwarded-Proto` 同样按右数可信窗口取值） |
| `REDIS_URL` | 否 | Redis 共享限流（`redis://[:password@]host:port/db`，`rediss://` 走 TLS）。计数 + 窗口计时由单条 EVAL 脚本原子完成（不会因连接中断留下永不过期的计数）。多进程部署强烈建议：所有 worker 共用同一份 per-IP 配额。不可达时自动降级为进程内限流并每 5s 重试 |
| `CLUSTER_WORKERS` | 否 | worker 数，默认 `1`（单进程，与历史行为一致）。`>1` 时主进程只做守护（崩溃自动重启、SIGTERM 优雅排空），N 个 worker 共享端口；`max` / `auto` / `0` = CPU 核数。秒级夭折的 worker 视为 crash-loop，重启按指数退避（上限 15s），健康 worker 阵亡则立即补位 |

参考 `.env.example`。本仓库不读取 `.env` 文件，请用部署平台的环境变量注入。

### 多进程与 Redis 共享限流

单进程（默认）下所有限流计数都在进程内存里。`CLUSTER_WORKERS=N`（N > 1）切换到 `node:cluster` 多进程：主进程 fork N 个 `server.js` worker 共享同一端口，worker 崩溃自动重启；SIGTERM/SIGINT 时主进程把信号转发给每个 worker 走既有的优雅排空（停接新连接 → 排空在途请求 → 退出），10s 兜底强退。多进程有两个必须知道的语义：

- **限流配额会被放大 N 倍**：每个 worker 各自记账时，同一 IP 的有效配额 = 限额 × N。设 `REDIS_URL` 后计数（`INCR` + `EXPIRE NX` 一次管道往返，固定窗口从首次命中起算，与内存版语义一致）移入 Redis，全部 worker 共用一份配额——这是多进程部署的推荐形态。Redis 故障时降级为进程内记账（保护水平回到单进程）并每 5s 重试恢复；`/api/health` 的 `redis` 字段如实上报：`off`（未配置）/ `shared`（共享生效）/ `degraded`（已降级）
- **多进程只影响 API 限流层**：存储本来就在 Supabase（外部），OG 渲染缓存、图纸响应 L1 与 index.html 外壳缓存是每 worker 一份的只读缓存，不共享也不需要共享

实现为零新增 npm 依赖：`lib/redis.js` 是一个只够限流用的极简 RESP2 客户端（管道、AUTH/SELECT 握手、断线指数退避重连、离线请求有界等待），`test/mock-redis.js` 用真实线路协议的进程内 mock 验证协议正确性与多 worker 共享语义。注意 Windows 下 `process.kill()` 为硬终止，优雅排空路径在 POSIX 部署环境（CI/Linux）验证。

### 数据库初始化

三种存储后端，按环境变量择一启用（优先级 `SUPABASE_URL` > `DATABASE_URL` > `SQLITE_PATH`）：

- **Supabase**：在控制台的 SQL 面板执行 `schema.sql`（幂等，可重复执行）。执行即**自动启用行级安全**：文件内是幂等的 `ENABLE ROW LEVEL SECURITY` + 公开读/插入策略（插入侧带与 API 同一套形状校验），并回收 anon 的 DELETE 权限——删除只经服务端 service-role 客户端走应用层 `del_token` 门控，无需手动开关。
- **本机/自建 PostgreSQL**：设 `DATABASE_URL=postgresql://user:pass@127.0.0.1:5432/beadify` 后直接 `npm start`——首次查询会自动应用 `schema.local.sql`（幂等迁移；约束与 `schema.sql` 在各方言能力内对齐：grid/tier/mode/max_colors CHECK 相同，五类大小/形状上限齐备——name 80、thumb 100000、`data` 为与 `validPatternData()` 相同的精确编码律、palette 数组 1024 项/序列化 65536、brand 正则逐字相同；差异仅在于 Supabase 把这些放在 RLS 插入策略、本模式放在表级 CHECK，且无 RLS/anon 角色拆分；三份 schema 的等价性由 `test/schema-parity.test.js` 把关。需 PostgreSQL ≥ 13）。`lib/localpg.js` 用 `node-pg` 实现了与 supabase-js 相同的查询构建器表面（`from().select/insert/delete + eq/order/limit/or + single/maybeSingle`），`server.js` 零改动；`created_at` 统一归一化为 ISO 字符串，游标分页行为与 Supabase 路径逐位一致（`test/localpg.test.js` 两条路径共用同一套断言语义）。此模式没有 RLS/anon 角色拆分——删除保护即应用层 `del_token` 门控，数据库只应监听本机。超时契约一致：`DB_TIMEOUT_MS` 同时落到 JS 端竞速超时与服务端 `statement_timeout`（SQLSTATE 57014 归一化为 504）。
- **内嵌 SQLite**：设 `SQLITE_PATH=data/beadify.db` 后直接 `npm start`——零依赖、零网络。`lib/sqlite.js` 用 Node ≥ 22.13 内置的 `node:sqlite` 实现同一查询构建器表面（`server.js` 同样零改动），首次查询自动应用 `schema.sqlite.sql`（幂等）。行形状与 PostgREST 逐位一致：`palette`（JSON 文本）读回即对象/数组、`nospec` 0/1 ↔ true/false、`created_at` 为定宽 ISO 文本（字符串比较即时间序，游标分页语义不变）；id 由数据库生成小写 v4 UUID。旧运行时（Node < 22.13）该后端自动降级为 503，与缺失 SDK 的行为一致。

### 读取路径三层缓存（L0 / L1 / L2）

`GET /api/patterns/:id` 的内容入库后永不再变——这一不变性被三层缓存吃满：

- **L0 · 浏览器/CDN**：响应带 `Cache-Control: public, max-age=31536000, immutable`，二次访问零回源。代价如实说明：删除后浏览器/CDN 里的副本最长可再存活一年（`immutable` 的语义即如此，且删除凭证只发给创建者）——设计内的取舍；404 等负响应保持 `no-cache`，不会被错误地永久缓存
- **L1 · 进程内 LRU**：预序列化响应字节缓存（沿 OG 图 LRU 的先例，外加条数 256 / 字节 96MB 双预算，按 4G 内存机型预留；命中率经 `/api/health` 可观测，绑定瓶颈时按数据再调）。命中直接 `send(Buffer)`，跳过「查询 + parse + stringify」全程，也不需要数据库可用；DELETE 成功即驱逐本进程副本（多进程部署各 worker 一份，兄弟 worker 的副本随 LRU 淘汰——与 OG 缓存同一语义）
- **L2 · SQLite WAL**：未命中路径也只是进程内同步调用。读写调优均为实测挑选（2000 行/~100MB 库，scratch 基准）：`mmap_size=1G` 免掉每页 `read()` 系统调用（点查 p50 51→27µs，−47%），`cache_size=32M` 让索引内页与热行驻留（默认 2MB 会被 KB 级载荷行冲掉，列表查询叠到 ~70µs）；64MB 无更优、`wal_autocheckpoint` 读侧无感故保持默认——**只提交有数据背书的 pragma**。引擎层继续深挖的候选也全部以数据否决：`WITHOUT ROWID` 聚集主键让列表查询 44× 变慢（KB 级大行页碎片），`page_size` 8K/16K 与 `.get()/.all()` 均在噪声内；27µs 冷读的实测构成为 ~3µs B-tree 下探 + ~6µs 行物化 + ~18µs 行映射（`palette` JSON.parse 为主，只在每 pattern 每 worker 首次冷读发生，L1 随即接管）。Supabase/RDS 模式下此层即网络数据库本身，L0/L1 照常生效

缓存的三件配套，缺一不可：

- **无损压缩**：计算归零后瓶颈只剩线上传输。API JSON 按 `Accept-Encoding` 协商 zstd/br/gzip（≥1400B 才压，PNG 已是压缩流不重复压）；静态层 `lib/static.js` 同序协商（zstd 变体 level 13 一次性压入 ENC_CACHE——静态文件部署间不变，深度档只付一次成本）。HTML 壳的全部出口（入口 `/`、分享页 `/?p=`、SPA 回退）同序协商并带 stat 弱 ETag——壳 ~35KB 压到 br ~8KB，If-None-Match 命中回 304（此前分享/回退两条路径裸发 identity 且无验证器：边缘每 60s 的再验证是全量回源、浏览器复访全量重拉）；三条出口共用同一 stat 与 ENC_CACHE 条目（无 og meta 的体即壳文件本体），分享页把 og meta 哈希折进标签——图纸行不可变故存活图纸的标签稳定（持续 304），删除后 og:title 回落默认标题即换发新标签，60s 陈旧窗口收敛语义不变。L1 条目把压缩变体与冻结字节存在一起（首次需要时压一次、记忆化 Promise——静态服务 ENC_CACHE 的同一课），百 KB 级图纸体量实测省 **28%（随机字节最坏）~58%（真实图纸）** 线上字节；画廊列表（60 张 thumb data-URL）按请求即时快压。**解码逐位等于原字节**——图纸质量与响应语义零改动；所有变体（含 identity）都带 `Vary: Accept-Encoding`，CDN 按编码分键存储，与 immutable 头不冲突。协商优先级 **zstd > br > gzip**（特性检测，Node < 24 或旧客户端自动回落 br/gzip）：如实记录——zstd 的比率与 br-5 **完全一致**（base64 内容同熵底线），采纳它为的是压缩 CPU 的 3-6× 余量（唯一每请求都压缩的列表路径随 QPS 复合）与对齐最新标准化编码，且解码逐位一致的无损保证不变
- **可观测**：每个 `GET /:id` 带 `X-Cache: HIT|MISS` 响应头；`/api/health` 的 `cache` 字段上报本 worker 的 `{hits, misses, entries, bytes}`（多进程各报各的，与缓存同语义）——命中率从「测试里的带外验证」变成生产可查
- **安全闸**：`SQLITE_PATH` 路径解析落在 `public/` 内时该后端直接拒绝启用——静态服务会把库文件与 `-wal/-shm` 边车原样吐出，把全部图纸变成公开下载（`del_token` 落库为 `sha256:` 哈希后已不是可用凭证，但图纸数据本身公开仍不可接受，且存量行可能仍是明文）

层级关系：L0 命中连 HTTP 请求都不发；L1 命中不碰数据库；L2 是最后一跳。限流在 L1 查询之前照常生效（读桶 300/10min）——缓存不改变滥用防护。行为由 `test/sqlite.test.js` 端到端固化（immutable 头、字节级一致的 L1 命中、行被带外删除后仍由 L1 应答、DELETE 驱逐、gzip/brotli 变体解码逐位一致、计数器对全部请求的账面核销、public/ 拒绝）。

### 迁移到阿里云 RDS PostgreSQL（或其他托管/自建 PostgreSQL）

`DATABASE_URL` 后端就是云端自管 PostgreSQL 的接入点：阿里云 RDS / PolarDB for PostgreSQL（≥ 13）开箱即用，服务端零改动。完整切换流程：

1. **准备实例**：创建 PostgreSQL ≥ 13 实例与目标库；账号需有目标库 `CREATE` 权限（首次查询/迁移会自动应用 `schema.local.sql`，仅需核心函数 `gen_random_uuid()`，无需任何扩展）。把应用服务器出口 IP 加入实例白名单（公网），或与实例同 VPC 走内网地址。
2. **开启 SSL**：控制台开启 SSL 并下载 CA 证书，连接串带证书校验：
   `postgresql://user:pass@pgm-xxxx.pg.rds.aliyuncs.com:5432/beadify?sslmode=verify-full&sslrootcert=/app/aliyun-ca.pem`
   ⚠️ **pg 8.x 陷阱**：裸 `sslmode=require` 当前被驱动当作 `verify-full` 的别名——阿里云自建 CA 不在系统信任链上，未带 `sslrootcert` 会直接握手失败。要么按上例带证书校验（推荐），要么 `uselibpqcompat=true&sslmode=require` 显式声明"只加密不校验"。该行为已被 `test/localpg.test.js` 固化为断言，pg v9 语义翻转时测试会先红。
3. **迁移数据**（`tools/migrate-supabase.js`）：保留 `id`/`created_at`/`del_token`（落库值原样迁移——`sha256:` 哈希或存量明文，两种比对语义服务端都支持）——删除凭证从不经公开 API 暴露，所以工具直读 Supabase PostgREST 而不是 `/api/patterns`：
   ```bash
   SUPABASE_URL=... SUPABASE_ANON_KEY=... SUPABASE_INSTANCE_ID=... \
   DATABASE_URL='postgresql://...(同上)' \
   node tools/migrate-supabase.js --dry-run   # 只读预演，核对源数据形状
   node tools/migrate-supabase.js             # 实迁移：ON CONFLICT (id) DO NOTHING，可断点重跑
   ```
   `(created_at,id)` keyset 分页（中途新增行不漂移），结束自动比对目标行数（少于源行数退出码 2）；`--batch=N` 调整每页行数（默认 200）。
4. **切换与验证**：部署环境移除全部 `SUPABASE_*`（含 `SUPABASE_SERVICE_KEY`——`DATABASE_URL` 模式下 DELETE 走同一客户端，不再需要 service key），仅保留 `DATABASE_URL`，重启后 `GET /api/health` 应答 `db:true`、画廊与分享链接（`/?p=<uuid>`）数据完整。原 Supabase 项目可保留作回滚备份，确认稳定后再停用。
5. **预期告警**：启动日志会打印一条 `DATABASE_URL points at a non-local host`——设计行为（此模式无 RLS/角色拆分，删除保护是应用层 `del_token` 门控）。用白名单/内网 VPC + SSL 证书校验把暴露面收窄到应用服务器本身。

### 国内部署（阿里云轻量 + ESA 边缘安全加速）

单机直连的升级触发条件：**用户地域跨度大且在意异地延迟**——跨省用户冷连接要付 3-4×RTT（TCP+TLS+请求）≈ 100-200ms，外加公网骨干抖动。选 **阿里云 ESA（Edge Security Acceleration，Cloudflare 形态的边缘安全加速）**：3200+ 节点、规则引擎统一配置缓存/回源/压缩、Tbps 级 DDoS/WAF/Bot 防护、一键 HTTP/3。套餐分免费/基础/标准/高级/企业五档，**本站用标准版**——智能路由（全套餐能力）、缓存预热与定时预热（定时预热标准版起）、HTTP/3、WAF 托管规则、频次控制、实时/即时日志均在档内。静态与 immutable 内容边缘命中（同省 5-10ms；`GET /api/patterns/:id` 的一年 immutable 照单全收）；HTML 入口与分享页 `/?p=` 按 `s-maxage=60, stale-while-revalidate=300` 边缘缓存——首访 TTFB 压到边缘本地 5-10ms，代价是删除图纸后分享页最长 60s（+SWR 窗口）仍返回旧壳（og:title 回落默认标题，非错误内容）；画廊列表 API 维持 `no-cache`（首帧后异步加载，30-60ms 用户无感，不值得换正确性），就近接入边缘，回源命中源站的 µs 级响应——诚实说明：ESA 形态下动态路径的收益主要是边缘就近 + TLS/握手省 RTT + 智能路由实时探测择路，但不像（已不可购的）DCDN 那样有内网骨干动态加速。

源站档案（2026-11 已定）：`47.97.201.92` · 华东1（杭州）轻量实例 `818ae558e2d04c049c398a0381579012`（Ubuntu 24.04，4C8G）· SSH 密钥对 `beadify-hangzhou`（本地私钥 `~/.ssh/beadify_hangzhou_ed25519`，已绑定实例；`~/.ssh/config` 已配 `Host beadify`，`ssh beadify` 直达）。

链路与要点（用户 → ESA 边缘 HTTPS/HTTP3 --HTTPS 回源--> nginx TLS 终止 → `127.0.0.1:3000` node，三段链路全部长连接复用——动态请求不重付握手）：

1. **备案**：大陆加速区域硬性要求（未备案只能选非大陆区域）；轻量控制台可申请备案服务码（免费，约 1-2 周——整条路径里最长的杆，建议先启动）
2. **接入**：**NS 接入整站**——裸域是 canonical（nginx 的 www→裸域 301、`PUBLIC_ORIGIN` 均以 `doutu.design` 为准），而根域 `@` 不能配 CNAME（RFC 限制，云解析亦无 ALIAS/flatten），CNAME 接入只能加速子域名、会把主域留在源站直连绕过全部边缘能力；回源协议 HTTPS、回源 Host 设为域名、源站填轻量公网 IP。解析记录表/切换 checklist/云解析企业旗舰版取舍见 `deploy/dns.md`
3. **缓存策略**：规则引擎里配「遵循源站 Cache-Control」一条即可——响应头已按缓存语义精确分层（immutable 一年 / HTML 含分享页 60s+SWR / no-cache 再验证 / OG 7 天）；POST/DELETE 非幂等天然只穿不存。标准版含缓存预热（5 万条额度）与定时预热，发版后应主动点火让首访也边缘命中——发版后 `?v=` 全变、各省边缘全冷。`npm run preheat`（`tools/preheat-urls.js`）生成全量清单：HTML 入口 `/` + 三处版本化引用（`index.html` 的 `app.js`/`style.css` 与 `app.js` 里的 `worker.js`，`?v=` 内容寻址进边缘一年 immutable 存储，是预热主目标）+ `bump-version.js` 从入口静态 import 图生成的 modulepreload 块的全部目标（裸 URL 源站 `no-cache` 防部署窗口混版，但边缘「存了每请求再验证」且按 `Vary: Accept-Encoding` 分编码存变体——预热双编码变体让再验证命中直接应答同编码表示，不多拉一份别的表示），stdout 纯清单贴 ESA 控制台「缓存预热」（URL 方式）；`npm run preheat:warm`（`--warm`）由工具自己逐 URL 按 `Accept-Encoding: br`/`zstd` 各拉一次变体并校验（200 + 编码头 + 解码后逐字节等于磁盘，硬失败退出 1——把「?v= 与磁盘一致」的不变式经线上延伸到全模块），控制台贴清单无法指定请求头、变体只有自己拉才点得着火；ci.yml 的 `preheat` job（workflow_dispatch 手动触发，读 secret `PUBLIC_ORIGIN`，Node 24 以便校验 zstd 字节）是流水线化的发版收尾步。版本过期拒绝生成、绝不点错火；全量 25 URL × 双变体 = 50 次拉取，5 万条额度九牛一毛
4. **压缩**：规则引擎里不启用边缘压缩——源站已按 `Accept-Encoding` 协商 zstd/br/gzip 且带 `Vary`，边缘再压一层会破坏多变体语义；上线后用 `curl --compressed` 分别带 zstd/br/gzip/identity 验同一 URL 四种变体
5. **真实 IP 限流**：ESA 回源携带真实客户端 IP 的 `X-Forwarded-For`（以控制台回源配置为准），nginx 续链追加 ESA 回源 IP——到达 node 的链形如 `[<客户端伪造前缀>…, 真实客户端, ESA 回源 IP]`。`TRUST_PROXY=2` 取**右数第 2 跳**（= 真实客户端）按真实用户限流：链首的伪造值落在可信窗口之外，无论边缘是覆盖还是续链都不可绕过；`X-Forwarded-Proto: https` 同按右数窗口取值，让 HSTS 与 og 源正确走 https
6. **证书**：ESA 边缘证书（免费 DV）+ nginx 端证书（首张可从阿里云免费 DV 下载；现为 3 个月有效期，不靠人工到期提醒——`deploy/acme-renew.service` + `acme-renew.timer` 用 acme.sh 每日检查、到期窗口内自动续期并 `nginx -s reload`，HTTP-01 校验路径 `nginx.conf` 已就绪）
7. **HTTP/3 + Early Hints**：配好 SSL/TLS 证书后 ESA 默认开启 HTTP/2 与 HTTP/3（QUIC）——到「站点管理 → 速度和网络 → 优化 → 协议优化」确认两个开关在位即可（移动弱网省握手 RTT）；验证：`curl -sI https://doutu.design/ | grep -i alt-svc` 应见 `h3`。TLS 1.3 会话复用/0-RTT 无独立开关，档位随「站点管理 → 规则 → HTTPS 规则」的 TLS 版本设置生效（以控制台实际档位为准）；Early Hints（103）在 ESA 套餐对比表未单列、文档暂无专项开关（以控制台实际为准）——**源站 103/Link 能力与之双向兼容**：每个 HTML 响应带 `Link` 头，分享页 `/?p=` 在 og:title 查询前主动发 103；ESA 若支持 103 会 replay 缓存的 Link 头，不支持也不损失（浏览器从最终响应的 Link 头预载）
8. **源站锁定（加分项）**：ESA 提供回源 IP 列表——轻量防火墙可只放行 ESA 回源段（80/443），源站 IP 从公网隐身、无法被绕过直连；配合标准版自带的 DDoS/CC 防护、WAF 托管规则与频次控制（3 条；边缘先拦一道，按真实 IP 的权威限流始终在源站），单机的暴露面收到最小
9. **回源链路连接复用（动态路径兜底，P1）**：边缘未命中的动态请求要付「边缘→源站」的 TCP+TLS，靠长连接复用摊薄到近 0。ESA 侧**没有独立的「回源连接复用」开关**，由三处共同决定：回源协议（HTTP/1.1 及以上默认 keep-alive）、HTTP/2 回源开关（多路复用，等效更强的连接复用；官方文档提示个别源站会回源变慢，观测到再关）、回源 HTTP 请求超时（默认 30s，勿超 60s——超时到点即拆连接，复用窗口随之消失）。回源协议**保持 HTTPS（已拍板）**：HTTP 回源省的 1 RTT 在连接复用摊薄后趋近 0，且 nginx 80 vhost 全量 301 到 https，HTTP 回源会先吃重定向、Location 又指回 https（整站重定向环），要走通须重做 80 vhost 并放弃传输加密、单押 IP 白名单——否决。源站侧配对落盘：`deploy/nginx.conf` 的 upstream keepalive 连接池（`keepalive 64`、`keepalive_timeout 30s`、`proxy_set_header Connection ""`）+ node `keepAliveTimeout` 35s（必须大于 nginx 侧 30s，`KEEPALIVE_TIMEOUT_MS` 可调，`headersTimeout` 同步抬高）

Web 字体已**自托管**（`css/fonts.css` + `fonts/*.woff2`，`tools/fetch-fonts.js` 可再生成）：不再依赖国内不可达的 `fonts.googleapis.com`/`gstatic`，首屏延迟注入策略不变（系统字体先渲染、字体表 app 启动后注入），CSP 相应收紧为 `'self'`。

`deploy/` 基础四件套：`nginx.conf`（TLS 反代 + 到 node 的 upstream keepalive 连接池；明确**不在** nginx 层压缩；default_server 兜底拒绝未知 Host/IP 扫描）、`beadify.service`（systemd 单元，SIGTERM 优雅排空 + `ProtectSystem=strict` 仅库目录可写 + 系统调用/能力级沙箱）、`env.example`（ESA 形态的推荐环境变量）、`dns.md`（公网解析决策树——云解析企业旗舰版与 ESA NS/CNAME 接入互斥关系、裸域 CNAME 限制、切换顺序与验证命令）；另附证书自动续期单元 `acme-renew.service` + `acme-renew.timer`（acme.sh 每日检查 + 到期自动续并平滑重载 nginx，不再依赖人工到期提醒）、站点自检单元 `beadify-healthcheck.service` + `.timer` + `beadify-healthcheck.sh`（每 5 分钟查本机服务+DB、公网边缘链路、源站证书余量、备份新鲜度、磁盘水位，任一项失败即 unit 进 failed）、Node 巡检单元 `node-update-check.service` + `.timer` + `node-update-check.sh`（每周比对 npmmirror 最新 24.x 与 npm audit 生产树，只告警不自动升级）、ESA 回源 IP 段官方清单 `esa-origin-pull-ips.txt`（源站 ufw 白名单数据源，ESA 换段通知后替换并重跑）、部署实录 `DEPLOY-2026-11-06.md`（源站从零到生产的权威状态档案，日常发版按其流程走）与性能基线 `PERF-BASELINE.md`（TTFB 对照档案，改版后重跑同脚本比较）。`EnvironmentFile=/etc/beadify.env` 建议 `chmod 640 root:www-data`——默认 644 会让未来若写入的任何密钥对本机所有用户可读。

单机形态的持久性由备份补齐（替代「买托管数据库」买到的那部分）：`tools/backup-sqlite.js` 用 `VACUUM INTO` 出一致性快照（WAL 并发安全、文件名参数绑定、`quick_check` 自证完整性、按 `--keep` 滚动清理），cron 两行——本盘滚动保留 + 增量传 OSS（异地容灾，`--update` 只传新快照）：

```bash
30 4 * * * node /opt/beadify/tools/backup-sqlite.js --db /data/beadify/beadify.db --keep 14
35 4 * * * ossutil cp -rf /data/beadify/backups/ oss://<你的bucket>/beadify-backups/ --update
```

## 云端 API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查，含 `db` 就绪状态与 `redis` 限流后端（`off` / `shared` / `degraded`） |
| POST | `/api/patterns` | 保存图纸，返回 `201 { id, createdAt, delToken }`（delToken 为删除凭证，仅此一次返回） |
| GET | `/api/patterns` | 画廊列表，游标分页：`?cursor=<id>@<created_at>`（即上一页响应的 `next` 原样回传），返回 `{ patterns, next }` |
| GET | `/api/patterns/:id` | 加载单张图纸（内容不可变：L0 `Cache-Control: immutable` 一年长缓存 + L1 进程内预序列化 LRU，见「读取路径三层缓存」） |
| GET | `/api/og/:id.png` | 分享卡片预览图（1200×630 PNG，服务端零依赖渲染，长缓存） |
| DELETE | `/api/patterns/:id` | 需请求头 `x-delete-token`（保存时返回的删除凭证），否则 401/403；Supabase 模式行删除经 service-role 客户端执行（需 `SUPABASE_SERVICE_KEY`），本机模式经同一 `DATABASE_URL` 客户端 |

## 目录结构

```
server.js           生产服务器（静态 + 云端 API + OG 预览 + 图纸响应 L0/L1 缓存；CLUSTER_WORKERS>1 时兼作 cluster worker）
db.js               数据库客户端路由（Supabase PostgREST / 本机 PostgreSQL / 内嵌 SQLite，懒加载，失败降级）
dev-server.js       开发用无缓存静态服务器
lib/static.js       静态服务共享实现（ETag/压缩/SPA 回退；未带 ?v= 的 js/css 一律 no-cache）
lib/cluster.js      多进程守护（fork/崩溃重启/SIGTERM 优雅排空转发）
lib/redis.js        极简 RESP2 客户端（管道/握手/重连；仅限流所需子集，零依赖）
lib/ratelimit.js    固定窗口限流器（内存 + Redis 双后端，故障降级 + 周期重试）
lib/png.js          零依赖 PNG 编码器（图标与 OG 共用）
lib/ogimage.js      OG 预览渲染（图纸 → 1200×630 PNG；require(esm) 复用真实色卡）
lib/localpg.js      本机 PostgreSQL 客户端（node-pg 直连 + supabase-js 兼容查询构建器）
lib/sqlite.js       内嵌 SQLite 客户端（node:sqlite WAL + 同一查询构建器表面；SQLITE_PATH 模式）
lib/pgrest.js       查询构建器共享件（标识符门控 + PostgREST or() 子集解析，localpg/sqlite 共用）
schema.sql          Supabase 表结构（幂等迁移）
schema.local.sql    本机 PostgreSQL 表结构（DATABASE_URL 模式，首次查询自动应用）
schema.sqlite.sql   内嵌 SQLite 表结构（SQLITE_PATH 模式，首次查询自动应用）
public/
  index.html        应用外壳（唯一 <script type="module"> 入口）
  sw.js             Service Worker（并行预缓存整个模块图 + 从 app.js 解析带版本的 worker URL）
  fonts/            自托管 Web 字体（woff2；css/fonts.css 按 unicode-range 懒加载实际用到的子集）
  js/
    app.js          应用核心 · 唯一 ESM 入口（静态 import 一切，合并六个 mixin）
    colormath.js    颜色数学（sRGB/CIELAB/CIEDE2000/两阶段匹配器/buildPaletteCtx/色域包络）
    appearance.js   研究级色彩科学（OKLab/ICtCp ΔE_ITP/Hellwig 2022 CAM + Euclid 匹配器）
    resample.js     线性光面积重采样（伽马正确降采样，alpha 预乘）
    pipeline.js     图片转豆管线（worker 与主线程共用）
    advisor.js      质量智能（ΔE 保真度度量 + 质量-成本 Pareto 顾问）
    pdfwriter.js    零依赖 PDF writer（分板图纸导出）
    shoppingimage.js 采购清单图片导出画板（多栏深色分享卡片）
    compareimage.js 品牌色号对照表图片导出画板（多栏深色分享卡片）
    brands.js       多品牌色卡数据 + 严格/近似跨品牌色号对照（XREF）
    colorscience.js 调色板运行时（活跃调色板状态 + 匹配上下文，取代旧的 window.BEAD_PALETTE 全局）
    renderer.js     Canvas 渲染器（backing + 视口 blit + 偏差热力图）
    cloud.js        云端 API 客户端 + 图纸编解码
    localdb.js      IndexedDB 本地图纸库（多记录 + 旧单存档自动迁移 + 删除令牌金库 + 无 IDB 时 localStorage 兜底）
    shared.js       跨模块工具（安全存储/CSV 下载）
    worker.js       图片转豆 module worker（静态 import 算法库）
    app-cloud.js    云端保存/画廊/分享 mixin
    app-stock.js    库存录入/导入导出/档案 mixin
    app-shopping.js 采购清单 mixin
    app-assembly.js 引导拼搭 mixin
    app-editor.js   裁剪旋转 mixin
    app-export.js   导出/打印/对照表 mixin
    sw-register.js  启动附加项：SW 注册 + 升级接管刷新 + 延迟 Web 字体（兼容严格 CSP）
    package.json    仅一条 {"type":"module"}：告诉 Node 按模块解析这些 .js（浏览器不受影响）
test/               断言测试（npm test；含色彩科学 oracle 基准 appearance.test.js（OKLab/ICtCp/ΔE_ITP/Hellwig 对照 colour-science 固化值）、DB 集成 dbapi.test.js（PostgREST mock）与本机 PG 集成 localpg.test.js（需 `DATABASE_URL` 指向 *test* 库，CI 由 postgres service 提供）、内嵌 SQLite sqlite.test.js（Builder 表面 + L0/L1/L2 服务端全流程；Node < 22.13 自动跳过）与备份 backup.test.js（VACUUM INTO 快照/并发写一致性/滚动清理）、本地图纸库 localdb.test.js（内置确定性 IndexedDB mock：库往返/旧档迁移/令牌金库/配额兜底）、worker 协议 worker.test.js、import 图完整性 assets.test.js、RESP2 客户端与多进程共享限流 redis/cluster.test.js + mock-redis.js、可选真浏览器 golden-image.test.js（`test/golden/` 基线；未设 GOLDEN_IMAGE 时自动跳过，playwright 不进依赖））
tools/gen-icons.js  PWA 图标生成（npm run icons）
tools/migrate-supabase.js  Supabase → PostgreSQL 数据迁移（keyset 分页、保留 del_token、幂等可重跑、行数校验）
tools/bump-version.js   按内容 hash 注入版本号 + 生成 modulepreload 块（npm run version:bump）
tools/preheat-urls.js   ESA 缓存预热：全量清单（HTML + 3 版本化入口 + 全部 modulepreload 目标）贴控制台 / `--warm` 按 br/zstd 双变体自行点火并逐字节校验（npm run preheat[:warm]；版本过期拒生成）
tools/gen-xref.js   严格色号对照表派生/校验（get-colors.json 数据链 → brands.js 内嵌表，--check 复算）
tools/oracle/       colour-science oracle 脚本与参考数据（gen_reference.py 复算 appearance_reference.json——test/appearance.test.js 的固化基准）
tools/backup-sqlite.js  SQLite 在线备份（VACUUM INTO 一致性快照 + quick_check 自证 + --keep 滚动清理；cron 友善）
tools/fetch-fonts.js  自托管 Web 字体抓取（Google Fonts CSS2 → public/fonts 的 woff2 unicode-range 子集 + 本地 css/fonts.css；需外网，偶发更新用）
tools/smoke.js      ESM 冒烟：真实 require(app.js) + DOM shim，App 方法齐全（并入 npm test，进 c8 覆盖）
deploy/             生产部署套件（拷贝即用，见「国内部署」小节）——基础四件套 + 定时巡检单元与运维档案
  nginx.conf        TLS 终止 + 反代 127.0.0.1:3000（不在代理层压缩——保护源站的内容协商与 Vary；default_server 兜底 444）
  beadify.service   systemd 单元（SIGTERM 优雅排空、ProtectSystem=strict、系统调用/能力沙箱）
  env.example       ESA/边缘加速 + 轻量单机形态的环境变量模板（TRUST_PROXY/PUBLIC_ORIGIN/SQLITE_PATH 等）
  dns.md            公网解析决策树（云解析 vs ESA NS/CNAME 接入互斥、裸域 CNAME 限制、切换 checklist 与验证命令）
  acme-renew.service/.timer  acme.sh 证书每日自动续期检查 + nginx 平滑重载（systemd timer，Persistent）
  beadify-healthcheck.service/.sh/.timer  站点自检（每 5 分钟：本机服务+DB / 公网链路 / 证书余量 / 备份新鲜度 / 磁盘水位；失败进 failed）
  node-update-check.service/.sh/.timer    Node 安全更新巡检（每周：npmmirror 最新 24.x + npm audit 生产树；只告警不自动升级）
  esa-origin-pull-ips.txt  ESA 回源 IP 段官方清单（源站 ufw 白名单数据源，ESA 换段通知后替换重跑）
  DEPLOY-2026-11-06.md     部署实录（源站从零到生产的权威状态档案；日常发版流程在此）
  PERF-BASELINE.md         性能基线档案（TTFB 对照，改版后重跑同脚本比较）
```

## 核心算法

- **线性光面积重采样（resample.js）**：浏览器 canvas 在**伽马编码空间**做面积平均，高对比内容系统性偏暗——50/50 黑白棋盘格降采样得到 128 而非正确的 188（ΔE **18.8**），星点场 ΔE **22.9**，饱和红边 ΔE **12.1**。Beadify 用显式线性光面积积分替代 canvas 缩放：分数边缘权重精确覆盖、alpha 预乘（透明边缘不再被拉暗：半覆盖白格保持纯白、alpha 128）、1:1 逐位直通。已知值测试固化（`test/resample.test.js`）
- **限色选豆（maxColors）**：k-means++ 种子 + Lloyd 迭代（默认在 **OKLab** 聚类——其欧氏几何对 ΔE2000 的贴合远好于 CIELAB 的 ΔE76 几何）→ 中心吸附最近豆色 → 残差收益贪心回填 → **Teitz-Bart 互换局部搜索**逃逸局部最优。k-means 是局部启发式，单一（种子×空间）组合可能留下数个 ΔE 的优化空间（实测色相簇图 K=4 达 7%）——**多起点**：4 组确定性（种子 × 聚类空间）重启，以真正的 ΔE2000 集合误差取最优，因此按构造**永不劣于**单起点（含旧 Lab 单跑为其一员，断言固化）；ΔE 列缓存跨重启共享。开启库存时三处全部经 allow 谓词门控——**限色名额只给有货的豆色**（基准：售罄恰好是想要的颜色时，门控选豆误差 ≤ 替代流程的 95%）。基准（`test/corebench.test.js`）：较中位切分平均最近色差 K=4 **-42%**、K=6 **-68%**；MARD-96 密集色板上重启较单起点再降最高 **6%**
- **研究级色彩科学（appearance.js）**：四个感知色差度量接入中等/完美档匹配，**默认 Hellwig CAM**（2026-11 起；老用户 localStorage 里已保存的选择照旧生效），另有 CIEDE2000/OKLab/ICtCp 可选（欧氏最近，色卡坐标一次性预计算，实测比 ΔE2000 两阶段快 3-6×；基础档保持最快 RGB 匹配，限色选豆始终以 ΔE2000 为目标）——**OKLab**（Ottosson 2020，闭式、色相线性）、**ICtCp ΔE ITP**（BT.2100-2 PQ 编码 + BT.2124 度量：T 通道 0.5 缩放后 720·√(ΔI²+ΔT²+ΔP²)，1 单位 ≈ 1 JND——曾按流传的「T/P 同缩」实现，对照标准原文修正为**仅缩 T**）、**Hellwig & Fairchild (2022)** CAM（CAM16 后继：新无彩色响应 2R+G+0.05B−0.305、傅里叶偏心因子、M=43·Nc·et·‖ab‖；ΔE 取 (J, M·cos h, M·sin h) 欧氏——尚无官方 UCS；含 Helmholtz-Kohlrausch 亮度扩展 J_HK/Q_HK，屏幕默认观看条件 L_A=64/Y_b=20/平均环境）。全部实现对照 **colour-science 0.4.7 oracle** 固化（64 色 × 四空间 + 40 对 × 四度量，`tools/oracle/gen_reference.py` 可复算，`test/appearance.test.js`）；顺带修复 colormath sRGB→XYZ 矩阵 Y 行第 7 位笔误（0.2126721→0.2126729）
- **严格色号对照（brands.js · XREF）**：跨品牌对照分级——**通用色号**（黄豆豆/小舞与 MARD 同号互认）；**严格对照**（优肯 M 系按官方合并色卡前缀规则 MA1↔A1…MM15↔M15 共 220 色；漫漫 267 色经 abearxiong/get-colors-from-beans 单源数据集「同 hex 即同源色样」桥接 MARD-291，其中 212 色落 MARD-221 核心；漫漫↔COCO 特色色 54 对互认）；**近似对照**（无对应色号时 CIELAB 最近色 + ΔE，界面/CSV 处处明确标注）。以 MARD-291 色号为规范 uid，歧义 hex（漫漫 S8/S9 等）与无对应色宁缺毋滥不入表；内嵌表由 `tools/gen-xref.js` 离线派生、`--check` 可复算校验；`convert()` 严格优先、近似兜底，混拼色板自动传播（`test/xref.test.js`）
- **跨品牌混拼（brands.js）**：`mix:mard+manman+youken+coco` 等联合色板——四品牌 1167 色时全色板最近色误差为最佳单品牌的 **0.74×**（限色 K=12 也有 **0.81×**），档位切片跨品牌轮转保持均衡。每颗豆带 `{brand, brandName}` 标签：库存/采购/对照/图例按真实归属品牌路由；`mix:` 形式确定性重建（客户端、本地存档、服务端 OG 三处一致）。通用色号品牌（黄豆豆/小舞）自动去重
- **感知匹配器（sorted-L 双窗口）**：条目按 L* 预排序，查询走单调双指针种子通道（近侧超过当前最优即证终止）+ 候选通道 |dL| ≤ 4·d*（窗口界基于 ΔE2000 ≥ 0.25·ΔE94 的**经验校准**——816k 组豆色域采样对验证）+ 精确命中早退。408 色卡实测：**近调色板查询（真实图像负载）加速 ~87×**，远查询 ≥1×，与全扫描版结果逐位一致（800 次模糊 + 6000 查询校验）。原扫描实现保留为 `createScanMatcher` 供基准对照
- **诚实负结果**：Whitaker「最差服务点吸引」互换候选 vs 随机候选差异 ≤1.7%（≈0）——不采用；早期脚本测得「混拼 K=12 反而 +21%」是测量夹具缺陷（未填充像素 alpha=0 混入误差统计），修正后混拼全面占优
- **色域自适应映射**：当采样发现 >20% 像素明显超出当前色卡的彩度包络（C > 1.3×扇区上限）时，自动启用「色相保持压缩」（HPMINDE 流派，软膝保留 25% 超出彩度）——饱和动漫图色相误差约 -18%；**普通照片逐像素零扰动**（与显式关闭逐位一致，测试固化）。可用 `gamutMap: true/false` 强制开关
- **感知匹配管线**：ΔE94 粗筛 + CIEDE2000 精算两阶段（候选集下界经大样本校准验证），64³ 惰性 LUT 实测与精确匹配平均误差 <0.3%
- **抖动**：蛇形 Floyd-Steinberg 于线性光空间 + 平坦区活动门控 + 自动抖动强度；实测残差场各向异性 ≈0.001（无方向性虫纹）

## 版本与缓存（ESM 时代）

前端已迁移到真正的 ES Modules：`index.html` 只引用一个带版本的模块入口（`js/app.js?v=<sha256-8>`），其余模块经静态 import 解析。模块图的一致性由三层机制共同保证：

- **版本注入**：`npm run version:bump`（`tools/bump-version.js`）按文件内容 hash 重写入口/worker URL 的 `?v=`。改完 js/css 跑一次即可；忘记运行会被 `npm test`（`test/version.test.js`）拦截，CI 直接红
- **HTTP 层**：带 `?v=` 的 js/css 是内容寻址的（`immutable` 长缓存）；**未带版本的 js/css 一律 `no-cache`**（ETag 304 再验证）——静态 import 是裸相对 URL，若允许 max-age，部署窗口期可能出现「新入口 + 旧算法库」的混载；HTML（含分享页 `/?p=`，SPA 回退同策略）为 `public, s-maxage=60, stale-while-revalidate=300`——**版本单源不变式**保证陈旧窗口安全：壳内所有 js/css 引用均带 `?v=` 且边缘按 immutable 存一年，60s 陈旧窗口里的旧壳引用的是边缘仍持有的完整旧版资产，用户拿到的是整版一致的新版或旧版，永不混版；浏览器侧无 `max-age` 照常逐请求再验证——三条壳出口（`/`、`/?p=`、SPA 回退）统一携带 stat 弱 ETag + `Vary: Accept-Encoding` + zstd/br/gzip 协商（复验命中即 304 无 body；分享页 ETag 折入 og meta 哈希，删除图纸换发新标签，陈旧窗口收敛语义不变）
- **SW 层**：`sw.js` 预缓存**整个模块图**（按未版本化 URL，安装时经 no-cache 拿到新鲜字节），CACHE 名按**全部 js/css 文件内容**取 hash——任何一个模块的改动都会整体滚动缓存，新页面要么拿到整张新图、要么整张旧图，不存在混版本
- Worker 是 **module worker**（`new Worker(url,{type:'module'})`），算法库经静态 import 到达，不再需要旧的 `importScripts('?v=')` 版本传播补丁

完整性由 `test/assets.test.js` 把守：从入口出发递归解析静态 import 图，**任何落盘却不可达的 js 模块都会让测试红**（shared.js 曾因漏加载在 npm test 全绿的情况下让应用崩溃——这类 bug 从此在门禁就被拦下）。

## 冷启动 · 首访 · 升级

首访（无 HTTP/SW 缓存）与部署升级的关键路径由四层机制保护：

- **modulepreload 全图预热**：裸 import 的模块图浏览器只能「下载→解析→发现下一层」逐层串行获取（3+ 层 RTT 瀑布）。`tools/bump-version.js` 从入口的静态 import 图自动生成 `index.html` 的 `<link rel="modulepreload">` 块，首访时全图**并行**下载+编译；入口 `<script type="module">` 本身放在 `<head>`（module 天生 defer，执行时机不变，但抓取在 head 解析期即被发现，无需带版本的提示行）。提示必须**保持裸 URL**（不带 `?v=`）：要命中 import 解析出的确切 URL，否则每个模块会被下载两次——该不变式由 `test/version.test.js` 断言、`bump-version --check` 保持块与图同步
- **Web 字体非阻塞**：字体是装饰性的（系统回退字体先渲染），Google Fonts 样式表**不在 `<head>` 阻塞渲染**——由 `loadWebFonts()` 在应用启动（首屏已画出）后注入；`<noscript>` 为无 JS 访客保留。fonts.googleapis.com 慢/不可达时不再拖住首屏
- **SW 安装并行化**：预缓存 ~26 个资源由串行 `await` 改为 `Promise.all` 并行（单资源失败仍跳过、安装永不硬失败），安装耗时从 N×RTT 收敛到 ~1×RTT；外壳引用发现（index.html → 带版本入口 → worker URL）与基础预缓存并发执行
- **升级即时生效**：新版本 SW `skipWaiting + claim` 接管页面时，`sw-register.js` 检测 `controllerchange` 并**恰好刷新一次**——仅在页面加载时已被旧 SW 控制（即这是升级接管而非首次安装的 claim）才武装，首访不会被误刷；刷新若撞上未保存图纸会被 `beforeunload` 守卫拦下确认

## 无障碍

- 十个模态弹窗均带 `role="dialog" aria-modal="true"`；app.js 内置**焦点管理器**：一个 MutationObserver 监视弹窗开关——打开时焦点自动移入弹窗（不与显式聚焦打架），Tab/Shift+Tab 被**困在弹窗内循环**（即使焦点在弹窗自己的输入框里），Escape 关闭（优先级高于输入法守卫），全部关闭后焦点**回到打开者**。约 30 处 `overlay.hidden=…` 调用点零改动
- 色板条目、库存格均为可聚焦控件（`tabIndex`/`role="button"`/`aria-label`），键盘可完成替换、置顶等操作

## 安全模型

- 保存时生成删除凭证（`del_token`，随机 UUID），仅通过 POST 响应返回一次，DELETE 必须携带；库内只存 `sha256:<token>`（服务端插入时哈希、DELETE 时对携带值哈希后常量时间比对）——公开读策略即使把 `del_token` 列暴露给 anon key 持有者，读到的也只是不可逆哈希，构造不出可用的删除凭证（存量明文行仍按明文比对，删除成功即随行消亡，无需重写）；行删除经 service-role 客户端执行，**anon key 无 DELETE 权限**（schema.sql 显式 revoke）——泄露 anon key 也无法删库
- 删除令牌双写 localStorage 与 IndexedDB 金库（`localdb.js`）：清掉 localStorage 站点数据后仍可从金库恢复删除权；删除时 localStorage 优先、金库兜底（`cloud.getToken` + `Cloud.remove(id, token)` 覆盖参数）
- 分享页 `/?p=ID` 的 og:image 基址对 Host 头做严格格式校验并 HTML 转义（防 meta 注入）；`$` 序列经函数替换注入（防 String.replace 展开漏洞）
- 限流默认按 socket 地址计（不信任 `X-Forwarded-For`），仅在 `TRUST_PROXY=N`（可信反代跳数）时按链**右数第 N 跳**取客户端——链首可被客户端伪造，右数窗口内才是自家代理追加的值；分享页/OG/静态 SPA 回退同样计入读限流桶。Redis 后端由单条 EVAL 脚本原子完成计数 + 窗口计时（连接中断不会留下永不过期的计数桶），进程内兜底表有硬性键数上限
- 所有响应带 CSP / nosniff / X-Frame-Options 等安全头；HSTS 仅在 TLS 直连或 `TRUST_PROXY=N` 且 `X-Forwarded-Proto`（右数窗口）为 https 时下发（明文 HTTP 不发）
- 静态服务严格限制在 `public/` 目录内，路径穿越与畸形编码已被测试覆盖
