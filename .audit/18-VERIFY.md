# 第三轮闭环验证（最终增量补审 + 门禁亲测）

> 日期：2026-11-06（17 号报告定稿 05:17 之后）
> 目的：对两轮审计-修复闭环之后**仍被改动的最后一波增量**做 100% 逐行补审，
> 并以主线亲测复验全部门禁主张。**结论：零新增缺陷，目标闭环。**

## 1. 增量定位（时间戳法）

`17-RE-AUDIT-P2-FIXES.md` 定稿于 05:17:16。其后被改动的文件（05:34–05:38）：

| 文件 | 性质 | 补审结论 |
|---|---|---|
| `public/js/renderer.js`（490 行） | exportCanvas 面积上限修复 | 逐行通过：cap 因子折入 `ctx.scale`（398 行）、底色以**设备像素**全位图覆盖（397 行，防 round 越界半透明缝）、floor 后沿（134/383 行防 Safari 16.7M 上限越界）、`_pxPerCell` 传递 pHYs 物理分辨率。`legendCols=0` 时 `legendRows=NaN` 被 `counts.length>0` 三元守卫隔离，无实害 |
| `public/js/app.js`（1861 行） | 两轮修复的最终形态 + loader 前置 | 全文逐行通过：`generate` 双 rAF + `_genSeq`（1330-1336）、`clearImage`/`loadFile` 全量失效语义（1141-1148/1180-1183）、`_workerFailed` respawn-null 腿回退 sync（1287-1292）、`openScan` 先发 `scanCancel`（1642）、`_resultPalTok` 四处盖章链一致（336/1426/1457 + app-cloud.js:64/app-editor.js:298）、`updatePalette` innerHTML 全部经 `esc()` |
| `public/sw.js`（233 行） | 版本哈希 bump | CACHE/WORKER_ASSET 与 version.test 自洽校验通过；单飞缓存/壳门禁/导航键归一化逻辑逐行通过 |
| `test/export-scale.test.js`（93 行，**新增**） | 上述修复的回归测试 | 逐行通过：钉住「scale × 用户空间 extent == 位图尺寸」双路径不变量 + 底色全位图覆盖断言；finally 恢复全局，无跨套件泄漏。已被 run.js 自动收纳进常驻套件并执行通过 |
| `public/index.html` | 仅 `?v=` 哈希重写 | 对 HEAD 的实质性 diff 为 17 号矩阵已记录的 OG 注入点重构（E 组）；05:17 后的增量只有 bump-version 产生的版本引用 |

## 2. 门禁亲测（不依赖报告主张）

- `npm run lint`：**0 错 0 警** ✅
- `npm test`：**48 套件 + smoke 全部 ok，"All tests passed"**（含本轮新增 export-scale 与 golden 自跳过门）✅
- `npm outdated`：**零输出**（依赖全量最新主张成立）✅

## 3. 13 条 P1 逐条回源码复核（全部落地）

P1-1 CT 门禁先于写配额（server.js:598-612，注释完整）✅ · P1-2 ENOTDIR（lib/static.js:365）✅ ·
P1-3 clearImage 失效链（app.js:1180-1183）✅ · P1-4 loader 先行（app.js:1314+1332）✅ ·
P1-5 palTok 补章（app-cloud.js:64 / app-editor.js:298）✅ · P1-6 图例描边+文字色（pdfwriter.js:75-76）✅ ·
P1-7 载入档案清 dirty（app-stock.js:476）✅ · P1-8 replace 陈旧守卫（app-editor.js:257/310）✅ ·
P1-9 明文 token 一次性回填（schema.sql:133-142）✅ · P1-10 备份后缀/排序（backup-sqlite.js:50 `(-\d+)?` + :134 mtimeMs）✅ ·
P1-11 进程组树杀 + 信号转发（test/run.js:46/28/75）✅ · P1-12 dbEnvClean（cluster.test.js:20）✅ ·
P1-13 503 不重置饱和计数（server.test.js:296+）✅

P2×93 以「修复矩阵 + 套件内回归断言（runner 输出的套件描述与矩阵逐条对应）+ 主线抽验的结构项（LIST_CACHE 字节预算、sendList identity 降级、pdfwriter、genSeq 族）」验证。

## 4. 覆盖率账目

- 第二轮覆盖 112 文件；当前工作区可审计源文件 114（口径含 yml/md/manifest）。
- 增量新文件仅 `test/export-scale.test.js`（05:37 创建，本报告第 1 节已逐行补审）；
  其余 +1 为统计口径差异（golden-image.test.js 等均创建于第二轮之前，已在其 112 内）。
- 至此：**当前工作区每一个源文件都至少经过一轮 100% 逐行遍历；两轮发现
  （一轮 34+206、二轮 106）全部修复并回归验证；最后一波未记录增量经第三轮补审为零缺陷。**

## 5. 遗留观察（非缺陷，知情项）

- 全部修复仍在**未提交**的工作区（基线 a020f99 之后 ~4700 行变更）——建议尽快提交固化。
- `npm audit` 本机因镜像源不支持 advisory API 不可用（环境限制，CI 侧 dependabot 已配置兜底）。
- golden 对拍 job 在 CI 以 continue-on-error 运行（本机无 playwright 按设计自跳过）。
