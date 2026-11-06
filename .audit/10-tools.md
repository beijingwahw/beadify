# tools/ 目录只读审计报告（10-tools）

审计日期：2026-11-05 · 审计方式：逐行只读阅读 + 交叉引用验证（未修改任何项目文件、未运行测试/构建/安装）

## 覆盖清单

| 文件 | 总行数 | 实际读取范围 |
|---|---|---|
| tools/preheat-urls.js | 223 | 1–223（全量） |
| tools/migrate-supabase.js | 188 | 1–188（全量） |
| tools/bump-version.js | 160 | 1–160（全量） |
| tools/fetch-fonts.js | 108 | 1–108（全量） |
| tools/backup-sqlite.js | 106 | 1–106（全量） |
| tools/gen-xref.js | 84 | 1–84（全量） |
| tools/smoke.js | 70 | 1–70（全量） |
| tools/gen-icons.js | 35 | 1–35（全量） |
| tools/oracle/_dbg_pipeline.mjs | 626 | 1–626（全量） |
| tools/oracle/gen_reference.py | 86 | 1–86（全量） |
| tools/oracle/appearance_reference.json | 2593（生成物） | 抽查 1–100、2544–2593（末尾50行）+ 顶层结构（grid:L2 / oklab:L324 / ictcp:L646 / hellwig:L968 / pairs:L2262） |

辅助验证（只读）：`diff public/js/pipeline.js tools/oracle/_dbg_pipeline.mjs`（697 行 vs 626 行，整体分叉）、`package.json` scripts、`test/run.js`、`lib/static.js:33`、`schema.local.sql:21`、`public/sw.js:12`、全仓 grep `_dbg_pipeline`（零引用）。

**分级统计：P0 = 0 · P1 = 1 · P2 = 22**

---

## P1（重要缺陷）

### P1-1 · tools/oracle/_dbg_pipeline.mjs:1（整文件）— 无引用的调试副本已与生产线分叉，属应清理/收敛的死代码

