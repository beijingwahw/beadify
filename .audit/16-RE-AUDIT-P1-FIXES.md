# 第二轮复审 P1 修复矩阵（15-RE-AUDIT.md · 13 条全量落地）

> **状态（2026-11-06）**：15-RE-AUDIT 报告的 **P1×13 已全部修复并验证**，逐条矩阵见下。
> 门禁：`npm run lint` 0 错 0 警；**全量 47 测试套件 + smoke 全绿**（子进程运行器，含本轮新增
> `test/ct-quota.test.js` 与 7 个既有套件的回归扩展）；版本哈希已 bump（`js/app.js ?v=3670c584`、
> `sw.js CACHE beadify-45d31a1f`，version.test 自洽校验通过）；golden 门在无 playwright 环境
> 按设计自跳过（本轮未触碰 renderer/pipeline 像素路径）。P2×93 维持原报告待办，不在本轮范围。

## 修复矩阵

| # | 文件:位置 | 修复 | 回归验证 |
|---|---|---|---|
| P1-1 | server.js `apiPatterns` POST 分支 | Content-Type 门禁（零成本、无状态）提到 `rateLimit('w:'+ip)` **之前**：跨站 no-cors text/plain 垃圾 POST 不再消耗受害者写配额（旧序可被恶意页面烧光 10 次/时令本人保存 429 一小时）；与同文件 405/读配额的顺序纪律对齐 | 新套件 `test/ct-quota.test.js`：12×text/plain 全 400 后，合法 JSON POST 仍被限流放行（503=db-off，非 429） |
| P1-2 | lib/static.js catch 分支 | `ENOTDIR`（POSIX「文件下的路径」）并入 ENOENT 分流：按有无 extname 走 404/serveShell，不再落 500 刷错误日志；两平台行为一致 | static.test.js：`/big.txt/x` → 200 shell 字节；`/big.txt/x.png` → 404 |
| P1-3 | public/js/app.js `clearImage` | 补齐对称失效：`jobId++`（杀 worker done 门）+ `clearTimeout(_genTimer)`（杀 watchdog）+ `_pendingJob=null`（杀 respawn 再派发）+ `_genSeq++`（杀双 rAF 排队中的 dispatch）——迟到的结果不再「复活」已删图片 | ui-app.test.js：jobId/pendingJob/seq 三断言 + watchdog 计时器行为级不触发 |
| P1-4 | public/js/app.js `generate`→`_dispatchGenerate` | showLoader 提到重采样**之前** + 双 rAF 让 loader 先绘制一帧（首帧反馈），重采样/派发移入 `_dispatchGenerate`；`_genSeq` 序号防排队窗口内的 clear/restore 复活；无 rAF 环境（Node 测试）内联执行保持同步契约 | worker-dispatch.test.js 新块：rAF 排队期零派发、loader 先于派发、clear 后 flush 零派发；原 copy-once+transfer 断言不变 |
| P1-5 | app-editor.js `_applySnapshot` 末尾 + app-cloud.js `restoreState` 末尾 | 两处补 `this._resultPalTok=this._palTok` 盖章：undo/恢复存档后的合法导出不再被「调色板已切换」误拦（此前仅 applyResult 链盖章，恢复路径 _resultPalTok 停留在上一结果） | ui-app.test.js（_applySnapshot 盖章）+ p3-ui.test.js A10 块（restoreState 盖章 + pendingJob/seq 失效） |
| P1-6 | public/js/pdfwriter.js `legendOps` | 色板 swatch 改 `q <hex> rg … re f + 0.75 RG 0.5 w … re S Q`（q/Q 隔离 + 浅灰描边）；文字 op 前置 `0.15 0.15 0.15 rg` 复位填充色——白色/奶油色珠的「编号×数量」在白纸上恢复可读，色块自身有轮廓 | pdf.test.js：文字 op 自带深色填充的正则断言 + swatch fill+stroke+q/Q 断言 |
| P1-7 | public/js/app-stock.js | 根治：`stockMapFor` 改纯读（返回现有 map 或空桩，**不再创建、不再标脏**），写路径（bumpStock/stockBulkSet/applyStockImport/change 处理器）改用新增 `stockMapEdit`（创建+标脏）；`loadStockProfile` 在 `saveStockData()` 前显式清空 `_stockDirtyBrands`——「覆盖当前库存」确认为真正的全量替换（旧码 renderStockGrid 无条件标脏使合并分支永驻，档案中未编辑品牌被旧值顶掉） | stock-ui.test.js 新块：渲染/读取零标脏、读桩不创建品牌、编辑仍标脏、载入档案后两品牌全量落盘 |
| P1-8 | app-editor.js `openReplace`/`doReplace` + app.js `_refreshResultOverlays` | 入口陈旧索引防护：`PAL[fromIdx]`/`P[from]`/`P[toIdx]` 不存在即关对话框+提示（旧码越界 TypeError、界内则静默替换语义错色并持久化）；`_refreshResultOverlays` 纳入 replaceOverlay（undo 先于 overlay 门执行，快照换调色板时关闭而非裸奔） | ui-app.test.js 新块：合法开启/陈旧关闭（openReplace OOB）、陈旧 commit 零重映射+提示、合法 commit 照常 |
| P1-9 | schema.sql 尾部 + 头注 + server.js 注释 | 幂等一次性回填 `UPDATE patterns SET del_token='sha256:'‖encode(digest(del_token,'sha256'),'hex') WHERE del_token IS NOT NULL AND del_token NOT LIKE 'sha256:%'`（Supabase 自带 pgcrypto；token 为 UUID 纯 ASCII，text/bytea 哈希一致）；头注改为表内全量哈希的真实不变量；server.js 明示明文比对为过渡性兜底死代码 | migrate.test.js：回填 UPDATE 精确形状 + WHERE 守卫断言（防二次哈希毁掉已哈希行的删除） |
| P1-10 | tools/backup-sqlite.js | 冲突后缀一律从**原始时间戳基名**重算（-1、-2，永不叠加 `-1-2`）；`BACKUP_RE` 放宽 `(-\d+)?`（历史孤儿重新可清理）；prune 改按 **mtimeMs 降序**保留最新 N 份（`'-'<'.'` 字典序曾令 `--keep` 紧张时先删刚校验通过的新快照） | backup.test.js 新块：预置基名+-1 双占位后注入固定 stamp → 第三次落 `-2`、无 `-1-2` 孤儿、`--keep 1` 存活者为新快照 |
| P1-11 | test/run.js | POSIX：spawn `detached:true` 授予独立进程组，`killTree` 改 `process.kill(-pid,'SIGKILL')`（组杀孙进程服务器，win32 仍 taskkill /T）；runner 转发 SIGINT/SIGTERM 到所有在跑套件再退出（Ctrl+C 不再留孤儿占端口） | 结构性修复（运行器自身）；Linux CI 的孤儿服务器故障模式即回归信号，矩阵记录人工核验：负 pid 杀组 + `live` 集合清理 + 退出码 130/143 |
| P1-12 | test/cluster.test.js `testEndToEnd` | env 改用 `dbEnvClean(process.env)` 叠加本套件变量：剥离 `SQLITE_PATH`（及 SUPABASE_*/DATABASE_URL）——开发机导出的 SQLITE_PATH 曾可击穿「db-off」前提并在远离根因处失败 | 既有 `health.db===false` 断言即回归测试（配 SQLITE_PATH 的机器上修复前必挂） |
| P1-13 | test/server.test.js 写限流驱动循环 | 白名单纳入 **503** 且**不重置** `w429`（限流先于 DB，503 亦已消耗令牌）：未来删掉前置 POST 时循环首击 503 继续驱动至 429，而非旧注释承诺外的远端失败 | 该循环自身（503 分支语义）+ ct-quota 套件（顺序契约） |

