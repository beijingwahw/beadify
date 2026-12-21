# 测试质量审计报告（11-tests-a）

- 对象：D:\beadify\test 下 12 个测试文件（只读审计，未修改任何文件、未运行测试）
- 运行方式背景（影响分级）：`package.json` 的 `test` = `node test/run.js`；`test/run.js:12` 在**同一进程内顺序 require 全部套件**，单文件超时 120s。进程内全局状态与端口残留具有跨套件影响。
- 分级：P0=严重（测试无效/错误信心）；P1=重要缺口；P2=改进建议。

## 覆盖清单

| 文件 | 总行数 | 实际读取行范围 |
|---|---|---|
| test/server.test.js | 419 | 1–419（全文） |
| test/p3-ui.test.js | 403 | 1–403（全文） |
| test/sqlite.test.js | 358 | 1–358（全文） |
| test/corebench.test.js | 315 | 1–315（全文） |
| test/p3-core.test.js | 304 | 1–304（全文） |
| test/localpg.test.js | 290 | 1–290（全文） |
| test/dbapi.test.js | 230 | 1–230（全文） |
| test/localdb.test.js | 230 | 1–230（全文） |
| test/redis.test.js | 222 | 1–222（全文） |
| test/p3-backend.test.js | 222 | 1–222（全文） |
| test/migrate.test.js | 218 | 1–218（全文） |
| test/cluster.test.js | 215 | 1–215（全文） |

交叉验证过的实现锚点：server.js:274 `validPatternData`、server.js:780 启动日志、lib/static.js:252 导出、lib/localpg.js:202 导出、lib/cluster.js:115 导出、lib/redis.js:328 导出、tools/migrate-supabase.js:188 导出、test/mock-redis.js:196、public/js/app*.js 全部被 p3-ui 引用的方法均存在。未发现"引用不存在 API"（维度④）类问题。

---

## P0（1 条）

### P0-1 corebench.test.js:131 — ramp 基准夹具 alpha 写入下标错误，基准测的是"3/4 像素透明的条纹图"，而非注释声称的完整色相渐变

- **位置**：`D:\beadify\test\corebench.test.js:131`（夹具构造 127–134；受影响断言 145–160）
- **问题**：`const i = (y * W + x) * 4` 中 `i` 已经是字节偏移，写 alpha 时却又乘了一次 4：`src[i * 4 + 3] = 255`。结果是：alpha=255 只落在"第 4p 个像素"上（p≤1023），即整幅 64×64 图只有约 1/4 像素（每 4 列 1 列）不透明，其余 3/4 像素 alpha 恒为 0（透明）。同文件其他夹具写法均正确（同文件 216–218 行 `src[i + 3] = 255`、113–120 行 `mk()` 的 `src[i*4+3]` 用的是像素下标），仅 ramp 错。
- **证据**：
  ```js
  // corebench.test.js:130-131
  const i = (y * W + x) * 4; src[i] = r; src[i + 1] = g; src[i + 2] = b; src[i * 4 + 3] = 255;
  ```
  受影响断言（159 行）：`assert.ok(ev4 <= elg * 0.98, '${name} K=${K}: v4 beats median-cut on dense palette ...')`，其中 name='ramp'；156–157 行注释 "measured: hue6 0.625x, ramp 0.942x of legacy" 表明阈值是在损坏后的夹具上标定的（0.942 vs 0.98 阈值余量仅 4%）。
- **后果**：`pickSubset` 只采样不透明像素（同套件 B7/p3-core.test.js:232 证实 alpha<128 为透明），"v4 多重启与中位切分在渐变内容上的对比"实际是在 1024 个采样点、系统性条纹分布上测得的；err() 指标（135–144 行）又把 3072 个透明像素的最近邻距离计入所有算法的分母。基准通过 ≠ 声称的性能结论在真实渐变图上成立——错误信心。
- **修复**：改为 `src[i + 3] = 255`，随后在真实（全不透明）ramp 上重测并重新标定 159 行阈值（以及 152 行 mustWin 等相关量测注释）。

---

## P1（3 条）

### P1-1 p3-core.test.js:163 — 恒真断言（永假不了），且 `yields` 计数器从未被递增

