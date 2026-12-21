# 27 · 区域自适应采样：让每个区域自选最优采样器（精确逐区支配）

> 目标（用户，注册持久 goal）：**根据不同区域的选择智能选择最适合本区域的自适应采样方法**。
> 解读（据代码证据）：app-editor.js 无区域选择 UI → 目标是**内容感知的自动**区域自适应——采样器自身分区并逐区选优，与 25/26 号档案的研究弧线一致。
> 结论：提出并实现 **区域自适应采样器**（`public/js/adaptive.js`，管线 opt-in `adaptive`，UI「区域自适应 → ADAPTIVE」）。
> ① **单一采样器不可能处处最优**：平坦区宜点采样、混色/渐变区宜空间抖动——让**每个区域自选**其采样器。
> ② **智能＝测量驱动**：逐区以冠冕同款 CSF 多尺度 ΔE2000 打分取区域 argmin（经验风险最小化），平坦→点采样、混色→抖动是**测出来的**，非手工 if-else。
> ③ **精确逐区支配不变量**：原点对齐 2 的幂瓦片（T≥8）使每个计分金字塔块完整落在单一瓦片内 → `regionalCrown(合成,R)==regionalCrown(胜出_R,R)≤regionalCrown(M,R)` 对每区 R、每候选 M **按构造精确成立**（默认 margin=0）。
> ④ **兼得全局支配**：与 `crown` 共享抖动族池（同开不重复跑族），合成网格再入冠军池 → 全局冠冕支配亦按构造成立。
> 诚实声明：逐区目标按瓦片重归一，与全局冠冕聚合口径不同 → 单独 adaptive 的全局冠冕**非构造保证**（实测仍胜各族 10/10；要全局保证就同开 crown）；观看模型仍是低频主导近似非标定 CSF。

## 1 · 起点：26 号档案的全局冠军仍是"单一网格"

`.audit/26-PERCEPTUAL-CROWN.md` 的冠军元采样器在**感知有效冠冕**下对世界家族构造性全局支配。但冠军输出仍是**一张单一网格**——整图用同一个胜出族（或其 APEX 放大）。

一个被全局聚合掩盖的事实：**不同区域的最优采样器并不相同**。

- 平坦纯色块：最近色（点采样）精确复现，冠冕 0；任何抖动只往平坦区注入噪声、抬高冠冕。
- 色外混色/平滑渐变：点采样条带化（量化到单一最近色），而两色棋盘经眼面积平均读作线性光均值，粗尺度冠冕更低。

全局冠冕取的是整图折中，无法同时令平坦区与混色区各自最优。**区域自适应**把这层被平均掉的自由度释放出来。

## 2 · 创新：逐区测量选优，而非手工规则

朴素做法是写规则（"方差低→点采样、方差高→抖动"）。但手工阈值既脆弱又不可证明。本采样器把选择交给**度量本身**：

1. 对每个候选族建冠冕同款线性光 2×2 盒式金字塔（`frontier.buildPyramid`）。
2. 把 CSF 加权多尺度 ΔE2000 **限制到该区所含块**，得每区 `regionalCrown`。
3. 每区取 `regionalCrown` 的 **argmin** 族（`margin=0` 默认严格选优）。

平坦→点采样、混色→抖动由此**自然涌现**（测试夹具实证，§6），因为度量在这些区域分别给点采样/抖动最低分。这是感知有效度量下的**经验风险最小化**，智能来自测量而非启发式。

## 3 · 定理：精确逐区支配不变量（瓦片为何原点对齐 2 的幂 ≥8）

**命题**：设瓦片边长 T 为 2 的幂且 T≥8，原点 (0,0) 对齐。则对每区 R 与每候选 M：
```
regionalCrown(composite, R) == regionalCrown(winner_R, R) <= regionalCrown(M, R)
```

**证明**：
- 金字塔尺度 s∈{0,1,2,3} 的块自对齐边界跨 `2^s`∈{1,2,4,8} 格。T≥8 且原点对齐 ⇒ 任何计分块的跨度 ≤8≤T 且其左上角坐标是 `2^s` 的倍数 ⇒ **块完整落在单一瓦片内**，绝不跨瓦片。
- 合成网格逐瓦片复制胜出族的标签 ⇒ 瓦片 R 内合成的每个计分块与 `winner_R` 的对应块**逐位相同** ⇒ `regionalCrown(composite,R)==regionalCrown(winner_R,R)`（无需接缝容差）。
- `winner_R = argmin_M regionalCrown(M,R)` ⇒ `≤ regionalCrown(M,R)` 对每个 M。∎

