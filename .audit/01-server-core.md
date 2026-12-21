# Beadify 代码审计报告 · 01 Server Core

审计日期：2026-11-05 · 模式：只读逐行审计（未修改任何项目文件、未运行测试/构建/安装依赖）

## 覆盖清单

| 文件 | 总行数 | 实际读取行范围 | 覆盖率 |
|---|---|---|---|
| D:\beadify\server.js | 820 | 1–820（单次完整 Read，读到最后一行 `process.on('disconnect', ...)`） | 100% |
| D:\beadify\db.js | 120 | 1–120（单次完整 Read，读到最后一行 `module.exports = ...`） | 100% |
| D:\beadify\dev-server.js | 48 | 1–48（单次完整 Read，读到最后一行 `console.log('nocache server ...')`） | 100% |

交叉验证（只读，用于核实跨文件论断，非审计对象）：lib/ratelimit.js、lib/static.js、lib/ogimage.js、lib/cluster.js、lib/redis.js 全文；lib/sqlite.js、lib/localpg.js、schema.sqlite.sql、schema.local.sql 关键行（created_at 格式、or() 参数化）。

**总体评价**：代码质量显著高于平均水平——安全头部、常量时间 token 比较、路径包含检查、q 值感知编码协商、防抖动/防雪崩的缓存预算、详尽的边界注释都到位。未发现注入/XSS/路径遍历/SSRF/密钥泄露等 P0 级漏洞。以下发现按严重度分级。

---

## P0（严重）

无。核查过的攻击面：路径遍历（lib/static.js:61-70 `resolvePublic` 严格包含检查，`publicDir + path.sep` 前缀）、PostgREST/or() 注入（server.js:538-546 游标经 `CURSOR_RE` 白名单正则 + `Date.parse` 双重校验，字符集仅数字/横线/冒号/T/./Z/+，且 localpg/sqlite 后端走 `_param()` 参数化）、XSS（server.js:615 `escHtml` 转义 og:title 与 origin；683 行用函数替换避免 `$&` 模式展开）、密钥（全部来自 env，无日志泄露）、DELETE 越权（401→404→403 顺序正确，timingSafeEqual 比较，实际删除走 service-role）。

---

## P1（重要缺陷 / 明显性能问题）

### P1-1 · server.js:718-720 — share/SPA 主路由 catch 吞掉全部异常且零日志

- **问题**：`serveShellWithOG` 是 `/?p=<id>` 分享页与（经静态回退以外的）主入口 HTML 的服务路径，其兜底 `catch` 声明了 `e` 却完全不使用——不打印 message、不打印 stack。对比同文件其它错误路径均有日志（server.js:204 `dbFail`、605 OG 渲染、761 顶层 catch），唯独这条最高流量之一的路径静默失败。
- **代码证据**：
  ```js
  } catch (e) {
    return sendJSON(res, 500, { error: 'server error' });
  }
  ```
- **影响**：`readShell()`（server.js:639-641 的 `stat`/`readFile`）因部署缺 index.html、磁盘错误、权限问题抛出时，线上 share 路由整体 500 且无任何日志线索，不可诊断。
- **修复建议**：`catch (e) { console.error('shell error:', e && (e.stack || e.message)); return sendJSON(res, 500, { error: 'server error' }); }`。

### P1-2 · server.js:297-298, 307-318, 368-374 — PAT_CACHE 字节预算不计压缩变体，实际常驻内存可达预算 ~3 倍

- **问题**：缓存预算只累计 `raw`，但每个条目还会按需 memoize 最多 3 种压缩变体（gzip/br/zstd），全部不计入 `patCacheBytes`，也完全不参与淘汰判定。base64 高熵数据每变体约为 raw 的 ~75%，最坏情况：raw ~90MB（256 条 × ~350KB）+ 3 变体 × ~67MB ≈ **290MB 常驻**，而声明的预算是 96MB。注释自称 "compressed variants add <1x raw each and ride along free"，与实际偏差大；注释明确目标是 4G 内存盒。
- **代码证据**：
  ```js
  const PAT_CACHE_BYTES = 96 * 1024 * 1024; // total cached payload bytes (raw only)
  ...
  PAT_CACHE.set(id, entry); patCacheBytes += entry.raw.length;
  ...
  entry.enc[enc] = compressWith(enc, entry.raw, ENC_FROZEN)   // 变体长度从不进 patCacheBytes
  ```