- **位置**：`D:\beadify\test\p3-core.test.js:163`
- **问题**：`assert.ok(yields === 0 || true, 'noop')` 对任何值都为真；158 行声明的 `let yields = 0` 在第一段 scanChunked 调用中从未被回调递增（第一段的 yield 回调是 `() => new Promise(r => setTimeout(r, 0))`，不碰 `yields`）。这是"永远通过的断言"的标准样例。真实覆盖由 166–168 行的 `y2` 计数补上，因此本条是死代码+死断言，而非覆盖缺失。
- **证据**：
  ```js
  // p3-core.test.js:158,163
  let yields = 0; const progress = [];
  ...
  assert.ok(yields === 0 || true, 'noop'); // (yields counted below in second run)
  ```
- **修复**：删除 163 行；或让第一段的 yield 回调 `async () => { yields++ }` 并断言 `yields === 3`（与 164 行 progress 次数一致），把死断言变成真覆盖。

### P1-2 migrate.test.js:198–215 — "schema.sql ↔ server.js 校验对等"测试从未引用 server.js，期望公式为手抄常量，server 侧漂移无法被该块检出

- **位置**：`D:\beadify\test\migrate.test.js:198–215`（声明 176–179）；对照实现 `server.js:274–279`
- **问题**：注释宣称 "The length laws must equal validPatternData() in server.js at EVERY grid size, not just the caps"，但 `expect(cells)` 是硬编码复写（`v1: 4 * Math.ceil(cells / 3)`、`v2: 3 + 4 * Math.ceil((cells * 2) / 3)`），整个块只读取 schema.sql（182 行）并与其比对，从不 import/spawn server.js 的 `validPatternData`。若 server.js 公式改动（例如 ceil→round），此"对等"测试依然绿色，而注释承诺的跨侧对等已破——典型的错误信心。现存的真正跨侧覆盖只有 server.test.js:164–183 在 2×2 一个尺寸上的几种形状。
- **证据**：
  ```js
  // migrate.test.js:203-206
  const expect = cells => ({
    v1: 4 * Math.ceil(cells / 3),            // validPatternData, v1
    v2: 3 + 4 * Math.ceil((cells * 2) / 3),  // validPatternData, v2
  });
  ```
- **修复**：让该块直接获取 server.js 的判定结果：导出 `validPatternData`（或经 `/api/patterns` 探针）对 shapes 全扫生成期望长度，再与 schema.sql 系数推导值比对；两处公式只留一份真相。

### P1-3 localdb.test.js:121–228 — 全局 indexedDB/localStorage 替换无 try/finally 保护，任一断言失败会把 mock 泄漏给同进程后续所有套件

- **位置**：`D:\beadify\test\localdb.test.js:121,124–125,227–228`；对照 `test/run.js:12`（同进程顺序 require 所有套件）
- **问题**：模块体直接替换 `global.indexedDB`/`global.localStorage`，恢复代码（228 行 `global.indexedDB = prevIDB; global.localStorage = prevLS;`）在异步 IIFE 的正常路径末尾，**不在 finally 中**。中途任一断言抛出（例如 197 行 FB_MAX 断言失败）即跳过恢复；由于 run.js 单进程顺序执行且失败后继续跑后续文件，泄漏的 mock 会影响之后所有依赖这两个全局的套件（p3-ui.test.js:22 的 `prevLS` 会捕获到泄漏值并在结尾再次"恢复"成泄漏值）。同项目其余套件都做对了：p3-ui.test.js:397–402、p3-core.test.js:269–300 均为 finally 恢复。
- **证据**：
  ```js
  // localdb.test.js:124-125
  global.indexedDB = createMockIDB(databases);
  global.localStorage = createMockLS();
  // ...约 100 行无 try/finally 包裹的断言...
  // localdb.test.js:228
  global.indexedDB = prevIDB; global.localStorage = prevLS;
  ```
- **修复**：把 121 行之后的主体包进 `try { ... } finally { global.indexedDB = prevIDB; global.localStorage = prevLS; }`。

---

## P2（21 条）

### 断言强度 / 宽松匹配

