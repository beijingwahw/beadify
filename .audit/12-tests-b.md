# 测试质量审计报告（12-tests-b）

- 对象：D:\beadify\test 下指定的 29 个测试文件（只读审计，未修改任何项目文件、未运行测试）
- 方法：逐行阅读全部 29 个文件至最后一行；对断言涉及的实现锚点做了交叉验证（public/js/app.js、app-assembly.js、app-shopping.js、app-export.js、app-cloud.js、compareimage.js、shoppingimage.js、worker.js、pipeline.js、brands.js、advisor.js、renderer.js 侧常量、lib/ogimage.js、tools/backup-sqlite.js、tools/smoke.js 等均存在且匹配）
- 日期：2026-11-05

## 覆盖清单

| 文件 | 总行数 | 实际读取行范围 |
|---|---|---|
| worker-supervise.test.js | 202 | 1–202 |
| mock-redis.js | 196 | 1–196 |
| compare-image.test.js | 176 | 1–176 |
| xref.test.js | 167 | 1–167 |
| appearance.test.js | 167 | 1–167 |
| mix.test.js | 165 | 1–165 |
| shopping-image.test.js | 161 | 1–161 |
| pipeline.test.js | 157 | 1–157 |
| assembly-race.test.js | 150 | 1–150 |
| worker.test.js | 139 | 1–139 |
| og.test.js | 139 | 1–139 |
| assets.test.js | 138 | 1–138 |
| colormath.test.js | 137 | 1–137 |
| preheat.test.js | 135 | 1–135 |
| cloud.test.js | 135 | 1–135 |
| legend.test.js | 134 | 1–134 |
| pdf.test.js | 131 | 1–131 |
| print-wait.test.js | 124 | 1–124 |
| resample.test.js | 103 | 1–103 |
| gallery-race.test.js | 102 | 1–102 |
| galhint.test.js | 97 | 1–97 |
| advisor.test.js | 95 | 1–95 |
| rotate.test.js | 87 | 1–87 |
| backup.test.js | 83 | 1–83 |
| fonts.test.js | 82 | 1–82 |
| export-scale.test.js | 79 | 1–79 |
| brands.test.js | 56 | 1–56 |
| version.test.js | 47 | 1–47 |
| run.js | 38 | 1–38 |

范围说明：test/ 目录实际含 42 个测试相关文件，本清单外的 13 个（cluster / corebench / dbapi / localdb / localpg / migrate / p3-backend / p3-core / p3-render / p3-ui / redis / server / sqlite）不在本次审计范围内。mock-redis.js 的消费者是范围外的 redis.test.js 与 cluster.test.js（已 grep 证实），因此 mock-redis 本身不是死代码；其 RESP2 实现质量（`EVAL` 仅模拟限流脚本报文、`hold()/release()` 停答语义）需由那两个文件的审计另行评价。

## 总体评价

这是一套显著高于平均水准的测试：oracle 固定值（Sharma 2005 数据集、colour-science 参考网格）、性质对拍（matcher vs 暴力解、worker 协议 jobId/tok 门）、几何不变量（绘制序不遮字、列优先流式、面积上限）均落到实处；多个套件以注释固化了回归背景。与实现的同步性抽查全部通过（watchdog 6000ms / `_workerFails=99` / tok 门在 app.js:293-300；守卫 toast「请稍候」在 app-assembly.js:12 与 app-shopping.js:12；布局常量 ROW_H=22、ROWS_PER_COL=40/34、SRC_MAX=120、#5eb887/#f5a623 与 compareimage.js/shoppingimage.js 逐一吻合；ogimage 1200×630 与 advisor `scoreOf=100-7·mean` 吻合）。未发现任何「永远通过」的空测试，故无 P0。主要风险集中在共享进程下的全局卫生（失败路径泄漏）与个别已声明契约的覆盖缺口。

---

## P0（严重 / 测试无效）

无。全部 29 个文件均含针对真实实现的强断言；未发现恒真断言、缺断言的测试体或与实现脱节到失效的套件。

## P1（重要缺口）

### P1-1 失败路径的全局替换无 try/finally —— 单点失败可级联成后续套件超时（可靠性）
- `cloud.test.js:60-135`：async IIFE 内替换 `global.fetch`/`global.localStorage`（:65、:75、:101 `global.fetch = hangFetch`），恢复只在成功路径末尾 :133 `global.fetch = prevFetch`，无 try/finally。任一断言失败（如 :107 `stalled call rejects`）即把「永不 resolve 的 hangFetch」泄漏给之后所有套件：gallery-race、og（spawn 服务器后用真 fetch）将挂到 run.js 的 120s 看门狗，把一个真实回归放大成一串无关超时失败。gallery-race.test.js:8 的头注（"a leaked parking stub hangs them"）证明团队已知此类危害，但 cloud 套件未按自身标准防护。
- 同类：`galhint.test.js:94-95`（恢复在函数体末尾，不在 finally；断言失败则泄漏假 fetch/localStorage/document/location）；`export-scale.test.js:77-78`（同模式，泄漏 Mock2D 的 document）。
- 对照组证明这是疏漏而非约定：worker-supervise:194-201、assembly-race:142-149、print-wait:112-123、gallery-race:97-101 全部用 finally 恢复。
- 修复建议：三个套件主体包 try/finally；或升级 run.js 为每文件子进程执行（见 P2-4）。

