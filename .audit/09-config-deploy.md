# Beadify 配置与部署审计报告（09-config-deploy）

- 审计日期：2026-11-05
- 审计方式：只读逐行阅读（Read 工具，全部读到最后一行）；未修改任何项目文件、未运行测试/构建/安装
- 辅助核查（只读 `ls`）：确认 `package-lock.json` 存在；`.github/workflows/` 仅有 `ci.yml`（无 dependabot.yml / codeql.yml）；`deploy/` 恰为四件套；README 引用的 `tools/*.js` 全部存在

## 覆盖清单

| 文件 | 任务给定行数 | 实际读取行范围 |
| --- | --- | --- |
| `D:\beadify\schema.sql` | 86 | 1–86（全文） |
| `D:\beadify\schema.sqlite.sql` | 41 | 1–42（第 42 行为末尾空行） |
| `D:\beadify\schema.local.sql` | 40 | 1–41（第 41 行为末尾空行） |
| `D:\beadify\package.json` | 30 | 1–30（全文） |
| `D:\beadify\eslint.config.js` | 82 | 1–82（全文） |
| `D:\beadify\.github\workflows\ci.yml` | 76 | 1–76（全文） |
| `D:\beadify\.env.example` | 64 | 1–64（全文） |
| `D:\beadify\.gitignore` | 13 | 1–13（全文） |
| `D:\beadify\README.md` | 240 | 1–240（全文） |
| `D:\beadify\deploy\nginx.conf` | 96 | 1–96（全文） |
| `D:\beadify\deploy\env.example` | 28 | 1–28（全文） |
| `D:\beadify\deploy\beadify.service` | 28 | 1–28（全文） |
| `D:\beadify\deploy\dns.md` | 96 | 1–96（全文） |

---

## 一、数据库 Schema（①）

### [P1-1] 公开读策略整行放行 `del_token` 列 ——「泄露 anon key 也无法删库」的安全主张不成立
- **位置**：`schema.sql:63`（配合 `schema.sql:86`、`schema.sql:9-17`、`README.md:235`）
- **问题**：`patterns public read` 策略对整行（含 `del_token` 列）向 anon 开放 SELECT。`schema.sql:86` 的 `REVOKE DELETE` 只堵住了「用 anon key 直接删行」这一条路，但应用层 DELETE 端点（`DELETE /api/patterns/:id`）的唯一凭证就是 `del_token`（`README.md:130`：需请求头 `x-delete-token`）。持有 anon key 的攻击者可直接走 PostgREST `select=del_token` 读出全部删除凭证，再经公开 API 逐条删除任意/全部图纸。`schema.sql:16-17` 与 `README.md:235` 声称的「泄露 anon key 也无法删库」在端到端威胁模型下为假——RLS 硬化成果被同文件第 63 行整行读策略抵消。
- **证据**：
  - `schema.sql:63`：`CREATE POLICY "patterns public read" ON patterns FOR SELECT USING (true);`
  - `schema.sql:16-17`：`A leaked anon key can therefore read and insert, but never delete rows.`
  - `schema.sql:31`：`del_token   text,   -- owner credential for DELETE (never listed)`（「never listed」只对应用层 API 成立，DB 层不成立）
- **修复建议**（任选其一，推荐 a）：
  - a) 库内只存哈希：`del_token` 列改存 `sha256(token)`，服务端比对哈希——即便整表泄露也无法反推凭证（顺带让 SQLite/localpg 两模式同样受益）；
  - b) 列级收权：`REVOKE SELECT (del_token) ON patterns FROM anon, authenticated;`（PostgREST 按列权限隐藏该列）；
  - c) 把 `del_token` 拆到未向 anon 授权的旁表。
  - 同时修正 `schema.sql` 头注释与 `README.md:235` 的安全主张措辞。