1. **server.test.js:137–139,148–150 — 目录穿越断言接受多种结果**。`assert.ok(r.status === 403 || r.status === 404, ...)`、`r.status === 403 || r.status === 404 || /<title>Beadify/.test(r.body)`。安全属性（不泄漏文件内容）其实可以更强：对 SPA-shell 分支补充 `assert.ok(!share.body.includes(...server.js 特征串...))` 之类的负向体断言，防止"回退 shell"与"误放行"不可区分。
2. **p3-ui.test.js:388 — 失败 toast 匹配二选一**。`assert.ok(c.toasts.some(t => t.includes('导出失败') || t.includes('图片导出失败')), ...)`——两段文案任一命中即过；建议锁定单一文案常量（与实现共享）避免双语文案漂移静默通过。
3. **redis.test.js:93 — 错误 AUTH 的拒绝原因宽匹配**。`assert.rejects(..., /timeout|password/i, 'bad AUTH never completes')`：超时与密码错误都算过，无法区分"正确报错"与"仅仅超时"。建议拆成确定性握手失败路径的单独断言。

### 覆盖缺口（维度②）

4. **localdb.test.js:40–55 — mock IDB 从不触发错误/中止路径**。`makeTx` 声明了 `onerror/onabort`（41 行），`op()` 捕获异常只走 `rq.onerror`（50 行），事务级 onerror/onabort、open 失败（onerror/onblocked）从未被模拟——localdb.js 的错误处理分支完全无覆盖。
5. **migrate.test.js:150–171 — runMigration 只测了源端 HTTP 失败**。目标端（pg）在 INSERT 中途抛错、`ensureSchema` 抛错的路径没有用例（`makeMockTarget` 的 query 从不 reject）；另 `pages` 数组被所有 `freshFetch()` 共享（101–110 行，内容不可变所以目前安全），未来一旦有场景改动 pages 会跨场景串扰。
6. **sqlite.test.js（整体）— Builder 无 update()**（lib/sqlite.js:3 表面仅 insert/select/delete），故无缺口；但 SQLITE_BUSY/写锁冲突路径仅有只读并发一笔（224 行 out-of-band DELETE），真正"写写冲突返回 {error}"未覆盖。

### 可靠性 / 隔离（维度③）

7. **server.test.js:240–258 — 限流计数与文件前文逐请求耦合**。`// the 2 DELETEs above already counted`、`// the 10 POSTs above already counted`、循环标签 `'delete bucket ' + (i + 3)`：在文件前部增删任一 POST/DELETE 都会让 429 提前/推迟出现，失败信息（如 "11th write ... got 400"）很难定位。建议改为"循环打满直到 429"的鲁棒写法或用独立子进程/独立端口隔离每个限流用例。
8. **sqlite.test.js:331–341 — health 计数器等值断言硬耦合请求序列**。`assert.strictEqual(h.cache.hits, 7 + zstdHits, ...)`、`misses === 4`、`entries === 1`：同上，序列微调即碎。注释已自文档化，但建议改为一阶断言（misses ≥ 4、entries 与已删/存活模式一致）或独立服务实例。
9. **p3-backend.test.js:124–132 — `health.enc.entries === 48` 魔数**。等值依赖同一 server 实例此前每一次压缩请求（3 个热资源变体 + 60 个 og 变体按优先级逐出后剩 45）：在其上方插入任何压缩请求都会破坏 48。建议断言 `og < entries && entries <= 上限` 这类形状断言。
10. **dbapi.test.js:23 + cluster.test.js:140 — 两个套件都用 3987 端口拉起真实 server**。run.js 顺序执行 + cluster.test.js:196 的 `portFree` 等待使当下无冲突；但 cluster 失败路径的 worker 回收依赖日志正则（cluster.test.js:202 `/worker (\d+) listening/g`，与 lib/cluster.js:57 日志格式强耦合），一旦日志改版，残留 worker 占住 3987，dbapi 会以 `server exited early` 神秘失败。建议给两文件分配不同端口。
11. **localpg.test.js:234–239 — SIGTERM 优雅退出断言未做 Windows 适配**。`assert.strictEqual(code, 0, 'SIGTERM exits 0 ...')`：Windows 下 `kill('SIGTERM')` 是硬终止（code 1/null），cluster.test.js:193–195 已显式接受 `[0,1,null]`，此处没有——在本仓库的 Windows 开发机上一旦配置了 *test* DATABASE_URL，integration 段必挂。
12. **cluster.test.js:121–133 — 监督器退避时序余量 25–35ms**。`await sleep(15)` 断言 40ms 退避未到、`await sleep(45)` 断言 80ms 退避未到：CI 高负载下事件循环抖动可让"尚未重生"检查翻转。建议放大倍率（≥2x）或注入伪时钟。
13. **redis.test.js:82–88 — keepalive 计数含握手 PING，窗口 250ms**。`pings >= 3` 把握手算进去（注释已承认），60ms 周期 + 250ms 等待在慢机上是墙钟敏感断言。
14. **p3-ui.test.js:154,162 — 取消类断言用固定睡眠做"负向验证"**。`await new Promise(r => setTimeout(r, 40))` 后断言 `inserts === before`：若孤儿分块在 40ms 窗口之后才触发，断言已执行完毕 → 慢机下**假通过**（漏检）。建议以更长窗口或直接检查 token/定时器状态替代纯时间窗。
15. **sqlite.test.js:222–347 — admin 连接只在 happy path 关闭**。`admin = new DatabaseSync(file)`（222）与 `admin.close()`（343）之间任何断言抛出都会跳过 close；finally 的 `rmDb`（346）在 Windows 上对被占句柄的 `-wal/-shm` 删除会静默失败（force+catch），残留临时库文件。把 `admin.close()` 放进 finally。
16. **p3-backend.test.js:157–162 — D1 `db.closeDbs()` 把 ../db 单例闩死到进程结束**。run.js 单进程下，任何按字母序排在 p3-backend 之后、未来新增的进程内 `require('../db')` 套件都会拿到"永久关闭"的实例。今天无害（全仓只有此文件进程内 require ../db），属于给未来埋雷，建议挪到独立子进程或测试后显式复位闩。