### P1-2 print-wait 只证明「revoke 被推迟」，从不证明「revoke 最终发生」；并泄漏真实 10s 定时器（覆盖缺口+可靠性）
- `print-wait.test.js:59`、`:65` 两次断言 `revoked === 0`；实现 `app-export.js:137` 是 `setTimeout(()=>URL.revokeObjectURL(imgUrl),10000)`（blob 泄漏防护，注释 :88 明言 "the blob is still revoked either way" 是本修复的卖点之一）。该 10s 回调零覆盖：回归成 `setTimeout` 被删/异常早退，测试仍全绿。
- 且 print-wait 未像 worker-supervise 那样捕获 setTimeout（worker-supervise.test.js:37-42 有现成模式），于是 exportPrint 在共享测试进程里留下一个真实 10s 活定时器（对后续套件的捕获式定时器注册表无污染，属侥幸而非设计）。
- 修复建议：套用 worker-supervise 的 captured-timer 基建，`handlers.load()` → 触发 print → 手动 fire 10s 定时器 → `assert.strictEqual(revoked, 1)`；顺带覆盖 :147 iframe 分支的 1s revoke。

### P1-3 「worker 与同步 fallback 逐位一致」是实现的明文契约，却无任何对拍测试（覆盖缺口/与实现不同步风险）
- `worker.js:16`："main-thread ctx, so worker and sync-fallback match bit-for-bit"；`worker.js:3`："single source of truth, also used by the main-thread sync fallback"。worker.test.js 与 pipeline.test.js 各自独立验证了两条路径的正确性，但没有任何断言比较两者输出（同输入下 `worker done.result` vs `P.process(...).result` 逐元素相等）。
- 现有最近似的只有弱 spot-check：`worker.test.js:121-123` 对 scanDone 结果仅断言 `results[0].cols===16` 与 `Number.isFinite(score)`；`worker.test.js:48` 只验证索引落在调色板范围内。若 worker 侧 someday 引入独立拷贝的匹配代码（正是注释担保不会发生的事），测试无感知。
- 修复建议：在 worker.test.js 增加 2-3 个 fixture（含 maxColors、stock 替换、metric 路径），断言 `Array.from(done.result)` 与直接调 `Pipeline.process` 的 result deepStrictEqual，锁定「single source of truth」声明。

## P2（改进建议）

### P2-1 worker.test.js 替换全局且从不恢复（隔离/卫生）
- `worker.test.js:16-18`：`global.performance = ...`、`global.postMessage = ...`、`global.self = global`，无保存无恢复。字母序下它几乎排最尾（其后仅 xref，不受影响），当前无害；但任何新增排在其后的套件会继承假 postMessage/self。修复：按仓库惯例保存-恢复。

### P2-2 og.test.js 固定端口 + 永久突变父进程 env（可靠性/隔离）
- `og.test.js:83`：`const PORT = 3998` 硬编码——并行 CI 作业或残留进程占用即启动失败（5s 超时后 reject，fail loudly 但信息是 "server start timeout"）。修复：PORT=0 由 server 输出实际端口，或启动失败时识别 EADDRINUSE。
- `og.test.js:98`：`delete process.env.SUPABASE_URL; ... delete process.env.DATABASE_URL` 永久改父进程 env。已核实后续套件当前不受影响（server.test.js:54 自行删除、sqlite.test.js:150 自建 env、dbapi.test.js:88-90 显式传 env），但这是顺序耦合的侥幸。修复：在 spawn 的 env 参数里做删除，勿动父进程。

### P2-3 legend/compare-image/shopping-image 替换 global.window/document 后从不恢复（隔离）
- `legend.test.js:63-64`、`compare-image.test.js:77-78`、`shopping-image.test.js:67-68`：`global.window = { devicePixelRatio: 1 }` / `global.document = { createElement: ... }` 无恢复。Node 无真实 window，实际无害；但 print-wait:113 的 `prevWin` 会捕获到 legend 泄漏的 stub 并「恢复」成它，后续所有 prevX 链路继承 stub——套件间通过字母序隐式耦合。修复：统一保存-恢复（export-scale.test.js:11 已示范 `hadWindow/hadDocument` 模式，但见 P1-1 其缺 finally）。