### [P2-1] 三份 schema 约束不一致：写入形状/大小兜底仅存在于 Supabase 的 RLS 插入策略
- **位置**：`schema.local.sql:23-27`、`schema.sqlite.sql:33-37` 对照 `schema.sql:68-84`
- **问题**：`schema.sql` 插入策略里的五类完整性兜底——`name ≤ 80`（:69）、`brand` 正则（:70）、`thumb ≤ 100000`（:71）、`data` 长度必须精确匹配声明的网格 v1/v2 编码（:77-78）、`palette ≤ 1024` 项且序列化 ≤ 65536（:81-83）——在 `schema.local.sql` 与 `schema.sqlite.sql` 中完全缺失，两方言只有 `patterns_grid/tier/max_colors/mode/data_nonempty` 五个 CHECK。绕过 API 的直连写入（运维脚本、误操作、同机其他进程）在这两种模式下不受任何大小/形状上限约束（`text` 理论上可写入 ~1GB 的 `data`/`thumb`）。而 `README.md:56` 明言「表结构与约束和 `schema.sql` 一致」，与事实不符。
- **证据**：`schema.local.sql:23-27` 仅含 `patterns_grid / patterns_tier / patterns_max_colors / patterns_mode / patterns_data_nonempty`；`schema.sqlite.sql:33-37` 同。`schema.sql:74` 自述这些检查是「the same law as validPatternData() in server.js」的数据库层兜底。
- **修复建议**：把大小类检查移植为两方言的 CHECK 约束（SQLite 无内建正则，`brand` 可用 `length(brand)<=64` + GLOB 近似，长度类约束可直接移植）；至少补 `length(name)<=80`、`length(thumb)<=100000`、`length(data)<=175000`、`length(palette)<=65536`。同步修正 `README.md:56` 的「一致」表述。

### [P2-2] 三份 schema 手工双写/三写，无版本化迁移机制，漂移风险已被上一条证实
- **位置**：`schema.sql:1-3`、`schema.local.sql:1-6`、`schema.sqlite.sql:1-7`
- **问题**：同一行形状在三种方言手工维护，无 `schema_version` 表、无迁移工具、无「三文件约束等价」的自动校验；[P2-1] 就是已经发生的漂移实例。`schema.sql:2-3` 仅约定「Run via the page database control API (migrate)」，升级路径靠人记忆。
- **证据**：`schema.sql:2`：`-- Run via the page database control API (migrate) AFTER upgrading the plan`；`schema.local.sql:5`：`-- Applied automatically (idempotent) by lib/localpg.js on the first query`。
- **修复建议**：短期在 `test/` 增加一份「三 schema 列/CHECK/索引对齐」断言（读三份 SQL 做结构比对）；长期以单一源生成三方言，或引入轻量版本号表记录已应用的迁移序号。

### 做得好的（记录，非缺陷）
- 三份 schema 的游标分页复合索引 `(created_at DESC, id DESC)` 齐备且一致（`schema.sql:42`、`schema.local.sql:31`、`schema.sqlite.sql:41`），并清理了旧单列索引。
- 迁移幂等性处理细致：`ADD COLUMN IF NOT EXISTS`、`DO $$` 守卫建策略、`DROP POLICY IF EXISTS` 后重建。
- SQLite `created_at` 用定宽 ISO 文本（`schema.sqlite.sql:31`），字符串比较即时间序，与游标分页语义自洽；UUIDv4 默认值配方正确。

---

## 二、CI 流水线（②）

### [P2-3] GitHub Actions 与 service 镜像均未固定到不可变摘要
- **位置**：`ci.yml:44-45`、`ci.yml:70-71`、`ci.yml:31`
- **问题**：`actions/checkout@v4` / `actions/setup-node@v4` 用可变 tag 引用（tag 可被重指，供应链投毒面），且该 workflow 持有 secret 访问（`ci.yml:76` `PUBLIC_ORIGIN`）；`postgres:18-alpine` 也仅锁 major，daily rebuild 会漂移。
- **证据**：`ci.yml:44`：`- uses: actions/checkout@v4`；`ci.yml:31`：`image: postgres:18-alpine`。
- **修复建议**：改为 `@<full-commit-sha>`（checkout/setup-node 各自锁定）；postgres 镜像锁 `@sha256:...` 摘要，升级时显式换摘要。

