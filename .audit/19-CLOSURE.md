# 第四轮：全工作区覆盖率闭环（最终封账）

> 日期：2026-11-06（18 号报告 06:00 之后）
> 目的：18 号报告封账后，主线独立复核发现口径外还有一处从未遍历的代码——
> gitignored 开发产物 `scratch/`（856 行 + 数据工件）。本轮对其 100% 逐行补审，
> 并以三项门禁 + P1 抽验复验全库主张。**结论：scratch/ 零产品影响；
> 至此工作区内每一行代码（含开发产物）完成 100% 遍历，目标彻底闭环。**

## 1. 覆盖率最终对账

| 层 | 文件数 | 遍历轮次 | 状态 |
|---|---|---|---|
| 跟踪源文件（1–3 轮口径） | 114 | 第 1 轮 34+206 → 第 2 轮 13 P1+93 P2 → 第 3 轮增量 0 | 全部修复+回归 ✅ |
| `scratch/` 开发产物 | 11 个代码/文档文件（856 行）+ 3 JSON 摘要 + 5 日志 + 6 字体二进制 | **本轮（第 4 轮）逐行补审** | 零产品缺陷 ✅ |
| 其它口径外 | `coverage/tmp/*`（101 个测试覆盖临时 JSON，生成物）、`.zcode/plans/*`（会话工件） | 非代码，清点确认 | 无需遍历 ✅ |

主线独立清点（排除 .audit/、coverage/、scratch/、.zcode/、node_modules、.venv-oracle、fonts/golden 二进制、package-lock、appearance_reference.json）= **114 个文件，与 18 号报告口径逐字吻合**；`*.test.js` 清点 = **48 个**，与门禁主张一致。

## 2. scratch/ 补审结果（全部为开发侧，零产品影响）

被任何可执行代码 import 的文件数为零；产品中唯一痕迹是 `lib/sqlite.js:151` 引用其调优结论的注释。发现项：

### 有效性/rot（不影响产品，影响历史数字的可信度）

- **[P1·rot] bench-engine.js:50,56-57 / bench-pagesize.js:34 / bench-pragma.js:36-38** — 三个基准脚本种子数据 `kb*1365` 字符不满足现行 `patterns_data_encoding` CHECK（schema.sqlite.sql:63-68 要求 64×64 恰为 5464 字符；主线独立复算确认 1365 无倍数命中），**今天全部无法启动**。属事后 rot（脚本写于 11-02，CHECK 后加），非原生缺陷。
- **[P1·方法学] bench-engine.js:18-21** — WITHOUT ROWID 拼接是**静默 no-op**：`slice+trimEnd` 后正则永不匹配，B/D 两组实际测的是普通 rowid 表 → 该脚本产出的 B/D 历史对比数字无意义（幸好结论未被采纳——lib/sqlite.js 两者都未设置）。若重启该实验须先修拼接。
- **[P2·rot] verify-p2-html-css.js:49-51/68** — 50 项结构门禁现挂 2 项：钉死的 `?v=` 哈希被 P3 版本 bump 更新、`tabindex="0"` 断言被 roving-tabindex a11y 修复正当改变。**产品是对的，脚本是过期的**（误绿/误红陷阱）；另 :11-13 硬编码 `D:/beadify/...` 绝对路径（scratch/ 中唯一不用 `__dirname` 的文件）。
- **[P3] 其余** — bench-throughput.js 固定 1200ms 等待/kill 后立即 rmSync 的 Windows 句柄竞态/「L2 冷读」标签失实；bench-pragma.js:101 死赋值、:17 固定临时名；三脚本异常路径泄漏 mkdtemp 目录；p3-baseline.js:4-7 头注未声明 subset 键的预期变化。

### 处置建议（用户决策项，未执行）

1. 删除三个 rotted bench 脚本与 `fonts-p2/` 已消费的字体源料（自托管已完成，public/css/fonts.css 零 gstatic 引用）；
2. `bench-throughput.js` 是唯一端到端压真实 server.js 的脚本——修 3 处 P3 后**晋升 tools/** 价值最高；
3. `verify-p2-html-css.js` 刷新 2 处过期断言 + 相对化路径后可并入 test/（与 assets.test.js 互补），否则删除；
4. `p3-baseline.js` + 三份 JSON（after1≡after2，确定性已证）建议保留至 P3 稳定，或转为 golden fixtures。

## 3. 门禁与主张复验（主线亲测，本轮）

- `npm run lint`：**0 错 0 警** ✅
- `npm test`：**48 套件 + smoke 全部 "All tests passed"** ✅
- `npm outdated`：**零输出** ✅
- 06:00 之后工作区零文件变更（仅本报告新增）✅

## 4. P1 修复主线抽验（不依赖 16/17/18 号报告主张）

| 抽验项 | 证据 | 结论 |
|---|---|---|
| P1-1 CT 门禁先于写配额 | server.js:608-611 CT 校验 400 return 先于 :612 rateLimit（注释完整自证排序纪律） | 落地 ✅ |
| P1-9 存量 del_token 回填 | schema.sql:133-138 回填 SQL + digest(text,'sha256') 字节等价说明 | 落地 ✅ |
| P1-10 备份后缀/排序 | tools/backup-sqlite.js:50 `(-\d+)?` 放宽 + :75 双后缀成因注释 | 落地 ✅ |

## 5. 最终封账声明

- **遍历**：跟踪源文件 114/114（三轮）+ scratch/ 全量（本轮）——工作区每一行代码至少一轮 100% 逐行遍历。
- **发现→修复闭环**：第 1 轮 34+206、第 2 轮 13 P1+93 P2 全部修复并回归验证；第 3 轮增量补审零缺陷；第 4 轮（scratch/）零产品缺陷。
- **升级主张**：`npm outdated`（官方源）零输出——依赖全量最新；两轮「升级机会 Top」（性能/健壮性/安全兜底/测试基建/运维）已全部兑现（15 号报告回归表）。
- **遗留知情项**（非缺陷）：
  1. 全部修复仍在未提交工作区（基线 a020f99 后 ~4700 行）——建议尽快提交固化；
  2. 本机 `npm audit` 因镜像源不支持 advisory API 不可用（CI dependabot 兜底）；
  3. scratch/ 处置四项建议见 §2（等用户拍板）；
  4. `coverage/tmp/` 101 个陈旧临时 JSON 可随手清理（已 gitignore，无仓库污染）。
