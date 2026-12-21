# beadify 代码审计 · 02 lib/（9 文件逐行）

审计日期：2026-11-05 · 只读审计，未修改任何项目文件、未运行测试/构建。
行号与代码证据均取自当前工作区文件内容。

## 覆盖清单

| 文件 | 总行数 | 实际读取行范围 |
|---|---|---|
| lib/static.js | 252 | 1–252（完整） |
| lib/redis.js | 328 | 1–328（完整） |
| lib/sqlite.js | 211 | 1–211（完整） |
| lib/localpg.js | 202 | 1–202（完整） |
| lib/ratelimit.js | 125 | 1–125（完整） |
| lib/cluster.js | 115 | 1–115（完整） |
| lib/ogimage.js | 104 | 1–104（完整） |
| lib/pgrest.js | 52 | 1–52（完整） |
| lib/png.js | 48 | 1–48（完整） |

佐证性上下文（只读）：server.js 中 `PUBLIC_DIR = path.join(__dirname, 'public')`（server.js:30）、OG 渲染缓存 `OG_CACHE`（64 条 / 8MB，server.js:571-584）、读限流 300 次/10 分钟（server.js:43）；`node_modules/pg@8.23.1` 的 keepAlive 默认逻辑（connection.js:24、48-49）。另用独立 Node 探针实证 TLSSocket 事件顺序（不涉及项目代码）。

统计：**P0 = 0 · P1 = 2 · P2 = 19**（共 21 条）

---

## P1

### P1-1 redis.js:62-68 — RESP bulk 长度未校验，NaN 触发 feed() 同步死循环（整进程挂死）

`parseOne` 对 `$<len>\r\n` 的长度不做整数校验：

```js
const len = Number(b.toString('utf8', 1, eol));
if (len === -1) return { reply: { type: 'bulk', value: null }, rest: b.subarray(eol + 2) };
const body = eol + 2 + len;
if (b.length < body + 2) return null;
return { reply: { type: 'bulk', value: b.subarray(eol + 2, body) }, rest: b.subarray(body + 2) };
```

服务器发来 `$abc\r\n`（长度非数字）时 `len = NaN`、`body = NaN`：
- `b.length < NaN` 恒为 false，完整性检查被绕过；
- `b.subarray(body + 2)` 即 `subarray(NaN)`，ToIndex(NaN)=0，**返回整个缓冲区**。

于是 `feed()`（redis.js:80-89）中 `buf = one.rest` 永远指回同一帧，`for(;;)` 无限循环且 `replies` 数组无界增长——事件循环被同步卡死，进程不退出，**cluster.js 不会重启活着的 worker**（无 exit 事件），表现为整机静默不可用。负数长度（非 -1）同样造成流 de-sync。触发前提是 Redis 端损坏/被入侵，或明文 `redis://` 跨网被 MITM 注入——非默认可达，但后果是全进程 DoS。

**修复**：在读取 len 后校验 `if (!Number.isInteger(len) || len < -1) throw new Error('bad RESP bulk length')`，走既有的 destroy-on-garbage 路径（redis.js:253）。

### P1-2 localpg.js:163-178 — 查询超时既不取消查询也不回收连接，且连接池未启用 TCP keepalive，黑洞网络可长期钉死全部连接

```js
return Promise.race([
  pool.query(sql, params),
  new Promise((_, rej) => {
    timer = setTimeout(() => { ... rej(e); }, DB_TIMEOUT_MS);
    ...
```

JS 侧 15s 超时只是"不再等"，`pool.query` 仍在运行并占用池连接。恢复手段完全依赖：
1. 服务端 `statement_timeout`（poolConfig 已设，localpg.js:150）——只覆盖"服务器可达"的场景；
2. TCP 层报错——但 `poolConfig`（localpg.js:137-152）**未设置 `keepAlive`**，而 pg 驱动默认不启用（node_modules/pg/lib/connection.js:24 `this._keepAlive = config.keepAlive`，falsy 即不开，见 :48-49）。

网络黑洞（NAT/LB 静默丢弃、拔线）时连接可悬挂至 OS 级 TCP 重传超时（常达十几分钟以上），`max: 10` 的池被逐步钉死 → 后续请求全部落入 `connectionTimeoutMillis` 15s → 持续 504，直到 TCP 层最终报错才自愈。

**修复**：poolConfig 增加 `keepAlive: true, keepAliveInitialDelayMillis: 10000`；超时路径对可识别的连接执行 `pg_cancel_backend`（或改用 `pool.connect()` 拿到 client，超时后 `client.destroy()` 强制归还）。

---

## P2

### static.js

**P2-1 · static.js:240-245 — SPA 回退中压缩失败被误报为 404**
`.catch(() => error(404, 'not found'))` 兜住了回退链里的一切错误，包括 `cachedCompress` 的 zlib 失败：shell 明明存在却回 404。对比 server.js:711-715 对 og 压缩失败已有 identity 回退。建议：回退链内压缩失败时改发未压缩 shell。