### [P2-4] 缺失依赖安全审计步骤与自动依赖更新
- **位置**：`ci.yml:1-76`（全文件无 audit 类步骤）；`.github/`（实测仅 `workflows/ci.yml`）
- **问题**：流水线只跑 test/coverage/lint，无 `npm audit` / `audit-ci` / `osv-scanner` / CodeQL 任一类漏洞门禁；仓库也无 dependabot.yml。`@supabase/supabase-js`、`pg` 这类持有数据库凭证路径的运行时依赖完全靠人工盯版本。
- **证据**：`ci.yml:49-58` 步骤仅 `npm ci` / `npm test` / `npm run coverage` / `npm run lint`。
- **修复建议**：加一步 `npx audit-ci --moderate`（或 `npm audit --omit=dev --audit-level=high`）+ Dependabot 配置（npm ecosystem、周更）。

### [P2-5] Node 20 已 EOL 仍在支持矩阵与 engines 下限（升级机会）
- **位置**：`package.json:9`、`ci.yml:26`
- **问题**：Node 20 于 2026-04-30 停止维护（审计日 2026-11-05 已过 EOL 半年），不再收安全补丁；`engines: ">=20.19"` 与 CI 矩阵 `[20, 22, 24]` 仍在为终端已死的分支花算力，也允许生产落在无补丁运行时上。且 20/22 上 zstd 分支是死代码（`ci.yml:22-24` 自述），node:sqlite 需 ≥22.13（`.env.example:28-29`）。
- **证据**：`package.json:9`：`"node": ">=20.19"`；`ci.yml:26`：`node-version: [20, 22, 24]`。
- **修复建议**：下限抬到 `>=22.13`（对齐 node:sqlite 门槛），矩阵改 `[22, 24]`；zstd 断言随 24 保留。

### [P2-6] 测试套件在 CI 里完整跑两遍
- **位置**：`ci.yml:52-57`
- **问题**：`npm test`（:52）与 `npm run coverage`（:55）都是 `node test/run.js` 的全量执行，仅后者套 c8；同一矩阵 3 个节点 × 全套测试 × 2，CI 时间近乎翻倍（含 postgres 集成用例）。
- **证据**：`package.json:14-15`：`"test": "node test/run.js"`、`"coverage": "c8 ... node test/run.js"`。
- **修复建议**：删独立 `npm test` 步、以 coverage 步为准（其退出码即测试结果）；或 coverage 加 `--check-coverage` 阈值顺带补上覆盖门禁。

### 做得好的
- 顶层 `permissions: contents: read` 最小授权（`ci.yml:8-9`）、workflow 级 concurrency 取消旧跑（:11-13）、`timeout-minutes` 双 job 均设、`DATABASE_URL` 仅 step 级注入且注释解释了原因（:50-54）、矩阵注释把「为何要 24」讲清楚——这些都在平均水准之上。

---

## 三、部署配置（③：nginx / systemd / 密钥）

### [P2-7] nginx TLS 细节缺失：无 OCSP stapling、未关 session tickets、无显式 cipher/会话超时
- **位置**：`nginx.conf:69-70`
- **问题**：TLS 配置只有协议版本与会话缓存两行：无 `ssl_stapling on`/`ssl_stapling_verify`（客户端需直连 CA 做 OCSP，国内环境可能拖慢握手），无 `ssl_session_tickets off`（-ticket 密钥轮换前的 PFS 弱化），无 `ssl_session_timeout`，未显式声明 TLS1.2 的 `ssl_ciphers`/`ssl_ecdh_curve`（依赖发行版默认）。
- **证据**：`nginx.conf:69-70`：`ssl_protocols TLSv1.2 TLSv1.3;` / `ssl_session_cache shared:SSL:10m;`（其后直接是 `client_max_body_size`）。
- **修复建议**：补 `ssl_stapling on; ssl_stapling_verify on; ssl_trusted_certificate ...; resolver ...;`（阿里云 DV 是否提供 OCSP URL 需实测，无则显式 `ssl_stapling off` 免告警）；`ssl_session_tickets off;`；按 Mozilla 中档补 cipher 串与 `ssl_session_timeout 1d`。