- **问题**：626 行文件是 `public/js/pipeline.js`（697 行）的调试变体副本，全仓（*.js/*.mjs/*.json/*.yml/*.md）无任何引用——不是测试 oracle（真正的 oracle 是 `appearance_reference.json`，由 `test/appearance.test.js:13` 消费）。两者已实际分叉：`diff` 显示整文件级差异（`1,697c1,626`，共 1325 行 diff 输出），生产版比它多 71 行。副本内还残留调试插桩：`_dbg_pipeline.mjs:473` 的 `if(typeof globalThis.__dbg==='number'&&globalThis.__dbg<6){console.error('matchAt rgb',…);globalThis.__dbg++}`（生产 `public/js/pipeline.js` 中 grep `__dbg` 为零命中）。
- **风险**：核心算法（k-means++/ΔE2000/库存扣减）双份维护必然继续漂移；将来有人把这份过期逻辑当参考、或在其中改 bug，改不到线上。这也正是审计维度⑤「调试脚本入库是否合适」的反例。
- **修复建议**：直接删除该文件；若确需保留调试版，改为由 `public/js/pipeline.js` 生成（构建期注入 `__dbg` 插桩），并加一个 CI diff 门禁保证两者一致，文件名去掉误导性的 oracle 归属。

---

## P2（改进建议与升级机会）

### preheat-urls.js

**P2-1 · preheat-urls.js:149-156 — fetchRaw 缺响应流错误处理、超时为空闲超时而非总时限、不跟随重定向**
- 证据：`res => { const chunks=[]; res.on('data',…); res.on('end',…) }` 只挂了 data/end，未挂 `res.on('error', reject)`；`req.setTimeout(FETCH_TIMEOUT_MS, …)` 是 socket 空闲超时（慢速滴流可无限拖长 CI job）；`http/https.request` 收到 301/302（如 apex→www 跳转）会以 `HTTP 301` 计为硬失败。
- 建议：补 `req.on('error')` 之外再加 `res.on('error', reject)`；用起始时间戳在 data 回调里检查总时限；对 3xx 给出「origin 配置了跳转」的明确报错文案（保持硬失败语义即可）。

**P2-2 · preheat-urls.js:186 — decodeBody 同步异常会炸掉整个 warm，而非记为单 URL 失败**
- 证据：`const plain = decodeBody(got, r.body);`（186 行）在 try/catch 之外，`brotliDecompressSync` 对损坏体抛出的异常一路冒泡到 223 行的 `.catch(e => fail(...))`，整个 run 以一条笼统消息终止，已完成的其余校验结果全部丢失。
- 建议：把 185-191 包进 try/catch，异常转换为该 URL 的失败条目，与现有 per-URL 失败汇总（218-221 行）同路径输出。

**P2-3 · preheat-urls.js:60 — 并发参数解析吞错**
- 证据：`Math.max(1, parseInt(argVal('--concurrency') || '4', 10) || 4)`：`--concurrency 0` 与 `--concurrency abc` 都静默变成 4，且无上限（可传 10000 打穿回源）。
- 建议：非法值显式报错退出 1，并加上限（如 ≤32）。

### migrate-supabase.js

**P2-4 · migrate-supabase.js:131-132 — `--dry-run` 仍会向目标库应用 schema DDL**
- 证据：`log('ensuring target schema (schema.local.sql, idempotent)'); await target.ensureSchema();` 不受 `dryRun` 门控（`if (!dryRun)` 只包住 147-151 的行插入）。文件头 Behavior 一节未把 dry-run 排除在外，但运维对 dry-run 的常规预期是零写入。
- 建议：dry-run 跳过 ensureSchema（或加 `--apply-schema` 显式开关），至少在 dry-run 输出里明示「已创建/校验目标表结构」。

**P2-5 · migrate-supabase.js:137-141 — 源分页 fetch 无超时、无重试**
- 证据：`const res = await fetchImpl(url, { headers });` 无 `AbortSignal`；PostgREST 连接挂起会让迁移无限期卡死，瞬时 5xx 直接中止（虽可靠重跑续传——ON CONFLICT DO NOTHING 幂等，设计上已缓解）。
- 建议：加 `signal: AbortSignal.timeout(30000)`；对 5xx/429 做 1-2 次退避重试。

**P2-6 · migrate-supabase.js:102 — keyset 游标无法表达 NULL created_at（当前 schema 下为理论边界）**
- 证据：`'or(created_at.gt.' + cursor.cts + ',and(created_at.eq.' + cursor.cts + ',id.gt.' + cursor.cid + '))'` 直接拼接游标值；若末行 `created_at` 为 NULL（Postgres ASC 默认 NULLS LAST 排最后，且 `mapRow` 53 行容忍 `created_at: row.created_at || null`），下一页过滤对 NULL 比较要么 400 要么空集，可能导致提前终止且最终计数校验（162 行 `targetCount < stats.fetched`）照样通过（fetched 同样偏小）→ 静默少迁。缓解证据：`schema.local.sql:21` `created_at timestamptz NOT NULL DEFAULT now()`，源库大概率同约束。
- 建议：分页循环里对 `last.created_at == null` 直接 `throw`（宁可硬失败），一行代码封死该路径。

**P2-7 · migrate-supabase.js:160-164 — 终检仅比总数，无逐行内容校验，也无回滚辅助**
- 证据：`const c = await target.query('SELECT count(*)::int AS n FROM patterns'); … if (stats.targetCount < stats.fetched)`。同 id 异值行（ON CONFLICT DO NOTHING 跳过）检不出来；工具也不提供回滚手段（只插不改，回滚=按本次 inserted id 删除，但工具未输出 id 清单）。
- 建议：终检加抽样/全量 `md5(id||updated_at_proxy)` 类内容比对，或至少统计 `skippedConflicts>0` 时逐条比对冲突行；输出迁移 id 清单到文件供回滚。

### bump-version.js

**P2-8 · bump-version.js:157-159 — 三文件顺序 writeFileSync，非原子**
- 证据：`fs.writeFileSync(INDEX, newIndex); fs.writeFileSync(APP, newApp); fs.writeFileSync(SW, newSw);` 进程在中间崩溃会留下混版工作区（index.html 已新、app.js/sw.js 仍旧）。缓解：工具幂等，重跑即愈；CI 有 `--check` 门禁。
- 建议：写临时文件后 `fs.renameSync` 逐个提交（零依赖即可做到单文件原子性），减小窗口。

**P2-9 · bump-version.js:109 — importGraph 用 basename 打平相对导入，嵌套目录即潜在错配**
- 证据：`const f = path.posix.basename(m[2]); … order.push('js/' + f); queue.push(f);` —— `./sub/util.js` 会被当作 `js/util.js`；不同子目录同名模块会在 `seen` 集合里静默合并。当前 js/ 为扁平目录（`readdirSync` 亦只扫一层，85-90 行），故为潜伏陷阱。
- 建议：按 `path.posix.join(path.posix.dirname(importer), spec)` 解析并校验文件存在，存在性缺失时报 `fail(...)` 而非裸 ENOENT。

**P2-10 · bump-version.js:135,143-146 — sw.js 若失去 `const CACHE = …` 行，--check 将永久报 stale 且改写无效**
- 证据：`const newSw = swSrc.replace(CACHE_RE, …)` 无匹配时为 no-op，但 diff 报告仍由 `if (swCur !== swWant) changes.push(...)` 计入（143-145 行），形成「报变更、改不动、check 永红」的死循环（当前 `public/sw.js:12` 有该行，纯理论边界）。
- 建议：改写前断言 `CACHE_RE.test(swSrc)`，不匹配走 `fail(...)`。

**P2-11 · bump-version.js:62-64,87 — 缺文件时裸异常绕过 fail() 的统一错误出口**
- 证据：`const indexHtml = fs.readFileSync(INDEX, 'utf8');` 等无存在性检查；public/index.html、js/、css/ 缺失时输出原始 ENOENT 堆栈（退出码仍非 0，门禁语义不受损，仅错误 UX 不一致）。
- 建议：入口处统一 `fs.existsSync` + `fail(...)`。

### fetch-fonts.js

**P2-12 · fetch-fonts.js:75,101 — 逐个落盘字体、最后才写 fonts.css，中断留下 ?v= 标签与字节不一致**
- 证据：循环内 `fs.writeFileSync(path.join(FONTS_DIR, d.entry.name), buf);`（75 行）先改磁盘文件，`fonts.css` 在 101 行循环结束后才写。上游内容变更 + 中途失败 → 磁盘是新字节、CSS 仍引用旧 `?v=`；配合 lib/static.js 对版本化字体的 immutable 年缓存，新访客会把「新字节」按「旧版本号」缓存一年，且各子集新旧混杂（同族字重不一致）直到下次完整重跑。
- 建议：先全部下载到内存/临时目录，校验齐全后统一落盘 + 写 CSS（两步各自接近原子）。

**P2-13 · fetch-fonts.js:52,71 — 两处 fetch 均无超时**
- 证据：`const res = await fetch(CSS_API, { headers: { 'user-agent': UA } });`、`const r = await fetch(d.url);` 无 AbortSignal，网络挂起即永久挂起。
- 建议：`signal: AbortSignal.timeout(30000)`。

**P2-14 · fetch-fonts.js:63-64 — 撞名后缀用 `byUrl.size`，与第 9 行「与抓取顺序无关」的幂等声明在边界上矛盾**
- 证据：`if ([...byUrl.values()].some(e => e.name === name)) name = \`${slug(b.family)}-${b.subset}-${byUrl.size}.woff2\`;` —— 撞名时后缀取决于当时已收集条目数，上游块顺序变化会产出不同文件名；且 `-2` 后缀也可能与天然名再撞。
- 建议：撞名时改用内容哈希或出现序号去重（并循环复查唯一性）。

**P2-15 · fetch-fonts.js:91 — 上游字段未转义直接插入生成 CSS**
- 证据：`` lines.push(`  font-family: '${b.family}';`); `` —— family/style/weight/range 全部来自 Google 返回的 CSS 原文，含引号/分号即可注入破坏生成样式（上游为 HTTPS 的 Google Fonts，风险低，属纵深防御）。
- 建议：对 family 做 `['"\\]` 剔除或十六进制转义。

**P2-16 · fetch-fonts.js:33 — 从 CSS 解析出的下载 URL 无主机白名单**
- 证据：`const url = (body.match(/url\((https:[^)]+)\)/) || [])[1];` 后直接 `fetch(d.url)`；CSS 或 DNS 被劫持时工具会向任意 https 主机发请求（操作者本机执行的一次性工具，SSRF 实际风险低）。
- 建议：限定 `fonts.gstatic.com` 后缀。

### backup-sqlite.js

**P2-17 · backup-sqlite.js:57 — Windows 下大小写差异可绕过 public/ 收容检查**
- 证据：`const underPublic = p => { const r = path.resolve(p); return r === PUBLIC_ROOT || r.startsWith(PUBLIC_ROOT + path.sep); };` —— NTFS 不区分大小写，`--db D:\beadify\PUBLIC\x.db` 的 `startsWith` 判 false 而文件系统上确实落在静态根内，可被整库下载（该守卫存在的全部意义，见 53-56 行注释）。
- 建议：比较前两侧 `r.toLowerCase()`（或用 `fs.realpathSync` 后再比）。

**P2-18 · backup-sqlite.js:16-17 — 用法错误打印到 stdout**
- 证据：`function usage(exit) { console.log('usage: …'); process.exit(exit); }`，`--bad-flag` 时 exit 1 但文本进 stdout，违背「错误走 stderr」惯例（会影响 `2>/dev/null` 的日志管道）。
- 建议：exit≠0 时用 console.error。

（其余复核为正面：VACUUM INTO 参数绑定无注入面、busy_timeout、quick_check 自证、坏档保留、按名序保留 N 份、退出码 0/1/2 与文档一致。）

### gen-xref.js

**P2-19 · gen-xref.js:39,44 — 源数据集畸形时裸异常，无友好报错**
- 证据：`const raw = JSON.parse(fs.readFileSync(SRC, 'utf8'));` 与 `for (const c of raw['Mard-291'])`——坏 JSON/键名变更分别抛 SyntaxError 与 "not iterable"，均为原始堆栈。
- 建议：try/catch 包裹并给出「数据集格式不符，见头部下载说明」。

**P2-20 · gen-xref.js:67 — 输出排序依赖 localeCompare，跨机器可能不稳定**
- 证据：`Object.keys(o).sort((a, b) => a.replace(/\d+/g, ' $&').localeCompare(b.replace(/\d+/g, ' $&')))` —— 默认 locale 影响比较结果，生成的 JS 块键序在不同机器可能不同，造成无意义 diff。
- 建议：`localeCompare(…, 'en', {numeric:true})` 或自定义码点序。

### gen-icons.js

**P2-21 · gen-icons.js:34 — assets 目录不存在时裸 ENOENT**
- 证据：`fs.writeFileSync(path.join(dir, \`icon-${size}.png\`), makePng(size));` 之前无 `fs.mkdirSync(dir, { recursive: true })`。
- 建议：补 mkdir（与 fetch-fonts.js:68 的做法对齐）。

### gen_reference.py / appearance_reference.json

**P2-22 · gen_reference.py:81 — 写文件未指定编码、无结尾换行；附带 pairs 双层嵌套怪癖**
- 证据：`FIXTURE.write_text(json.dumps(out, indent=1))` —— Windows 上默认 locale 编码（内容纯 ASCII，实际安全，但显式 `encoding='utf-8'` 更稳）；提交的 fixture 末行无换行符（与 2593/2594 行计数差异一致）。另 `out["pairs"] = {"pairs": pairs, …}`（79 行）造成 JSON 里 `pairs.pairs` 双层同名嵌套（fixture L2262 起结构核实一致），读侧 `R.pairs.pairs.length`（test/appearance.test.js:167）被迫连锁。
- 建议：`write_text(json.dumps(out, indent=1) + "\n", encoding="utf-8")`；顺手把外层键改名（如 `pair_metrics`）并同步测试。

### smoke.js

- 无缺陷发现。已核实被 `test/run.js:28` 以子进程接入 `npm test`，属在用的 CI 资产而非死代码；全局 shim（16-32 行）对 `navigator` 的存在性判断（26 行）正确规避了新 Node 只读 global 的赋值异常；断言失败均 `process.exit(1)`，退出码语义正确。

### appearance_reference.json（生成物）

- 抽查结论：结构（grid 64 色 / oklab / ictcp / hellwig×2 视场×8 字段 / pairs 40 对×4 度量）与 gen_reference.py 输出构造完全对应；数值形态正常（de_hellwig 首项 0.0 对应自配对）。作为测试 fixture 被 test/appearance.test.js:13 消费，属在用生成物，无入库问题。注：文件本身勿手改（生成器头注已声明）。

---

## 正面复核（无发现项的佐证）

- preheat-urls.js:64 的 `MIN_COMPRESS = 1400` 与 lib/static.js:33 逐字一致；REF/WORKER_REF 正则（preheat-urls.js:74-75 ↔ bump-version.js:40,43）镜像一致——两处「手动同步点」当前未失同步。
- migrate-supabase.js 的 keyset 分页表达式语义正确（严格复合游标）、批量 INSERT 全参数化 + `ON CONFLICT (id) DO NOTHING` 可断点续传、退出码 0/1/2 与头注一致、密钥全部走环境变量无硬编码。
- 全目录无 `child_process`/`exec` 调用，无命令注入面；工具均为操作者本地 CLI，参数非攻击者可控。

## 升级机会汇总（维度⑥）

1. Node 内置 `fetch` + `AbortSignal.timeout` 统一替代 preheat-urls 的手写 http/https 客户端（保留字节级校验逻辑不变）与 migrate/fetch-fonts 的无超时 fetch。
2. bump-version / fetch-fonts 落盘统一改为「临时文件 + rename」模式，消灭部分写窗口。
3. 删除或机制化 _dbg_pipeline.mjs（见 P1-1），tools/oracle 目录回归纯 appearance oracle 用途。
4. gen_reference.py 依赖 colour-science 0.4.7 仅存于注释（第 9-10 行），可加一个带版本锁的 requirements 说明文件防漂移。