- **修复建议**：在 `patVariant` 成功后把变体长度累加进 `patCacheBytes`（并在逐出/删除时相应扣减），或限制每条目仅缓存首个被协商到的编码；至少把预算注释改诚实并在 `/api/health` 暴露变体字节数。

### P1-3 · server.js:292, 485-486, 503-504, 523 — DELETE 无法有效撤回已缓存内容（三层叠加，含未记录的 TOCTOU）

- **问题**：`GET /api/patterns/:id` 响应带 `immutable` 一年缓存并被多层冻结，DELETE 只清理**本进程**的两个 LRU：
  1. **L0（CDN/浏览器）**：`immutable, max-age=31536000` 使已删内容在 CDN 边缘"永久"可得，DELETE 无任何 purge 钩子——对用户预期"删除即撤回"的分享内容（可能含隐私图案）是数据保留问题；
  2. **集群兄弟 worker**：`patCacheDel/ogCacheDel` 只清当前进程，其他 worker 的 L1 服务已删内容直至 LRU 淘汰，时长无界；
  3. **同进程 TOCTOU（注释未提及）**：GET miss → `dbSafe(select)` 挂起期间 DELETE 提交并 `patCacheDel`（此时缓存还是 miss，无物可删）→ GET 恢复后 `patCacheSet(idSeg, entry)` 把过期条目**重新植入**缓存并返回 200。
- **代码证据**：
  ```js
  const IMMUTABLE_CC = 'public, max-age=31536000, immutable';   // :292
  ...
  patCacheDel(idSeg); ogCacheDel(idSeg);                        // :485-486 仅本 worker
  ...
  patCacheSet(idSeg, entry);                                    // :523 无条件植入（TOCTOU 窗口）
  ```
- **修复建议**：至少修复 (3)：DELETE 时把 id 放入短期 tombstone `Set`（带 TTL），`patCacheSet` 前核对；(1)(2) 虽在 :288-291 注释中承认为权衡，但建议文档化"删除≠撤回"，或将 GET /:id 的 `max-age` 降为可接受窗口（如 1 天），或接入 CDN purge API。

---

## P2（改进建议与升级机会）

### P2-1 · server.js:274-278 — validPatternData 只验长度不验 base64 字母表

- **问题**：`data` 仅做长度匹配，长度正确但内容为非 base64 字符（如 `"!!!!"`）或含内嵌 `=` 的字符串可入库；GET 返回 200 坏数据，客户端解码失败，OG 渲染 `decodeIndices` 返回 null → 404。
- **证据**：`if (data.startsWith('v2:')) return data.length === 3 + 4 * Math.ceil((cells * 2) / 3);`
- **修复**：加 `/^v2:[A-Za-z0-9+/]+={0,2}$/`（v1 同理去掉前缀）字母表校验。

### P2-2 · server.js:406-420 — POST 不校验 Content-Type，无 Origin/Referer CSRF 防线

- **问题**：服务端对任意 Content-Type 一律 `JSON.parse`。恶意页面可用 `fetch(mode:'no-cors')`（text/plain body）在访客浏览器里跨站写库（无会话，实际影响≈垃圾写入；DELETE 因需自定义头 `x-delete-token` 而免疫）。
- **证据**：`body = JSON.parse((await readBody(req)).toString());`（无 content-type 检查）
- **修复**：非 `application/json` 直接 400；可选校验 Origin 白名单。

### P2-3 · server.js:32, 770 — 最坏情况在途缓冲 ≈ 512 conn × 6MB ≈ 3GB