### [P2-8] 无 default_server 兜底 vhost，IP 直连/未知 Host 落入业务 vhost
- **位置**：`nginx.conf:34-44`、`nginx.conf:51-60`、`nginx.conf:62-65`
- **问题**：80/443 都没有 `default_server`，按 nginx 规则未匹配 Host 的请求（IP 扫描、错误 SNI）落入各端口第一个 server 块，业务证书与站点直接暴露给测绘流量；也浪费 ESA 之外直连源的请求处理。
- **证据**：三个 server 块均只有显式 `server_name doutu.design` / `www.doutu.design`，无任何 `default_server` 标记。
- **修复建议**：加 `server { listen 80 default_server; listen 443 ssl default_server; ssl_certificate <自签>; ... return 444; }`（443 兜底需任一证书完成握手）。

### [P2-9] 3 个月有效期证书无自动续期机制，到期即全站 TLS 中断
- **位置**：`nginx.conf:11-12`（配合 `nginx.conf:40-43`、`README.md:105`）
- **问题**：配置依赖手工下载的阿里云免费 DV 证书（README 明言「现为 3 个月有效期，配好到期提醒」——纯人工提醒）。证书过期后 ESA HTTPS 回源失败，整站不可用；这是可预期的定时炸弹型故障。ACME HTTP-01 的 location 已备好（:40-43）但没有续期执行器与定时器。
- **证据**：`nginx.conf:12`：`2. 阿里云免费 DV 证书下载 nginx 格式，放 /etc/nginx/certs/`；`README.md:105`：「阿里云免费 DV，现为 3 个月有效期，配好到期提醒」。
- **修复建议**：部署 acme.sh/certbot 的 systemd timer 自动续期 + `nginx -s reload`（`/.well-known/acme-challenge/` 路径已就绪）；或日历化运维日历 + 到期前 30 天监控告警双保险。

### [P2-10] systemd 未覆盖启动频控默认值，boot 期 crash-loop 会把服务永久打死
- **位置**：`beadify.service:13-14`
- **问题**：`Restart=always` + `RestartSec=2`，但未设 `StartLimitIntervalSec/Burst`；systemd 默认「10 秒内 5 次」触发 start-limit，单元进入 failed 后 `Restart=always` 不再拉起（restart 策略不豁免 start-limit）。启动期连续崩溃（端口被占、env 文件坏、/data 权限错——`RestartSec=2` 恰好 10 秒内凑满 5 次）会让服务停在 failed 状态直到人工介入，与「always」的语义预期相悖。
- **证据**：`beadify.service:13-14`：`Restart=always` / `RestartSec=2`（无任何 StartLimit 配置）。
- **修复建议**：`[Unit]` 段加 `StartLimitIntervalSec=0`（信任 2s 间隔的退避足够温和），或 `StartLimitIntervalSec=120` + `StartLimitBurst=30`。