### P2-4 run.js 看门狗只护「导出 promise」的套件；同步套件挂死无法自愈（可靠性/升级机会）
- `run.js:13-18`：`if (m && typeof m.then === 'function')` 才有 120s 超时。xref/brands/colormath/advisor/rotate/assets/fonts/version 等 8 个套件在 require 时同步执行，一旦实现引入死循环，看门狗（本身是 setTimeout）永不触发，CI 无限挂起。version/backup/preheat 内部用带 timeout 的 spawnSync 自保（backup.test.js:38 注释明确记载此坑），纯同步套件无此保护。这是单进程 runner 的固有限制。
- 附带：竞速超时的定时器在文件成功后不清除（无害，:37 `process.exit` 兜底）。
- 修复建议（升级机会）：每文件 spawn 子进程执行（同时根治 P1-1/P2-1/P2-2/P2-3 的整个卫生类别），run.js 只按退出码汇总。

### P2-5 worker.test.js 用轮询等异步 scan，预算任意（可靠性）
- `worker.test.js:108-116`：`waitScanDone` 轮询 200×5ms（上限 1s）、`settle` 100×5ms（0.5s）。scan 每配置一个 macrotask（worker.js:50-53），正常远低于 1s，但慢 CI 上 `scanDone` 迟到会被当成断言失败（fail loudly，属偶发 flake）。修复：改为确定性地 drain 微任务/宏任务队列（固定次数 `await new Promise(r=>setTimeout(r,0))`），或轮询预算至少 10s 且与配置数成比例。

### P2-6 pdf.test.js 默认 CompressionStream 路径仅断言文件头（断言强度）
- `pdf.test.js:109-113`：默认 deflate 构建只查 `%PDF-1.4` 前缀。压缩（:42-94）与无压缩（:96-107）路径有完整解析校验，第三条路径（浏览器实际默认走的 CompressionStream）无页数/xref/内容校验。修复：对 dflt 复用 streamText+xref 校验（至少页数与 /Count）。

### P2-7 backup.test.js 文件名正则比工具可产出的更窄（与实现不同步，低概率误报）
- `backup.test.js:45`：`/^beadify-\d{8}-\d{6}-\d{3}\.db$/`；而 `tools/backup-sqlite.js:46` 的 `BACKUP_RE` 允许 `(-\d)?` 后缀，:64-77 在同毫秒碰撞时会生成 `beadify-...-1.db` 重试。测试靠 `sleep(5)`（:55、:62）压低碰撞概率，但 Windows 上 Date.now 粒度可 >5ms；一旦碰撞，工具行为正确而测试 :45 正则误报失败。修复：测试正则补 `(-\d)?`，与工具对齐。

### P2-8 assets.test.js 的 import 图遍历不识别动态 import()（误报风险/前瞻）
- `assets.test.js:38`：正则 `(?:\bfrom\s*|\bimport\s*)(['"])(\.[^'"]+\.js)\1` 只匹配静态 import/export-from 与副作用 import。`import('./x.js')`（括号紧跟）不匹配——未来引入动态加载的模块会被 :52-55 误判「exists but NOT reachable」而假失败，或其依赖漏走造成假信心。当前代码无动态 import（实测图可达），属前瞻性风险。修复：正则补 `import\s*\(` 分支。

### P2-9 几何套件的字体度量是自洽 mock，不能代表真实字体（误报风险，固有限制）
- `legend.test.js:21-31`、`compare-image.test.js:20-31`、`shopping-image.test.js:19-30`：Mock2D.measureText 与断言 bbox 共用同一 `textWidth`（CJK=1em、其他=0.62em）。这使几何检查精确，但「文字不越界/不互相遮挡」只在该字体模型下成立；painter 若在真实字体更宽时仍正确依赖 measureText 则不变量保持（测试验证的正是「测量驱动布局」这一逻辑），然而 mock 无法暴露「真实字体与模型差异 + painter 硬编码宽度」的组合。三文件头注已如实声明此设计。升级机会：偶发跑一次真实浏览器 golden-image 比对（如 playwright 截图 diff）作为补充门。

### P2-10 杂项（断言强度/风格）
- `compare-image.test.js:150`：`assert.strictEqual(new Set(srcX).size >= 2, true, ...)` —— 把布尔比较包进 strictEqual，直接 `assert.ok(...)` 更清晰（不影响有效性）。
- `worker.test.js:48`：对 done.result 只验证索引范围；与 P1-3 同源，可在对拍测试中一并覆盖。
- `xref.test.js:117`：严格对 dE<20 的上界较松（头注已声明是「损坏可检出」的 sanity 界而非精度界），可接受，仅记录。

---

## 统计

- **P0：0**
- **P1：3**（P1-1 全局泄漏无 finally；P1-2 延迟 revoke 零覆盖；P1-3 worker↔sync bit-for-bit 契约无对拍）
- **P2：10**（P2-1 … P2-10 如上）