- **问题**：`MAX_BODY=6MB` × `maxConnections=512`。POST 的限流在读 body 之前（:406 先于 :408，设计正确），但通过限流的 IP 各可缓冲 6MB；4G 盒上多 IP 协同上传洪泛可逼近 OOM。注：256×256 v2 图纸仅 ~175KB base64，6MB 上限远超实际需要。
- **证据**：`const MAX_BODY = 6 * 1024 * 1024;` / `server.maxConnections = Math.max(16, Number(...) || 512);`
- **修复**：MAX_BODY 降至 ~256KB，或增加全局在途字节计数闸门。

### P2-4 · server.js:426, 391-400, 556-557 — 列表页最重 ~6MB 且每次请求重压缩

- **问题**：thumb 上限 100,000 字符 × 60 条/页 ≈ 6MB JSON；列表为 `no-cache`，每次请求用 ENC_LIVE 现场压缩 6MB（gzip-1 也要几十 ms CPU），无任何复用。
- **证据**：`thumb.length > 100000` 拒绝阈值；`return sendJsonLive(req, res, Buffer.from(JSON.stringify({ patterns: items, next })));`
- **修复**：thumb 上限降到 ~16-32k，或对 `(cursor, enc)` 做短 TTL（如 5s）的微型响应缓存吸收爬虫重复翻页。

### P2-5 · server.js:605（lib/ogimage.js:61-101）— OG 首渲为同步 CPU 工作，阻塞事件循环

- **问题**：`renderOg` 同步执行 1200×630=75.6 万像素双重循环 + 同步 PNG deflate（~2.3MB raw）。缓存仅 64 条/8MB：爬虫轮询 >64 个 id 时 LRU 持续抖动，每次命中都重渲并阻塞数十 ms；限流 300/10min/IP 内单 IP 可持续占 ~15% 单核，多 IP 放大。
- **证据**：`try { png = renderOg(r.data); } catch ...`（同步调用）
- **修复**：移入 `worker_threads` 池或对在渲 id 去重 + 并发上限。

### P2-6 · server.js:740-749 — /api/health 完全不限流

- **问题**：唯一无配额的端点；成本低（`limiter.state()` 同步），但可被零成本高频刷，且对公网暴露内部统计（hits/misses/entries/bytes）。
- **修复**：纳入 read 桶或单独高阈值桶；统计可按 env 开关收敛。

### P2-7 · server.js:28, 55, 770-776；db.js:27；dev-server.js:9, 40-41 — `Number(env) || default` 家族静默吞错

- **问题**：数值环境变量拼写错误时静默回退默认值（`PORT="808O"` → 3000；`DB_TIMEOUT_MS=0` 无法表达；`TRUST_PROXY="one"` → 0）。对 TRUST_PROXY 这类安全开关，配错值静默变成"不信任代理"尚算安全侧，但端口/超时类会造成难查的部署漂移。
- **证据**：`const PORT = Number(process.env.PORT) || 3000;` 等 8 处同型。
- **修复**：封装 `intEnv(name, def, {min,max})`，非数值时 fail-fast 报错退出。

### P2-8 · db.js:62 + server.js:208-211 — 30s 重试退避期间 503 错误码误导

- **问题**：SDK/后端创建失败后 30s 退避窗口内 `isReady()`=false，`requireDb` 回 `db-disabled`——与"根本没配置数据库"同一错误码，排障方向完全不同。
- **证据**：`if (Date.now() - lastAttempt < RETRY_MS) return null;` → `sendJSON(res, 503, { error: 'database unavailable', code: 'db-disabled' })`
- **修复**：区分 `db-backoff` 错误码，或 `/api/health` 暴露退避剩余时间。

### P2-9 · db.js:94-98 + server.js:479-480 — 本地模式下 DELETE 失败提示南辕北辙

- **问题**：local/sqlite 模式 `getSvcDb()` 走 `getDb()`；若恰逢 `closed` 闭锁或退避窗口，DELETE 503 提示 `"set SUPABASE_SERVICE_KEY"`——对本地部署是无关指引。
- **证据**：`if (!svc) return sendJSON(res, 503, { error: 'delete unavailable — set SUPABASE_SERVICE_KEY', ... })`
- **修复**：按 `dbMode()` 区分提示文案。