### [P2-11] systemd 沙箱可再加严；env 文件权限未约定
- **位置**：`beadify.service:20-25`（配合 `beadify.service:11`）
- **问题**：已有 `NoNewPrivileges/ProtectSystem=strict/ReadWritePaths/PrivateTmp/ProtectHome`（好于多数部署），但常见加固项缺失：`CapabilityBoundingSet=`、`AmbientCapabilities=`（清空）、`SystemCallFilter=@system-service`、`SystemCallArchitectures=native`、`RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6`、`ProtectKernelTunables/ProtectKernelModules/ProtectControlGroups`、`ProtectClock`、`ProtectHostname`、`RestrictNamespaces`、`RestrictSUIDSGID`、`LockPersonality`、`PrivateDevices`、`ProtectProc=invisible`、`MemoryDenyWriteExecute`（注：V8 JIT 需要 W+X，此项须配 `node --jitless` 才能开，不建议直接加）。另外 `EnvironmentFile=/etc/beadify.env` 未约定权限——一旦未来往里加 `SUPABASE_SERVICE_KEY`/`REDIS_URL` 密码，默认 644 会泄露给本机所有用户。
- **证据**：`beadify.service:21-25`：仅 `NoNewPrivileges=true / ProtectSystem=strict / ReadWritePaths=/data/beadify / PrivateTmp=true / ProtectHome=true`。
- **修复建议**：按上文清单补齐（MDEX 除外）；README 部署节注明 `chmod 640 root:www-data /etc/beadify.env`。

### 做得好的
- `upstream` keepalive 池约束写清且方向正确：`keepalive_timeout 30s` 严格小于 node 35s、`proxy_set_header Connection ""`（`nginx.conf:27-32, 82-83`）。
- nginx 不做压缩以保护源站内容协商（`nginx.conf:75-77`）、`X-Forwarded-Proto https` 显式注入（:92）、ACME 路径在 301 前短路（:37-43）——与 README 的链路描述逐条吻合。
- `client_max_body_size 8m` 与 server.js MAX_BODY 6MB 留了余量（:72-73）。
- `deploy/env.example` 与 nginx/service 三方一致：`TRUST_PROXY=2`、`PUBLIC_ORIGIN=https://doutu.design`、`SQLITE_PATH=/data/beadify/beadify.db` 恰为 `ReadWritePaths=/data/beadify`、`HOST=127.0.0.1` 对应 `server 127.0.0.1:3000`。dns.md 与 nginx 的 www→裸域 301 方向一致（`dns.md:92`）。

---

## 四、文档与实际一致性（④）

### [P2-12] 根 `.env.example` 缺 `KEEPALIVE_TIMEOUT_MS`，README 与 deploy 模板均有
- **位置**：`.env.example:1-64`（全文件无此变量）对照 `README.md:108`、`deploy/env.example:16-19`
- **问题**：README 把 `KEEPALIVE_TIMEOUT_MS` 写成可调项且与 nginx keepalive 存在硬约束（「必须大于 nginx 侧 30s」），deploy 模板也有注释项 `#KEEPALIVE_TIMEOUT_MS=35000`，但作为「参考 README 环境变量一节」的根模板（`.env.example:2`）没有收录——按根模板配置的用户不知道这个会影响连接池死连接问题的旋钮存在。
- **证据**：`README.md:108`：「node `keepAliveTimeout` 35s（必须大于 nginx 侧 30s，`KEEPALIVE_TIMEOUT_MS` 可调…）」；`deploy/env.example:19`：`#KEEPALIVE_TIMEOUT_MS=35000`；`.env.example` 全文仅到 `CLUSTER_WORKERS=`（:64）。
- **修复建议**：`.env.example` 增加注释行 `#KEEPALIVE_TIMEOUT_MS=35000  # 需大于 nginx upstream keepalive_timeout`。

### [P2-13] README 自相矛盾：deploy/ 「四件套」 vs 目录结构「三件套」（漏列 dns.md）
- **位置**：`README.md:112` 对照 `README.md:189-192`
- **问题**：:112 明确「`deploy/` 四件套：nginx.conf、beadify.service、env.example、dns.md」，而「目录结构」节写「生产部署三件套（拷贝即用…）」且树里只列 3 个文件、漏 `dns.md`（实测 deploy/ 目录确有 4 个文件）。
- **证据**：`README.md:112`：「`deploy/` 四件套」；`README.md:189`：「deploy/             生产部署三件套（拷贝即用，见「国内部署」小节）」。
- **修复建议**：目录结构树补 `dns.md` 一行，统一为四件套。