**微网格/奇数边**：金字塔最粗层在 tiny grid 会重复同一物理层对象；`phys=P.levels.indexOf(L)`（对象 identity）恢复真实尺度，块按物理尺度左上角 cell 归瓦片，别名层映射到正确 cell。边缘小瓦片所含尺度不全时，CSF 权重在**出现的尺度上重归一**（`regional=s/w`），独立参考实现逐位 parity（含 1×1/2×2/奇数边，§7）。

**迟滞（opt-in `margin`，默认 0）**：`margin>0` 时区域仅当另一族胜出 >margin 才离开全局偏好，界放宽为 `regionalCrown(composite,R) ≤ min_M regionalCrown(M,R) + margin`（抑制近 ties 噪声翻转）。默认 0 ⇒ §3 精确不变量无条件成立。平局→全局冠冕偏好/插入序，确定性。

## 4 · 区域冠冕的定义

`regionalCrown(G,R)`：对 G 建金字塔，仅聚合**左上角 cell 落在 R 内**的计分块（按物理尺度），每尺度取块 ΔE2000 均值，CSF 加权 [.13,.24,.30,.33]，再在 R 出现的尺度上重归一。一次金字塔构建同时产出全局 crown 与全部瓦片 regional（`scoreGrid`），O(块数) 无冗余。`regionalCrownOf` 暴露单网格区域诊断供不变量校验。

## 5 · 产品接入

- **管线**（`pipeline.js`）：`o.adaptive||o.crown` 时**一次性**建族池＝当前配置网格＋四原始抖动族（none/bayer/blue/fs 递归子跑，共享 LUT、转发 onPhase 心跳，onProgress 仅外层）。`o.adaptive` 调 `RA.adaptive` 取合成网格、记录 `{pref,switches,tiles,picks}`，并把合成网格加入池（`POOL.adaptive`）；`o.crown` 再对该池取冠军 ⇒ **同开兼得全局支配且不重复跑族**。默认关闭逐位一致。
- **worker**（`worker.js`）：透传 `adaptive`，done 回传 `out.adaptive`。
- **UI**（`app.js`/`index.html`）：state/settings/save/load/apply/bind/toggleSolver/job payload/双 postMessage/同步回退/respawn/syncProcess/applyResult 全链 16 处接线；「区域自适应 → 区域自适应采样 ADAPTIVE」开关。
- **SW**（`sw.js`）：BASE_ASSETS 增 `./js/adaptive.js`；`version:bump` 后 modulepreload 28 模块、CACHE 滚动。
- **可达性门禁**：adaptive.js 经 pipeline 进口图可达（assets.test.js 绿）。

## 6 · 智能实证（测量驱动，非手工规则）

`test/adaptive.test.js` 夹具：2 色板（黑/白），32×32，左半精确黑、右半线性光 50/50 黑白均值（sRGB 188，**色外**）。候选 `point`（左黑右白最近色）与 `dither`（全图棋盘）。`margin:0` 下：

- 左半瓦片全选 `point`（点采样复现纯黑冠冕 0，棋盘污染）；
- 右半瓦片全选 `dither`（棋盘面积平均==源均值，点采样条带化）；
- `switches>0`，合成逐区 ≤ 两全局网格。

无任何"方差阈值"代码——选择纯由区域冠冕测量得出。`margin:1e6` 时 `switches=0`、全瓦片留全局偏好（迟滞语义钉死）。

## 7 · 基准证据（`tools/bench-adaptive.js`，5 类图 × MARD-96/优肯-408 × 64²，640 瓦片）

