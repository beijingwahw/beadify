# Beadify 拼豆图纸

把照片变成能照着拼的图纸。先按手里的拼板数量定尺寸，再把原图与豆格并排比较，最后在屏幕上跟拼，或打印带品牌色号的 PDF。照片在浏览器里转换，不用先上传到云端。

| 示例照片 | 同一张照片的拼豆预览 |
| --- | --- |
| ![NASA 阿波罗 17 号拍摄的地球](public/assets/sample-earth.jpg) | ![由 Beadify 生成的地球拼豆图纸预览](public/assets/sample-earth-pattern.webp) |

示例来自 [NASA Johnson Space Center / Apollo 17，AS17-148-22727](https://science.nasa.gov/resource/the-blue-marble/)；左图已缩小，右图由 Beadify 生成。[随包媒体、字体许可及署名](docs/bundled-media.md)独立列出，不表示 NASA 为本项目背书。

## 从照片到拼搭

1. **选照片。** 可选择、拖入或粘贴照片，也可以点「试试示例」。默认保留整张照片：裁剪、旋转和「背景留空」都是可选操作。
2. **选尺寸，再看对照。** 「最多 1／4／9 板」按 29 × 29 格/板计算，在保持照片比例时给出可用尺寸与用量估计；并不代表所有实物拼板都可拼接。品牌、色数和库存选项按需展开。生成后打开「对照原图」；照片和图纸使用相同的画面位置和尺度，宽图在窄屏上还能分别放大。[真实照片对照与验证](docs/full-width-comparison.md)。
3. **跟拼或打印。** 编号、拼板位置和用量在图纸及图例里彼此对应。按行确认也可先查本板备料。可一键下载 PNG 或原版分板 PDF；「纸本选项」另有黑白省墨、纸张和实物孔距，符合条件的原尺寸单板图纸还可选[带完整图例和双向校准的单页版](docs/single-board-sheet-audit.md)。选原尺寸时按 **100%** 打印并量两条 50 毫米校准线，量相邻钉柱中心距，不量豆子直径。
4. **保存或继续。** 「图纸文件」可下载和打开可编辑的 .beadify 文件，带上图纸、色号与拼搭进度，不包含照片或库存。云端分享是显式操作，会把图纸发布到画廊；私人备份用本地图纸文件。[文件格式与离线恢复](docs/portable-chart.md)。

想减少零碎单珠，可在「对照原图」先查看整理建议，再决定应用或保留原图。适用的透明照片还可以[检查细桥和孔洞](docs/silhouette-confirmed-rows.md)；保留格不重新配色，已确认的拼板行不改动。符合条件的不透明照片也能[试用明暗轮廓整理](docs/optional-contour-preview.md)，预览阶段不会改变图纸。普通导出不需要先打开这些工具。

<details>
<summary>配色、评估和技术细节</summary>

支持精细复现、均衡配色和基础呈现，以及 MARD、黄豆豆、小舞、漫漫、优肯和 COCO 的色板。可在已有颜色或库存约束下配色，也可跨品牌混拼并分品牌备料。官方对应色号与近似色号区分显示；图纸编号不是品牌代码本身。

采用线性光面积采样。质量顾问和偏差热力图基于照片和离散图纸的模型差异，不等于实物颜色或观感，较多板也未必是最佳取舍。质量–成本顾问比较不同格数与质量模式，在共同参考尺度纳入细节损失。跨尺寸比较、模型与局限见[真实照片基准](docs/workshop-photo-benchmark.md)和[图像研究路线](docs/image-research.md)。

如需详细了解：[背景留空](docs/background-preview.md) · [拼搭进度与撤销](docs/build-journey.md) · [数字定位](docs/numbered-assembly.md) · [纸本校准](docs/paper-precision.md) · [透明轮廓研究](docs/silhouette-experiment.md) · [大照片性能](docs/resampling-performance.md) · [大图后台制备](docs/raster-off-thread.md)。

</details>

## 技术栈

- 前端：原生 **ES Modules** + Canvas（无框架、无构建）：index.html 只加载一个 `type="module"` 入口（`js/app.js`），算法库与功能 mixin 全部经静态 import 组织；Web Worker 为 module worker（`{type:'module'}`），Service Worker 离线缓存
- 后端：Node.js 原生 `http`（零框架），存储可选：Supabase（PostgREST）或本机/自建 PostgreSQL 直连（`DATABASE_URL`，`node-pg`），无凭据时自动降级为纯本地模式；可选多进程（`CLUSTER_WORKERS`，`node:cluster`）+ Redis 共享限流（零依赖 RESP2 客户端）
- 测试：`node:test` 风格轻量断言脚本，覆盖颜色数学、编码、管线、服务器；Node ≥ 22.13 直接 `require(esm)` 加载前端模块（含 UI 冒烟，因此 c8 覆盖率看得见 app*.js/renderer.js）。注意：本地 Windows 下 `child.kill()` 为硬终止，server.js 的覆盖率仅在 CI（Linux 信号→优雅退出）中计入

## 快速开始

```bash
npm ci
npm start          # 本机打开 http://localhost:3000 ，无云端凭据也可转换
npm run dev        # 开发用无缓存静态服务器（改文件即时生效）
npm test           # 运行全部测试（需要 Node >= 22.13：测试直接 require 前端 ESM 模块）
npm run test:one -- test/server.test.js  # 单套件快跑（改哪个测哪个；等价 node test/run.js server.test.js）
npm run coverage   # c8 覆盖率（算法层 + UI 层；server.js 于 CI/Linux 下计入）
npm run lint       # ESLint 检查
npm run test:golden # 可选 golden-image 真浏览器比对（默认跳过；见下）
```

**工作台浏览器验证**：在本机运行 `npm start`，安装可选 Playwright 和 Chromium 后，执行 `node test/workspace.browser.js`；可用 `BEADIFY_URL` 指定地址、`CHROMIUM_EXECUTABLE` 指定浏览器。脚本用内置真实照片覆盖桌面、手机、下载、拼搭、本地恢复和离线示例。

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

源站配置示例：`192.0.2.10`（文档地址）· Ubuntu 24.04 · 实例标识 `<INSTANCE_ID>`。运营者应在自己的 SSH 配置中指定别名与密钥；不要将实例指纹、真实回源地址或个人密钥路径发布到仓库。见[部署参数与无副作用检查](deploy/release-inputs.md)。

链路与要点（用户 → ESA 边缘 HTTPS/HTTP3 --HTTPS 回源--> nginx TLS 终止 → `127.0.0.1:3000` node，三段链路全部长连接复用——动态请求不重付握手）：

1. **备案**：大陆加速区域硬性要求（未备案只能选非大陆区域）；轻量控制台可申请备案服务码（免费，约 1-2 周——整条路径里最长的杆，建议先启动）
2. **接入**：**NS 接入整站**——裸域是 canonical（nginx 的 www→裸域 301、`PUBLIC_ORIGIN` 均以 `doutu.design` 为准），而根域 `@` 不能配 CNAME（RFC 限制，云解析亦无 ALIAS/flatten），CNAME 接入只能加速子域名、会把主域留在源站直连绕过全部边缘能力；回源协议 HTTPS、回源 Host 设为域名、源站填轻量公网 IP。解析记录表/切换 checklist/云解析企业旗舰版取舍见 `deploy/dns.md`
3. **缓存策略**：规则引擎里配「遵循源站 Cache-Control」一条即可——响应头已按缓存语义精确分层（immutable 一年 / HTML 含分享页 60s+SWR / no-cache 再验证 / OG 7 天）；POST/DELETE 非幂等天然只穿不存。标准版含缓存预热（5 万条额度）与定时预热，发版后应主动点火让首访也边缘命中——发版后 `?v=` 全变、各省边缘全冷。`npm run preheat`（`tools/preheat-urls.js`）生成全量清单：HTML 入口 `/` + 四处版本化引用（`index.html` 的 `intake-shell.js`/`app.js`/`style.css` 与 `app.js` 里的 `worker.js`，`?v=` 内容寻址进边缘一年 immutable 存储，是预热主目标）+ `bump-version.js` 从入口静态 import 图生成的 modulepreload 块的全部目标（裸 URL 源站 `no-cache` 防部署窗口混版，但边缘「存了每请求再验证」且按 `Vary: Accept-Encoding` 分编码存变体——预热双编码变体让再验证命中直接应答同编码表示，不多拉一份别的表示），stdout 纯清单贴 ESA 控制台「缓存预热」（URL 方式）；`npm run preheat:warm`（`--warm`）由工具自己逐 URL 按 `Accept-Encoding: br`/`zstd` 各拉一次变体并校验（200 + 编码头 + 解码后逐字节等于磁盘，硬失败退出 1——把「?v= 与磁盘一致」的不变式经线上延伸到全模块），控制台贴清单无法指定请求头、变体只有自己拉才点得着火；ci.yml 的 `preheat` job（workflow_dispatch 手动触发，读 secret `PUBLIC_ORIGIN`，Node 24 以便校验 zstd 字节）是流水线化的发版收尾步。版本过期拒绝生成、绝不点错火；全量 URL 按清单 × 双变体拉取，仍低于 5 万条额度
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
  DEPLOY-2026-11-06.md     部署实录（源站从零到生产的权威状态档案；日常发版流程 + 2026-11-18 厦门新源站状态与切流清单）
  PERF-BASELINE.md         性能基线档案（TTFB 对照，改版后重跑同脚本比较）
  xiamen/          2026-11-18 厦门新源站（2C2G / Ubuntu 22.04）部署套件：push.sh 一键发版、bootstrap.sh 幂等初始化、verify.sh 自检、issue-cert.sh 正式证书、migrate-data.sh 旧库迁移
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
- **PDS 金字塔直接搜索（frontier.js · 前沿全图优化器，opt-in `pds`）**：DBS 半调家族（Analoui-Allebach 1992 / 多通道扩展）的拼豆特化——三个关键 departure：① 目标函数**就是** advisor 的评分口径本身（线性光 2×2 盒式金字塔 ×4 尺度、CSF 权重 [.13,.24,.30,.33]、逐尺度 Lab L1，与 `advisor.multiScale().wms` 逐位对齐，测试固化），外加小权重逐格 ΔE2000 正则（λ=0.3）；② **精确 O(1)/层增量评估**——换一颗豆只触及每层一个块，试探成本 4 次块 Lab 变换（对照 DPP 的 σ=6.4 高斯窗 39×39 且只修孤点集，PDS 搜索**全图**）；③ 实测差量接受（apply→measure→revert）+ 邻接**成对交换**逃逸单点局部最优。每个接受步严格下降 → 按构造不劣于种子。基准（`tools/bench-frontier.js`，5 类图 × MARD-96/优肯-408 × 64²，对比 FS/PEL/DPP/JPS16）：**wms 与 ms 远观指标 10/10 全胜**（较 FS 降 23–59%，卡通 MARD wms 4.79→1.95），blockMean 9/10 胜；**诚实边界**：a) 逐格近观 ΔE 是空间混色的固有代价（抖动的物理本质），`pds:{cellCap:true}` 变体把逐格均值钉死不劣于种子、远观仍全胜（10/10），近观优先场景用它；b) 超色域饱和艺术默认档 blockMean 一处回退（8.08→11.13，远观仍胜），cap 档同场景 block 8.28 与 FS 持平；c) 观看模型是低频主导近似而非标定 CSF（与 solver.js 同一诚实声明）。开发期两个增量簿记漂移 bug（跨层块索引数值碰撞、成对重算细粗顺序）已修复并由「报告目标==全新重算」断言永久钉死
- **APEX 全指标帕累托支配采样（apex.js · opt-in `apex`）**：在 PDS 之上再进一步——把"超越"从经验期望变成**构造不变量**。种子取管线 FS 抖动网格，三阶段交替收敛（`rounds=2`）：① **CPDS 约束金字塔直接搜索**：目标函数就是 advisor 的 wms，但把另外四项评分量（逐格 ΔE2000 和、2×2 块 blockMean、3 低通尺度和 ms、孤点数）**全部硬封顶在种子值**，一个换豆移动被接受 ⟺ wms 严格下降**且**四封顶均不上升 → "对种子全面支配"按构造成立；② **HPR 直方图保持重定位**：半径 R（默认 2）内成对交换两豆标签，全局色直方图不变（粗尺度金字塔几乎不动）而把孤珠 reloc 进同色簇——这是单点误差扩散/DBS **无法表达**的移动类（孤珠是空间排布缺陷而非颜色缺陷），孤点判定 4-连通下 O(1)/移动精确维护；③ **cellPolish 逐格抛光**：末阶段以逐格 ΔE2000 为目标、其余四指标封顶做坐标下降 → 近观严格低于种子。全程精确增量（apply→measure→revert）、确定性、不异变输入。基准（`tools/bench-apex.js`，5 类图 × MARD-96/优肯-408 × 64²，对比 nearest/bayer/blue/FS/PEL/DPP/PDS/PDScap/JPS16/DPP+PDS 世界家族）：**对生产默认 FS 五指标（wms/ms/block/cell/singleton）全部同时不劣、远观严格改善 —— 10/10 全面支配，是基准中唯一"无任何指标牺牲"的方法**（梯度 MARD 孤点率 20.7%→6.8%、wms 5.20→4.41；超色域饱和图块封顶避开 PDS 的 8.08→11.13 回退）。**通用支配放大器（"超越所有"的兑现）**：封顶钉在**任意种子**上，故对任何采样器 M，`APEX(M输出)` 按构造五指标 ⪯ M；放大器基准（`tools/bench-apex-amplify.js`，64²）对 nearest/FS/PDS/PDScap/DPP+PDS **每一个**都 10/10 全面支配，且对 FS/PDS/PDScap/DPP+PDS 远观 wms 10/10 严格下降而 cell/block/ms/sing 不升——**以远观冠军 PDS 为种子仍严格降 wms、cell 分毫不升，直接支配 PDS 本身**（MARD 梯度 PDS wms 3.057→3.025）。这些结果说明对同一输入与色板，APEX 不会增加它约束的五项模型指标；不能由此推断实物观感或全球排名。**诚实边界**：wms–cell 全局权衡仍在，但没有"单一网格同时支配所有方法"（nearest 占最低 cell、PDS 占最低裸 wms）——APEX 的超越是**逐方法放大器**意义；对 nearest 的放大偶有持平（卡通已局部最优）；观看模型是低频主导近似非标定 CSF。详见研究档案 `.audit/25-FRONTIER-APEX.md`（含对早期"PDS 不可支配"误判的自我修正）；`test/apex.test.js` 钉死报告指标==advisor 重算（含奇数边/1×1/2×2 别名）、五指标种子支配、HPR 孤点严格下降、确定性/不异变/透明/空网格/管线 opt-in 位一致、通用放大器（FS/PDS/DPP/PEL/nearest 种子均 ⪯）
- **感知金标准「冠冕」+ 冠军采样（perceptual.js · opt-in `crown`）**：把"超越所有"从逐方法放大器升级为**单一网格对整个世界家族的构造性支配**——关键是换掉错误的目标。advisor 的逐格 ΔE2000（cell）是**可分代理**：逐珠孤立打分，而拼豆画从来不是逐珠评判的——人眼对整图低通积分（CSF/MTF）。可分代理因此**感知无效**：它被最近色网格 provably 取到全局下限（可分和的逐项 argmin），但那网格远观最差（块/粗尺度均值漂移＝空间混叠）。**优化代理与优化感知指向相反方向**（基准实测代理倒置 10/10：nearest 拿最低 proxy 却 crown 更高）。冠冕以视觉科学修正代理：① **线性光** 2×2 盒式金字塔（视网膜/光学对豆面积平均的物理，非 gamma sRGB）；② **每尺度 ΔE2000**（感知均匀色差，取代旧 wms 的 Lab L1——后者过重亮度、过轻彩度）；③ **CSF 权重 [.13,.24,.30,.33]**（粗尺度主导，匹配臂距观看对比敏感度）。`crown = Σ_s CSF_W[s]·mean_block ΔE2000(G_s·源, G_s·豆)`。**冠军元采样器**：池化**每一个**原始候选网格**及其 APEX 放大**，逐冠冕打分，输出最小者——因池含每个原始网格，`crown(冠军) ≤ crown(M)` 对**每个**方法 M **按构造成立**（真支配不变量，非经验期望；APEX 封顶的是 Lab-L1 wms，偶把 ΔE2000 冠冕抬高 ~1e-3，原始网格入池堵住该漏洞）。产品接入：管线 `o.crown` 池＝当前配置网格＋四原始抖动族（none/bayer/blue/fs 递归子跑，共享 LUT、转发 onPhase 心跳），逐一 APEX 放大取冠冕最小；UI「感知金标准 → 冠军采样 CROWN」开关，worker 透传，默认关闭逐位一致。基准（`tools/bench-perceptual.js`，5 类图 × MARD-96/优肯-408 × 64²，世界家族 nearest/bayer/blue/FS/PEL/DPP/PDS/PDScap/JPS16/DPP+PDS/PDS+APEX）：**冠冕支配 10/10 全胜**、代理倒置 10/10。**诚实边界**：不推翻可分 cell 下限定理（逐格代理下无网格能低于 trueNearest——字面"单一网格每指标压过所有方法"在该代理下不可能）；创新在于**以感知有效的冠冕取代无效代理**，在该冠冕下单一网格支配世界家族。观看模型仍是低频主导近似而非标定 CSF（与 solver/frontier 同一诚实声明）。详见 `.audit/26-PERCEPTUAL-CROWN.md`；`test/perceptual.test.js` 钉死独立参考冠冕 parity（奇数边/微网格别名）、代理倒置、冠军支配不变量、管线 opt-in 位一致＋族支配＋确定性/不异变
- **区域自适应采样（adaptive.js · opt-in `adaptive`）**：把"超越所有"再推进一层——**单一采样器不可能处处最优**，于是让**每个区域自选**最适合它的采样器。平坦区宜点采样（最近色精确复现，抖动只添噪声）；混色/渐变区宜空间抖动（眼对豆面积平均，两色棋盘读作线性光均值，点采样反而条带化）。**智能＝测量驱动而非手工规则**：对每个候选族建冠冕同款线性光金字塔，把 CSF 加权多尺度 ΔE2000 **限制到该区所含块**逐区打分，取**区域 argmin**（感知有效度量下的经验风险最小化）——平坦→点采样、混色→抖动是**测出来的**，不是写死的 if-else。**精确逐区支配不变量**（瓦片为何取原点对齐 2 的幂 ≥8）：金字塔 0..3 尺度块自对齐边界跨 1/2/4/8 格，T≥8 时**每个计分块完整落在单一瓦片内**，合成网格逐瓦片复制胜出族标签，故对每区 R 与每候选 M：`regionalCrown(合成,R)==regionalCrown(胜出_R,R)≤regionalCrown(M,R)`——**逐区不劣于任何候选族按构造精确成立**（默认 margin=0 取严格区域 argmin，无需接缝容差）。可选迟滞 `margin>0` 把界放宽至 `≤区域最小+margin`（抑制近 ties 噪声翻转，平局偏好全局冠冕族）。产品接入：管线 `o.adaptive` 与 `o.crown` **共享抖动族池**（同开不重复跑族），合成网格再入冠军池 → **兼得全局冠冕支配**；UI「区域自适应 → ADAPTIVE」开关、worker 透传、默认关闭逐位一致。基准（`tools/bench-adaptive.js`，5 类图 × MARD-96/优肯-408 × 64²，640 瓦片）：**逐区支配不变量 640/640 瓦片对四族全部成立**、区域真实分化（10/10 场景有切换、95/640 瓦片换族、选择分布 FS:545/bayer:53/blue:29/nearest:13）、单独 adaptive 全局冠冕亦胜各族 10/10、同开冠军全局冠冕支配 10/10（星点场冠军种子即 adaptive+APEX）。**诚实边界**：逐区目标按瓦片重归一，与全局冠冕聚合口径不同 → 单独 adaptive 的全局冠冕**非构造保证**（实测仍胜各族；要全局保证就同开 crown）；瓦片间尺度更粗的感知由冠军池而非区域度量负责；观看模型仍是低频主导近似非标定 CSF。详见 `.audit/27-REGION-ADAPTIVE.md`；`test/adaptive.test.js` 钉死独立参考区域 parity（奇数边/微网格/多 T）、精确不变量、**测量智能夹具**（左半纯黑→点采样、右半色外混色→抖动，无手工规则）、迟滞、合法性/透明/确定性/不异变/空网格、管线 opt-in 位一致＋逐区支配＋同开全局支配
- **物理正向模型 PHYS（physical.js · opt-in `phys`，产品默认开启）**：25/26/27 号的全部指标与采样器共用一个未言明的假设——「放一颗豆 = 一个纯目录色方块」。物理上珠子是**带孔圆片**：圆盘覆盖 π/4·(d/p)² ≈ 50–75%、孔洞内壁遮光、缝隙露底板，远观有效色 `kc·珠色 + kp·底板色`（线性光）——这是印刷学**网点增大**（Murray–Davies/Yule–Nielsen）在拼豆介质的对应物，此前无一拼豆工具/文献补偿。实测介质偏差（MARD-96+优肯-408 全色）：**熨烫预设平均 ΔE2000 5.99（ΔL −3.07、ΔC −9.51），未熨/迷你 9.3–9.6**——与采样缺陷同量级的系统性偏暗偏灰。**修法是索引对齐的色板变换**：`effectiveCtx(pal)` 生成「成品空间」有效色板（LIN 为 Float64 精确合成，无字节量化进任何指标），整条管线（匹配/限色/抖动/色域包络/全部求解器/冠冕/区域自适应）零改动地在成品空间运行、输出标签仍指真实目录豆——25/26/27 的全部支配不变量按构造延续（机器对索引对齐变换协变）。**空间竞赛与双空间冠军池**：点采样档两空间各自是自己空间的可分 argmin 最优（定理，双向钉死）；抖动档真实色板上成品空间 10/10 胜物理冠冕，但小色板平滑内容平面空间可反超（误差扩散在未压缩细色板收敛更好）→ **无可证明支配者**，故 phys+crown 池化**两空间** × 四抖动族 + 双方默认，物理冠冕裁决——**对两空间任一家族按构造支配（基准 10/10）**；平均 53.1% 的豆因预补偿被再选。**配套**：评分/偏差热力图/质量-成本扫描同步切换到成品空间（生成与评判同空间）；「真实质感预览」显示层开关（珠孔 + 拼板底色）；物理正向模型面板内的**成品空间报告**（预设/几何剖面条/kc·kp/本图色板介质偏差/目录→成品色块对，`PHYS.biasOf` 与基准同一真源）。**诚实边界**：几何常数为标称近似（方向稳健、幅度不稳健，参数全开放）；熨烫/未熨物理不同（预设各近似其一）；一切成品空间结论以前向模型为条件（平面模型是其 coverage=1/hole=0 的不可达退化）；未做真人验证。详见 `.audit/28-PHYSICAL-FORWARD.md`；`test/physical.test.js` 钉死几何精确值/变换逐位/双向空间定理/双空间冠军支配/LUT 缓存空间分离/位一致性/边界
- **照片标定 CAL（calibrate.js · `phys:{measured:{kc,add}}`，物理面板「照片标定」卡片）**：28 号的诚实边界是「几何常数标称、幅度不稳健、结论以模型为条件」——本轮把边界本身向前推：移植印刷业的另一半标准件（印机标定 → TVI 曲线）。用户**生成代表色标定图**（L 分位取色 + 最深色黑边环，经 applyResult 走完整导出/打印/BOM 链路）→ 用自己的豆拼好（熨烫/未熨均可）→ 放白纸上俯拍 → **上传照片拟合**：每通道 OLS 得 W_c·kc / W_c·add，**白平衡由斜率比免假设精确消除**（kc 相消），纸面参照锚定唯一剩余的标量曝光。**不可辨识定理**（钉死为测试）：仅标定图照片 6 观测量 vs 7 未知量，(λW,kc,add) 对任意 λ>0 观测等价——外部光度参照是数学上必要的最小锚。**平面模型在拟合族内可检验**：报告同时给出拟合残差与平面残差，介质偏差可忽略时标定如实显示（平面真值照片校准回 kĉ→1/add̂→0，无过度矫正）——「不可达退化」变成「可拒绝假设」。基准（MARD-96，`tools/bench-calibrate.js`）：真实偏离标称 ±10–30% 时标称补偿残留 2.3–8.3 ΔE，**一张照片压到 0.6–1.3 ΔE**（地板=纸面先验 ±7%→~1.6 ΔE，单调缩放 kc）；白平衡 (1.25,1,0.72) 下斜率比精确恢复；四向旋转自动识别；渐晕/错图/太暗全部响亮且 residDE 作可见哨兵。**接线**：`_physOpt` 单点升级为 measured 对（worker/sync/scan/advisor 同空间），physical.js `measured` 模式 digest 只含变换对（等价标定共享 LUT），色板令牌防呆（①④之间换牌即失效）。**新诚实边界**：参照物反光率为标称（灰卡可再降一档）；平坦场假设（渐晕如实抬升 residDE）；标定实测的是仿射族内最优。详见 `.audit/29-CALIBRATED-PHYS.md`；`test/calibrate.test.js` + ui-app 新段钉死恢复精度/定理/平面校准为平面/UI 状态机/端到端照片
- **实测画像 PROF（calibrate.js `fitProfile` · `phys:{measured:{kc,add,per}}`，「照片标定」卡片图表模式）**：29 号留下「平坦场假设 / 仿射族条件性」，还藏着一条从未言明的假设——**相机色调响应为精确 sRGB 逆编码**。本轮三线突破，全部从**同一张标定照片**实测：**① 纸边即平场**（纸边是铺满画面的均匀反光场，其像素就是光照场；每通道 4 项模型在亮纸像素拟合、逐格除掉——渐晕 25% 下 kc 偏差 +7.3%→+0.06%，纸面锚升级为拟合中心水平）；**② 色调 γ 实测**（线性域单一幂与整条锚定链可交换，确定性两级网格搜索；γ0=0.80 时 tone-blind 拟合吃 −4.6% kc 偏差，γ-aware 恢复至 ±0.4%；γ̂ 打印进 UI，≈1=与标准 sRGB 一致）；**③ 全色标定图 + 逐色实测表**（印刷业 IT8/ICC 表征靶思路：⌈√n⌉² 格每色一格，MARD-96 → 12×12≈6cm；逐色直接测量有效色，**参数族被取代而非被拟合**，仿射对降级为被报告的零模型，逐色 vs 仿射偏差如实打印）。**可辨识性命题**（钉死为测试）：不在图中的颜色其有效色不可测量——两世界仅在不入镜色上不同则照片逐位相同；故快图=仿射、全图=逐色，**故意不提供跨色插值**。逐色表白平衡用**纸面直锚**（斜率比 wb 会被颜料族偏差污染，基准实测）。基准（`tools/bench-profile.js`）：品牌漂移 +20% 叠加抖动——unc±15% 仿射 1.32 vs 逐色 0.68；hue 族 ±15%（颜料族形态）仿射 3.12 vs 逐色 1.74；最坏情形（γ1.15+渐晕20%+逐色±8%+噪声1%+WB）不补偿 9.47/标称 3.22/仿射 0.80/**逐色 0.37 ΔE**。**陈旧令牌守卫**：标定绑定拟合时色板，换牌后 `_physOpt` 响亮回退标称预设（评分器同守卫）。**新诚实边界**：纸面先验成为整表标度地板（±7%→~1.6 ΔE）；γ 族为单一幂律且与颜料结构有共享标量耦合（hue±15% 下 γ̂ 1.065，被报告）；平场族 4 项光滑；逐色表只对被拍那批豆/工艺/光照有效。详见 `.audit/30-MEASURED-PROFILE.md`；`test/profile.test.js` + ui-app 新段钉死全覆盖契约/平场/γ 恢复/逐色胜出/per 模式管线/UI 陈旧守卫/持久化逐位往返
- **观视者模型 VIS（observer.js · 「观视者模型」卡片，phys 面板内）**：solver.js 从 25 号起承诺的「不是校准的人眼 CSF」本轮兑现——28 号最大的眼侧边界（「眼侧权重仍是低频近似」）关闭。**人眼是分通道的滤波器而非平均器**：红绿对比灵敏度 ~8 周/度截止、蓝黄更早（~5–6）、亮度带通延至 ~50（Mannos–Sakrison 1974 / Mullen 1985 拟合）；5 mm 豆栅在 0.5 m 只有 1.75 周/度——**在色度通带内**，「远看颜色会混」是有临界距离的**距离命题**（半色调印刷界已知数十年：模型化半色调/纹理可见度，本轮引入拼豆介质，此前无拼豆工具建模眼侧）。实现：线性光误差场 → Y/R-G/B-Y 对立分解 → 自实现 radix-2 2-D FFT（Parseval 1e-12 钉死）→ 每 bin 径向频率 (π/180)·D·√((kx/W)²+(ky/H)²)/p 周/度 → 三通道 CSF 增益加权（峰归一、直流=1：均值偏移是 Weber 可见色变）→ **可见度**（加权线性光 RMS + 存活率）+ **临界距离**（远端交叉——亮度 CSF 先升后降；几何二分确定性）。**定理（28 号边界量化）**：逐格平均模型 = 豆频越过一切截止的极限，其残差恰为交替频率处 CSF 增益（基准逐点验证 0.3 m 86%→4.6 m 10%→9.2 m 1%）。模型**藏颗粒不藏错误**：直流与整图尺度误差全距离可见（钉死）。基准（`tools/bench-vis.js`）：相邻豆交替（0.5 周/格）红绿存活 <10% 需 **4.62 m/2.40 m**（5/2.6 mm；半混色 1.39/0.72 m）、蓝黄 3.30/1.72 m、**亮度颗粒室内距离永不消失**（20.5/10.6 m）且 **2.3 m 比 0.3 m 更可见**（带通 CSF 拉向 8 周/度峰——真实视觉科学效应）；真实渐变图四抖动族 × 距离（绝对加权误差）：色度抖动处处小胜、**亮度账单随距离到来**（none 22.3 vs fs 29.8 ×10⁻³ @4.6 m，+34%）——「抖动是跨通道交易，距离定价」。UI：观视距离（0.3–6.5 m）/豆距选择 + 混色临界表 + 本图三通道加权误差 + 分带判词（<半混色建议降抖动减用色 / 中间带亮度最显 / >临界混融生效）；评判走 _advPal（评分器同空间，30 号逐色表逐位流入）。**新诚实边界**：CSF 为标准观察者文献拟合（明视觉、无个体/年龄校准、增益归一只做相对预测不宣称绝对 JND）；对立分解为线性近似；格内结构沿 28 号平均（≥豆频，同曲线界定）；预测器未做真人验证（现附可测协议）。详见 `.audit/31-CSF-OBSERVER.md`；`test/observer.test.js` + ui-app VIS 段钉死 CSF 形状/临界往返/Parseval/可见度极限/管线误差场（逐色兼容）/UI 状态机

## 版本与缓存（ESM 时代）

前端已迁移到真正的 ES Modules：`index.html` 只引用一个带版本的模块入口（`js/app.js?v=<sha256-8>`），其余核心模块经静态 import 解析。首屏独立的轻量照片接收脚本先处理用户主动的粘贴或拖放。模块图的一致性由三层机制共同保证：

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