### P2-10 · server.js:237-249 / 636-644 + lib/static.js:123-133 — index.html 三份独立缓存与两套 fs 引入方式

- **问题**：同一文件三套 mtime/size 校验缓存（`SHELL_HINTS` 同步、`SHELL_CACHE` 异步、lib/static `SHELL`），逻辑重复、漂移风险；`require('node:fs')` 在 :236 文件中部、`require('node:fs/promises')` 在 :638 函数体内每次调用，风格不一致。
- **修复**：合并为一个 shell 缓存模块，require 统一提到文件顶部。

### P2-11 · server.js:340 vs lib/static.js:33；server.js:338-339 vs lib/static.js:16-19；server.js:91 vs 627-629 — 重复与文档漂移

- **问题**：`1400` 压缩阈值魔数两处硬编码；zstd 最低 Node 版本注释一处写 "<24" 一处写 "<23.8"；`x-forwarded-proto` 右取解析逻辑在 `hstsAllowed` 与 `shareOrigin` 重复实现。
- **修复**：阈值与 XFP 解析提为共享常量/函数；统一版本注释。

### P2-12 · server.js:448 — `name.slice(0, 80)` 可切裂代理对

- **问题**：按 UTF-16 码元截断，emoji 图案名第 80 码元恰在高代理项时会存入孤立代理项（JSON 合法但语义破损）。
- **修复**：`Array.from(name).slice(0, 80).join('')` 或 `[...name]`。

### P2-13 · server.js:735, 739 vs 760-761 — 两处一致性小缺陷

- 早退 400（URL 解析失败）不经过 `res._hsts = hstsAllowed(req)` 赋值（在 `.then` 内才设置），该响应缺 HSTS，与其他响应行为不一致；
- 顶层 catch 只记录 `e.message` 丢弃堆栈：`console.error('Request error:', e && e.message)`。
- **修复**：把 `_hsts` 赋值提到 URL 解析之前；记录 `e.stack || e.message`。

### P2-14 · dev-server.js:30-34, 39 — 无任何安全头，HOST 可暴露公网

- **问题**：自定义 `send` 不带 `x-content-type-options: nosniff` 等任何安全头；`HOST` 环境变量可设 `0.0.0.0` 使其成为无认证、无限流的公开静态服务器。dev 默认 127.0.0.1 尚可接受。
- **修复**：至少补 `nosniff`；可选在 HOST 非回环时打印醒目警告。

### P2-15 · server.js:58-78 — 安全头可再现代化

- **问题/机会**：CSP 缺 `object-src 'none'`（当前回落到 `default-src 'self'`，允许同源 object）；无 `Cross-Origin-Resource-Policy: same-origin`、`Cross-Origin-Embedder-Policy`；HSTS 未带 `preload`（有 DISB 有意开关，可选项）。
- **修复**：按需追加三行头部，零风险收益。

### P2-16 · 升级机会汇总

- server.js:694 `crypto.createHash('md5')` 仅作缓存键（非安全用途），但会被安全扫描误报，可换 sha256 截 12 位；
- readBody（:113-140）可像 db.js:28 一样全面 `AbortSignal.timeout` 化（当前依赖 server.requestTimeout 兜底，可行但间接）；
- OG 渲染（见 P2-5）可迁 `worker_threads`；
- `JSON.parse` 大 body（≤6MB）为主线程同步解析，降 MAX_BODY（P2-3）后自然消解；
- 依赖面：零依赖（含自研 RESP Redis 客户端）是明确设计目标，不建议引入 ioredis/helmet 等；可考虑 Node ≥22 的 `node:test` 覆盖 P1-3 的 TOCTOU 场景防回归。

---

## 统计

| 级别 | 数量 |
|---|---|
| **P0** | **0** |
| **P1** | **3**（P1-1 静默 catch；P1-2 缓存预算失真；P1-3 DELETE 撤回失效三层叠加） |
| **P2** | **16** |

审计范围内未发现可利用的注入、遍历、XSS、SSRF、认证绕过或密钥泄露路径；主要风险集中在错误可观测性、缓存内存记账与"删除≠撤回"的语义缺口。