- **逐区支配不变量**：合成 ≤ 每族于**每瓦片** —— nearest/bayer/blue/FS 各 **640/640 OK**（构造不变量，exit 门）。
- **区域真实分化**：10/10 场景有 ≥1 切换；95/640 瓦片换族；选择分布 FS:545 / bayer:53 / blue:29 / nearest:13（四族均被选中，非恒选全局最优）。
- **单独 adaptive 全局冠冕**（信息性，非构造保证）：胜 nearest/bayer/blue/FS 各 **10/10**。
- **同开冠军全局冠冕支配**（≤ 每池成员＋adaptive）：nearest/bayer/blue/FS/adaptive 各 **10/10 OK**（exit 门）。星点场冠军种子即 `adaptive+APEX`——合成网格本身就是冠军池的强力种子。
- 代表案例 MARD-96/gradient：FS 全局 crown 4.962 → ADAPTIVE 4.961（逐区最优）→ 同开冠军 4.666。
- 日志：`scratch/bench-adaptive-full.log`（exit=0）；`--quick` 40² 复跑 exit=0。

## 8 · 诚实边界

1. **单独 adaptive 的全局冠冕非构造保证**：逐区目标按瓦片重归一，与全局冠冕的逐尺度全图聚合口径不同；实测胜各族 10/10，但要**全局**构造保证须同开 `crown`（合成入冠军池）。
2. **瓦片间更粗尺度感知**：区域度量只看 ≤T 的 contained 块，瓦片接缝在更粗尺度的感知由冠军池/全局冠冕负责，非区域度量本身。
3. **观看模型**：低频主导近似而非标定 CSF（与 solver/frontier/perceptual 同一诚实声明）。
4. **族多样性仅完美档**：中/低档忽略抖动核，池退化为当前配置（与 crown 同一行为）。
5. **成本**：同开 crown 不重复跑族；单独 adaptive 多跑四族子跑，大图耗时增。

## 9 · 测试与门禁

- `test/adaptive.test.js`：分区校验（2 的幂 ≥8）；独立参考区域 parity（奇数边/微网格 1×1/2×2/多 T）＋全局 crown parity；**精确不变量**（合成==胜出族、≤每候选，独立参考重算）；**测量智能夹具**（§6）＋迟滞；合法性/透明/确定性/不异变/空网格/空池；**管线接线**（默认位一致、adaptive=null、诊断字段、逐区支配经 BP.process、同开全局支配、确定性、源不异变）。
- `test/assets.test.js`：adaptive.js 经 pipeline 可达入口图（30 js 文件，29 可达＋worker）。
- `tools/bench-adaptive.js`：逐区支配＋同开全局支配全 OK 则 exit=0，否则 exit=1（CI 可挂）。
- 回归：**全量 65 个 *.test.js 套件＋smoke.js 全绿**（`npm test` exit=0，`scratch/full-regression-adaptive.log`，含 version/preheat/assets/sw 于 `version:bump` 后复绿，preheat 28 modulepreload）；eslint 触及文件 0 errors/0 warnings。

## 10 · 完成审计（需求 → 证据）

| 需求 | 证据 | 状态 |
|---|---|---|
| 按区域智能选择最适合的采样方法 | adaptive.js 逐区冠冕 argmin（测量驱动）；§6 夹具平坦→点/混色→抖动 | ✅ |
| 自适应（内容感知，非手工规则） | 选择由 regionalCrown 测量涌现；基准 10/10 场景分化、四族均被选 | ✅ |
| 可证明（非经验） | §3 定理：对齐瓦片⇒块不跨区⇒精确逐区支配；基准 640/640 瓦片＋测试钉死 | ✅ |
| 产品可用 | pipeline o.adaptive + worker + UI 开关 + SW；assets 门禁可达；默认 off 位一致 | ✅ |
| 兼得全局支配 | 同开 crown 合成入冠军池；基准全局支配 10/10 | ✅ |
| 诚实（不夸大） | §8 五条边界；单独 adaptive 全局非构造保证已明示 | ✅ |
| 全量回归绿 | npm test exit=0，65 套件＋smoke；eslint 0 errors | ✅ |

## 11 · 参考

- 内部档案：`.audit/26-PERCEPTUAL-CROWN.md`（冠冕/冠军，全局支配）；`.audit/25-FRONTIER-APEX.md`（APEX 放大器）。
- `public/js/frontier.js`（buildPyramid 聚合）；`public/js/perceptual.js`（blockDE/CSF_W/champion）；`public/js/adaptive.js`（本采样器）。
- CSF/MTF 低通积分观看模型；线性光面积平均（resample.js 同款物理）；CIEDE2000（colour-science oracle 固化）。
- 基准日志：`scratch/bench-adaptive-full.log`（exit=0）；回归日志：`scratch/full-regression-adaptive.log`（exit=0）。