**P2-2 · static.js:190-198 — stat → readFile TOCTOU**
```js
fsP.stat(r.file).then(st => { ... return fsP.readFile(r.file)... })
```
两步之间文件变更时，ETag 用旧 `st.mtimeMs` 配新 `buf.length`，且 `cachedCompress` 的 key 用 `st.size`（static.js:87）——缓存键与实际字节短暂不一致。建议 `fsP.open` + `fstat` + 同一 fd 读取。

**P2-3 · static.js:149-154 — 畸形 q 值解析为 NaN 后按"可接受"处理**
```js
if (m) q = Number(m[1]);
...
if (q <= 0) { ok.delete(name); no.add(name); }
```
`q=1.2.3` 匹配 `[0-9.]+` 但 `Number` 得 NaN，`NaN <= 0` 为 false，token 进入 ok 集——与函数注释声称的"q=0 否决"目标相悖。应校验 `Number.isFinite(q) && q >= 0`，否则忽略该 token。

**P2-4 · static.js:190-192 — 无 Range 支持、整文件读入内存**
任何非 304 命中都 `readFile` 全量进内存，无 `Range: bytes=` 处理；对大体积静态资源（未来）会造成内存尖峰与带宽浪费。304 + 压缩缓存已覆盖主要热点，属升级机会。

**P2-5 · static.js:66-68 — 包含检查依赖调用方传入"已规范化"的 publicDir**
```js
if (resolved !== publicDir && !resolved.startsWith(publicDir + path.sep)) return { code: 403 };
```
纯字符串前缀比较：若调用方传入带尾分隔符或正斜杠的目录（如 `D:/beadify/public/`），全站 403。当前 server.js:30 传 `path.join(__dirname, 'public')` 恰好安全，属潜在陷阱。建议函数内先 `publicDir = path.resolve(publicDir)`。

### redis.js

**P2-6 · redis.js:47-90 — 解析器待处理缓冲无上限**
`buf = Buffer.concat([buf, chunk])` 持续累积，畸形流（如无尽 `+` 无 CRLF）会无界增长直至 OOM。与 P1-1 同前提（恶意/损坏服务器），修复时应一并设 maxBuffer（如 1MB）超限即 destroy。

**P2-7 · redis.js:262-265, 276-277, 289-297 — AUTH 失败静默无限重连，无日志**
密码错误时 handshake reject → `socket.destroy()` → close → backoff 重连，永远循环且不打印任何信息，误配置只能靠 `/api/health` 的 `state()` 间接发现。建议对 `-WRONGPASS`/`-NOAUTH` 类错误 `console.error` 一次（按 backoff 周期去重）。

**P2-8 · redis.js:224-225 — rediss:// 下握手执行两次**
```js
s.on('connect', () => { clearTimeout(connectTimer); this._handshake(); });
s.on('secureConnect', () => { clearTimeout(connectTimer); this._handshake(); });
```
实证（独立 Node 探针）：TLSSocket 先 emit `connect`（TCP 层）再 emit `secureConnect`（握手后），两个 handler 都调用 `_handshake()` → AUTH/SELECT 被写 2 次，且 entry1 settle 后的 flush 循环会对 entry2 再 `_write` 一次（共 3 次）。因 RESP FIFO slot 顺序仍成立而侥幸功能正确，但属未预期行为。建议 `secure ? s.once('secureConnect', ...) : s.once('connect', ...)`。

### sqlite.js / localpg.js

**P2-9 · sqlite.js:171-173, 198-202 — 同步执行 + busy_timeout=10s 可把 worker 事件循环阻塞至 10 秒**
```js
db.exec('PRAGMA busy_timeout = 10000');
...
return st.all(...params);
```
node:sqlite 全同步：`CLUSTER_WORKERS > 1` 时多 worker 并发写，WAL 单写者会让后来者同步等锁最长 10s，期间该 worker 所有请求（含静态、限流）停摆。建议 cluster 模式下把 busy_timeout 降到 1-2s，或写路径收敛到单 worker。

**P2-10 · sqlite.js:87,140 / localpg.js:87,123 — `limit()` 以 `Number()` 强转直接拼 SQL，无整数校验**
```js
+ (this._limit != null ? ' LIMIT ' + Number(this._limit) : '');
```
字符串 `'5x'` → NaN → ` LIMIT NaN` → 语法错误以泛化 `{error}` 返回。`Number` 输出必为数值/NaN 故无注入，但应 `Number.isInteger(n) && n >= 0` 校验后响亮失败。

**P2-11 · localpg.js:47-131 与 sqlite.js:44-148 — Builder 约 90 行近乎复制**
`select/insert/delete/eq/order/limit/single/maybeSingle/_colList/_buildSql` 两处平行维护（PGRST116 语义等修复已同步两遍）。建议抽公共基类，仅 `_param`/行输出/执行器分方言，消除漂移风险。

### ratelimit.js