### 其余一致性核查（通过，记录）
- README 环境变量表（:24-38）与 `.env.example` 变量集**完全对齐**（13 个变量逐一匹配，含默认值 3000/15000/512/120000/0）。
- README 快速开始命令与 `package.json:11-21` scripts 一一对应（start/dev/test/coverage/lint/preheat*/icons/version:bump 均存在）；`tools/` 下被引用脚本实测全部存在。
- `TRUST_PROXY` 右数第 N 跳语义在 `.env.example:46-50`、`README.md:35`、`nginx.conf:85-90`、`deploy/env.example:10-14` 四处表述一致且相互印证。
- `.gitignore` 对 SQLite 凭证的防御到位：`data/`、`*.db`、`*.db-wal`、`*.db-shm`（:8-13），注释明确说明防 del_token 泄露的原因。
- 「本仓库不读取 `.env` 文件」（README:40）与 `.gitignore:2` 的 `.env` 条目自洽（防御性双保险）。

---

## 五、依赖健康（⑤）

### [P2-14] 缺 `packageManager` 字段锁定 npm 版本
- **位置**：`package.json:8-10`
- **问题**：`engines` 已声明（好），CI 用 `npm ci` 依赖 lockfile（实测 `package-lock.json` 已提交，好），但未用 `packageManager` 固定 npm 主版本——不同环境的 npm 对 lockfile v3 的解析/更新行为有差异，`cache: npm` 的缓存键也与 npm 版本相关。
- **证据**：`package.json:8-10`：`"engines": { "node": ">=20.19" }`，无 `packageManager` 字段。
- **修复建议**：加 `"packageManager": "npm@<当前CI所用版本>"`（corepack 启用）。

### 健康面（记录）
- 运行时依赖仅 2 个（`@supabase/supabase-js`、`pg`），攻击面小；均为维护活跃的主流包。
- devDependencies（c8/eslint）不进生产镜像路径；scripts 全部绝对入口、无 shell 拼接隐患；`private: true` 防误发布。
- eslint.config.js 按浏览器/SW/Node 三上下文分层 globals（:64-82），`no-new-func`/`no-implied-eval` 等安全规则在位（:45, 51）——质量高于典型配置。

---

## 六、升级机会（⑥）

1. **Node 20 → 22/24**（见 [P2-5]，最重要的一项）：engines 抬到 `>=22.13`，矩阵 `[22, 24]`。
2. **CI 加安全门禁**（见 [P2-4]）：audit-ci + Dependabot，成本半页 YAML。
3. **actions 摘要固定**（见 [P2-3]）。
4. **nginx/systemd 加固清单**（见 [P2-7]/[P2-8]/[P2-11]）：一次性收益。
5. 证书自动续期（见 [P2-9]）是最值得先做的运维自动化。

---

## 统计

| 级别 | 数量 | 编号 |
| --- | --- | --- |
| **P0**（严重：安全/数据丢失） | **0** | — |
| **P1**（重要缺陷） | **1** | P1-1（del_token 整行可读，REVOKE DELETE 的威胁模型被绕过） |
| **P2**（改进建议与升级机会） | **15** | P2-1 … P2-14（schema 一致性、迁移策略、CI 供应链/审计/Node EOL/重复测试、nginx TLS/default_server/证书续期、systemd 启动频控/沙箱、env 模板与 README 两处文档失准、packageManager） |

**注**：P1-1 未定级为 P0 的理由——利用前提是 anon key 先泄露（该 key 按设计仅存服务端、不下发浏览器），不构成公网可直接利用的漏洞；但它使 `schema.sql:13-17` 与 `README.md:235` 明确声称的纵深防御目标失效，属必须修复的重要安全缺陷。