## 设计取舍记录

- **P1-4 采用「双 rAF + 序号」而非「重采样移入 worker」**：后者需重构 worker 协议与
  `_srcGrid` 快照时序，收益与前者相同（loader 先绘制）；双 rAF 是代码库既有纪律
  （`_buildScanJobs` 注释自证），且无 rAF 环境（Node 测试/旧嵌入）内联回退保持同步契约，
  全部既有 worker-dispatch 断言零改动通过。
- **P1-7 根治而非仅打补丁**：仅 `loadStockProfile` 清脏集可修表象，但「读取即标脏」还会让
  任何后续全量替换路径踩同一坑；读写分离（`stockMapFor`/`stockMapEdit`）后多标签合并语义
  不变（p3-ui 合并测试原样通过）。
- **P1-9 以 SQL 回填而非 Node 脚本**：零依赖哲学下无需引入 service-key 脚本执行面；迁移
  本就走 SQL 编辑器/service-role 通道，幂等 WHERE 守卫使重复执行安全（migrate.test 锁死该形状）。
- **P1-11 无法自测**：运行器是测试的执行者，递归自测不可行；以代码审查 + Linux CI 行为
  （孤儿端口占用即失败信号）作验证路径，与头注释记载的故障模式闭环。

## 本轮变更文件清单

源码：`server.js` · `lib/static.js` · `public/js/app.js` · `public/js/app-editor.js` ·
`public/js/app-cloud.js` · `public/js/app-stock.js` · `public/js/pdfwriter.js` · `schema.sql` ·
`tools/backup-sqlite.js`
测试：`test/run.js` · `test/helpers.js` · `test/server.test.js` · `test/cluster.test.js` ·
`test/static.test.js` · `test/pdf.test.js` · `test/ui-app.test.js` · `test/p3-ui.test.js` ·
`test/stock-ui.test.js` · `test/worker-dispatch.test.js` · `test/migrate.test.js` ·
`test/backup.test.js` · 新增 `test/ct-quota.test.js`
衍生：`public/index.html`（?v= 哈希）· `public/sw.js`（CACHE 名）