**P2-12 · ratelimit.js:71-79 — sweep 定时器间隔在首个窗口时固定，后续更大窗口不生效**
```js
if (windowMs > sweepMs) sweepMs = windowMs;
if (sweepTimer) return;
sweepTimer = setInterval(..., Math.max(sweepMs / 2, 1000));
```
首个调用若来自 10min 读窗口，interval 固定 5min；后来 1h 写窗口只更新了 `sweepMs` 变量、不重建 timer，注释"sized to the largest window seen"不成立。有过期时访问兜底 + MEM_MAX_KEYS 上限，实际影响限于内存驻留时长。建议固定小间隔（如 60s）或窗口变大时重建 timer。

**P2-13 · ratelimit.js:49-66, 81-91 — 固定窗口边界突发 2×**
窗口交界（0:59 与 1:01）各满配额可瞬时通过 `2×limit`。固定窗口是既定设计，建议在注释/文档明示，或升级为滑动窗口/令牌桶。

### cluster.js

**P2-14 · cluster.js:46, 69-80 — crashStreak 只在"老死"时清零，健康运行不重置**
```js
if (Date.now() - forkedAt >= minUptimeMs) { crashStreak = 0; ... }
```
零星早夭（相互间隔很久）会累计 streak，使后续替换永久处于抬高的 backoff（封顶 15s），healthy worker 长跑无法将其归零。建议 worker `listening` 后延时重置，或按上次早夭时间衰减。

**P2-15 · cluster.js:49-58 — 无"fork 成功但从未 listening"的悬挂检测**
`listening` 只用于日志计数；卡死在启动阶段（不发 exit）的 worker 永占名额，primary 不查不重启。全部卡死即静默全站不可用。建议 fork 后 `minUptimeMs` 内未 listening 即 kill 并走 respawn。

**P2-16 · cluster.js:62-67, 91-110 — workers 为空时收到信号，退出路径不触发**
"all workers exited" 与 `proc.exitCode = 0` 只在 worker 的 exit 事件里设置；若 shutdown 时 `workers.size === 0`（如 crash-loop 等 respawn 期间收到 SIGTERM），清掉 respawn timers 后再无事件驱动，主进程靠事件循环自然退出、无日志无显式 exitCode。建议 shutdown 末尾补 `if (workers.size === 0) { log(...); proc.exitCode = 0; }`。

### ogimage.js / png.js

**P2-17 · ogimage.js:61-85 + png.js:43 — OG 渲染全同步跑在事件循环上，且珠缝像素逐点新建数组**
```js
else c = [Math.max(0, rgb[v][0] - 24), Math.max(0, rgb[v][1] - 22), Math.max(0, rgb[v][2] - 20)];
...
chunk('IDAT', zlib.deflateSync(rows, { level: 6 }))
```
每次未命中渲染 = 756k 像素循环 + 每个珠边缝像素分配新 3 元数组 + `deflateSync` ≈2.27MB。已由 server.js `OG_CACHE`（64 条/8MB）与读限流（300 次/10min/IP）缓解，但单 IP 300 个未命中 id 仍可累计造成数十秒事件循环阻塞。建议：`pal.map` 时预计算暗色 seam 表；中期把渲染移入 worker 线程。

**P2-18 · ogimage.js:47-52 — hexToRgb3 对非法颜色静默返回黑色**
`parseInt('zzz',16)` → NaN → `(NaN>>16)&255` = 0 → [0,0,0]，无告警。当前输入来自可信品牌表（brands.js `BYID[id]||BYID.mard` 兜底），作为工具函数建议非法 hex 直接抛错或回退 BG。

### pgrest.js

**P2-19 · pgrest.js:22-33 — splitTopLevel 不拒绝不平衡括号**
`depth` 允许为负：`a.eq.1)` 会把 `1)` 整体当作值传给 `(.+)` 绑定。参数化保证了不可注入，但畸形 cursor 不响亮失败而是产生怪异绑定值。建议 `if (depth < 0) throw`。

---

## 做得好的地方（简要）

- static.js `resolvePublic`：decode 失败/NUL/规范化后严格前缀（含 `path.sep`）三重防护，路径遍历面覆盖扎实（8.3 短名/大小写场景在当前构造下均落入 403/404 安全侧）。
- pgrest.js `ident` 白名单门控 + 值全参数化，SQL 注入面干净；sqlite.js:156-161 拒绝 DB 落在 public/ 内防下载，是少见的主动防御。
- ratelimit.js 的 EVAL 原子窗口（INCR+PEXPIRE 合一、TTL=-1 自愈历史永久封禁）与 redis.js 的"已写命令不重发"语义（防 INCR 双计）设计严谨。
- redis.js:140 `p.catch(() => {})` 正确处理了早 rejection 的 unhandledRejection 崩溃面。

## 结论

无 P0。两条 P1 分别是 RESP 解析器对畸形 bulk 长度的死循环（redis.js:62-68）与 pg 超时不回收连接且无 TCP keepalive（localpg.js:163-178）；其余为健壮性/性能/可维护性改进。整体代码质量高：注释翔实、防御性设计普遍，问题集中在协议解析边界与资源回收策略。