### Mock 保真 / 误报风险（维度⑤）

17. **dbapi.test.js:59–67 — mock 的 keyset or-过滤是正则近似**。`orq.match(/created_at\.lt\.([^,)]+)/)` 等三段正则是对 PostgREST or 语义的手工近似：server.js 若调整 or 表达式的操作数形状/顺序，mock 可能静默错滤，分页断言给出误导性结果。现有的形状检查只有 `orSeen >= 1`（179–180）。建议对 or 表达式做结构化解析断言（而非仅计数）。
18. **dbapi.test.js:166 — 注释算术错误**。`'first page capped at 60 (61 seeded + 1 saved = 62 rows)'`：实际 60 seeded + 1 saved = 61 行，第二页应为 1 行（断言本身 `>0` 不受影响）。注释漂移会误导维护者。
19. **migrate.test.js / dbapi.test.js（mock 目标端）— mock 永不模拟延迟/乱序**：所有 mock 应答零延迟。凡涉及超时/竞态的真实属性（如 runMigration 的分页中断、API 缓存与 DB 不一致窗口）在零延迟 mock 下天然不可复现。属结构性局限，建议对关键路径补一条带延迟 mock 的用例。

### 结构 / 升级机会（维度⑥）

20. **跨文件重复的 startServer/raw 请求助手与不一致超时**：server.test.js:37–49（5s）、sqlite.test.js:145–158（5s）、localpg.test.js:97–110（5s）、dbapi.test.js:83–100（5s）、p3-backend.test.js:23–35（8s）；`rawRequest/rawSocket/rawGet` 三份近似实现（server.test.js:11–35、sqlite.test.js:162–172）。建议抽 test/helpers.js 统一超时与端口分配，顺带解决第 10 条端口冲突。
21. **server.test.js:54 / localpg.test.js:102 — 环境清理不一致（SQLITE_PATH 未删）**。server.test.js 删 SUPABASE_*/DATABASE_URL 但不删 SQLITE_PATH；localpg 删 SUPABASE_* 也不删 SQLITE_PATH。本机若导出过 SQLITE_PATH，"db off → 503"用例会以困惑的方式失败（后端变成 sqlite）。sqlite.test.js:148–150 是标杆做法（显式设置 + 全删）。

### 其他小项

22. **p3-core.test.js:123 — 断言消息笔误**：`'linearToLab matches rgbToRgb channel ${i}'` 应为 rgbToLab。纯文案，但失败时会误导排查方向。

---

## 统计

- **P0：1**（corebench.test.js:131 ramp 夹具 alpha 下标错误）
- **P1：3**（p3-core 恒真断言；migrate 伪"对等"测试；localdb 无 finally 的全局泄漏）
- **P2：22**（如上编号 1–22）

总体评价：该测试集整体质量显著高于平均（原始 socket 字节级断言、协议级 mock-redis、确定性随机种子、逐字节解码等值断言、Windows 分支感知等），未发现引用不存在 API 的失同步问题；主要风险集中在"基准夹具构造 bug""注释承诺与实际覆盖不符""同进程共享运行器下的失败路径隔离"三类。
