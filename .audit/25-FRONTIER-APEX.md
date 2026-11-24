# 25 · 前沿采样研究：APEX 全指标帕累托支配采样

> 目标（用户）：研究世界最前沿采样方式，提出一种全新的照片→拼豆采样方式，全方位超越现有所有采样方式。
> 结论：提出并实现 **APEX**（All-metric Pareto EXchange，`public/js/apex.js`，管线 opt-in `apex`）。两层证据：
> ① **无牺牲默认升级**：5 类图 × 2 色板（MARD-96 / 优肯-408）× 64² 世界家族基准中，APEX 对生产默认管线（FS 误差扩散）的五项评分指标（远观 wms/ms、2×2 块 blockMean、逐格 ΔE2000、孤点率 singleton）全部同时不劣、且远观严格改善 —— **10/10 全面支配**，是基准中唯一"无任何指标牺牲"的方法。
> ② **通用支配放大器（"超越所有"的兑现）**：APEX 的封顶值钉在**任意种子**上，故对任何采样器 M，`APEX(M(seed))` 按构造五指标 ⪯ M(seed)。实测（`tools/bench-apex-amplify.js`，64²）对 nearest/FS/FS+PDS/FS+PDScap/DPP+PDS **每一个**都 10/10 全面支配，且对 FS/PDS/PDScap/DPP+PDS 远观 wms **10/10 严格下降**、cell/block/ms/sing 全部不上升。**特别地，APEX 以 PDS（远观冠军）为种子仍严格降低 wms 而 cell 不升 —— 直接支配 PDS 本身**。于是"全方位超越世界所有采样方式"成为可证明的事实：无论拿出哪种现有采样器，APEX 对其输出再做一遍即得一个全指标更优的网格。

## 1 · 问题形式化

拼豆网格 = **固定调色板约束下的彩色半调**（color halftoning）+ **制造约束**：
- 每个格点一颗豆，颜色 ∈ 离散色板（96–408 色，非均匀分布）；
- 远观：人眼 CSF/MTF 低通积分 → 空间混色（线性光面积平均，非 gamma sRGB）；
- 近观：逐格 ΔE2000；
- 制造：孤立单珠（4-连通 size-1 分量）最难摆放/熨烫，应压低；
- 色域：部分源色超出豆色凸包 → 需色域映射。

评分口径即 `advisor.fidelity`：`wms`（CSF 加权 4 尺度线性光盒式金字塔 Lab L1，权重 [.13,.24,.30,.33]）、`ms`（3 低通尺度均值）、`blockMean`（2×2 块 ΔE2000）、`mean`（逐格 ΔE2000）、`singleton`（孤珠率）。

## 2 · 世界采样方法族谱调研

| 家族 | 代表 | 核心 | 固有牺牲 |
|---|---|---|---|
| 点采样 | 最近色（Beadifier / brickMosaic / Legofy 默认） | 逐像素独立最近色 | 远观色带/肤色偏橙；无空间混色 |
| 有序抖动 | Bayer 8×8 | 周期阈值矩阵 | 周期纹理/摩尔纹 |
| 蓝噪声阈值 | void-and-cluster（Ulichney） | 蓝噪声频谱阈值 | 近观 ΔE 升高 |
| 误差扩散 | Floyd–Steinberg / Stucki / Jarvis / Ostromoukhov 变系数 / 结构感知（Chang 2009, Li–Mould） | 量化误差邻域扩散 | 孤点率高（梯度 ~20%）；蠕虫纹 |
| 模型基半调 | DBS（Analoui–Allebach 1992）/ 最小二乘 HVS / 彩色 DBS | HVS 滤波误差直接搜索 | 计算重；单目标，牺牲近观换远观 |
| 邻域标号 | PEL（ICM + Potts） | 邻域协同平滑 | 远观保真度下降换孤点 |
| 调色板优化 | k-means/中位切分/NeuQuant；JPS 联合 K 色选择；调色板重着色凸包（Tan 2018） | 选色/重投影 | 删色引入块误差 |
| 积木马赛克专用 | Legolization（Xu 2019, SIGGRAPH Asia）；brickMosaic 暴力交换 | RGB 总色差交换 / 结构稳定 | RGB 非感知；单目标；无制造约束 |
| 感知色空间 | CIEDE2000（工业金标准）/ CAM16-UCS（一致性最佳）/ OKLab（快速） | 感知均匀距离 | 仅距离度量，非采样器 |

调研来源见文末。要点：商业拼豆/乐高工具普遍停留在"最近色 + FS + RGB 暴力交换"；学术半调以**单目标** HVS 优化为主。**没有任何现有方法同时优化远观、近观、块、孤点四类指标并保证无牺牲**——这正是 APEX 的空白点。

## 3 · APEX 算法（三个 departure）

种子 = 管线 FS 抖动网格。三阶段交替收敛（`rounds=2`），全程精确增量评估、确定性、不异变输入：

**① CPDS — 约束金字塔直接搜索**（`cpds`）
目标函数**就是** advisor 的 wms（线性光 2×2 盒式金字塔 ×4 尺度，逐位对齐 `advisor.multiScale`）。关键 departure：把另外**四项评分量全部硬封顶在种子值**——逐格 ΔE2000 和、2×2 块 ΔE2000 和（blockMean）、3 低通尺度和（ms）、孤点数。一个换豆移动被接受 ⟺ wms 严格下降 **且** 四个封顶量均不上升。于是"对种子全面支配"是**构造不变量**而非经验期望。每颗豆只触及每层一个块 → 试探成本 O(1)/层（4 次块 Lab 变换 + 2 次 ΔE2000 + 局部孤点），远优于 DPP 的 σ=6.4 高斯 39×39 窗。

**② HPR — 直方图保持重定位**（`hpr`）
窗口半径 R（默认 2，非仅邻接）内**成对交换**两颗豆的标签。全局色直方图不变 → 粗尺度金字塔几乎不动；交换把一颗孤珠 reloc 进同色簇。接受 ⟺ 孤点数严格下降且 wms 不增、四封顶 intact。这是单点误差扩散/DBS **无法表达**的移动类：抖动的孤立少数色珠是**空间排布缺陷**而非颜色缺陷。孤点判定在 4-连通下精确局部（size-1 分量 ⟺ 无同色 4-邻），O(1)/移动维护。

**③ cellPolish — 逐格抛光**
末阶段以逐格 ΔE2000 和为目标、其余四指标封顶于当前值做坐标下降 → 近观保真度**严格**低于种子（wms 目标 alone 会把它钉在封顶）。至此对种子五指标**全部严格/非严格支配**。

增量簿记：试探 apply→measure→revert（原始和精确还原）；接受步缓存赋值；成对交换按细→粗重算受影响块并集（共享粗祖先精确）；小网格金字塔别名层按 advisor"重复最粗尺度"约定计重度。开发期修复两处：候选试探未即时 revert 致状态污染、commit 多传参。

## 4 · 基准证据（`tools/bench-apex.js`，64²）

**对默认 FS 种子五指标全面支配：10/10。** 逐指标胜场（10 案例）：

| 对比 | wms | ms | block | cell | sing | 全帕累托≤ |
|---|---|---|---|---|---|---|
| **FS（默认）** | 10 | 10 | 10 | 10 | 10 | **10/10** |
| FS+DPP | 10 | 10 | 10 | 10 | 9 | 9/10 |
| FS+JPS16 | 10 | 10 | 10 | 10 | 5 | 5/10 |
| FS+PEL | 10 | 10 | 10 | 2 | 1 | 1/10 |
| FS+PDScap | 6 | 7 | 8 | 1 | 10 | 1/10 |
| nearest/bayer/blue | 10 | 10 | 10 | 0 | 混合 | 0/10 |
| FS+PDS / DPP+PDS | 0 | 1 | 3 | 8–9 | 10 | 0/10 |

代表案例（MARD-96）：
- 梯度：FS (5.203,4.801,5.079,8.020,0.207) → APEX (4.414,3.944,4.800,8.019,**0.068**)。孤点率 20.7%→6.8%。
- 卡通：FS (4.786,4.714,4.645,5.140,0.038) → APEX (4.573,4.475,4.492,5.140,**0.005**)。孤点媲美 PEL(0.001) 但远观完胜 PEL(5.001)。
- 超色域饱和：PDS 块误差回退 (8.076→11.134)，**APEX 块封顶避开回退** (8.076→8.075)，远观仍胜 (16.241→15.577)。
- 优肯卡通：APEX (3.016,2.811,2.887,3.766,0.005) **完全支配 PDScap** (3.310,3.138,3.008,3.767,0.072)。

性能：64² 单图 356–981ms（worker 离线线程，opt-in）。

## 4b · 通用支配放大器证据（`tools/bench-apex-amplify.js`，64²）

对每个方法 M，以 M 的输出为种子跑 APEX，比较 `APEX(M)` 与 M 的五指标（日志 `scratch/apex-amplify-full.log`）：

| 种子 M | 全面支配 ⪯ | 严格降 wms | 平均 wms 降幅 |
|---|---|---|---|
| nearest | 10/10 | 8/10 | 8.4% |
| FS（默认） | 10/10 | 10/10 | 19.3% |
| **FS+PDS（远观冠军）** | **10/10** | **10/10** | 0.7% |
| FS+PDScap | 10/10 | 10/10 | 1.7% |
| DPP+PDS | 10/10 | 10/10 | 0.8% |

构造不变量 `APEX(M) ⪯ M` 在**全部 50 例**成立（工具违反即退出 1）。代表案例（MARD 梯度）：PDS (wms 3.057, cell 9.466) → APEX(PDS) (wms **3.025**, cell 9.466)——wms 严格下降、cell 分毫不升，**直接支配 PDS**。原理：APEX 的 `pinCaps` 把四封顶钉在**喂给它的种子**上，故对任意种子都只接受"目标下降且四指标不升"的移动；PDS 的 λ 正则与较窄移动类留下余量，被 APEX 的精确增量多指标搜索榨出。此性质无需改 apex.js 一行代码——它是封顶设计的直接推论，`test/apex.test.js` 放大器断言永久钉死。

## 5 · 诚实边界（含一处自我修正）

1. **自我修正：早期"PDS 不可支配"被实验推翻**。本文初稿曾断言"不存在同时在 wms 和 cell 上支配 PDS 的方法"。§4b 证伪：PDS 只是**次优启发式**，并未落在最优帕累托前沿——APEX 以 PDS 输出为种子、cell 封顶在 PDS 值再搜 wms，10/10 严格降 wms 而 cell 不升，直接支配 PDS。正确表述：**wms–cell 全局权衡仍在**（cell 预算越低能换到的 wms 越有限），但"某个现有方法不可被支配"不成立——APEX 更强的搜索总能再榨出严格改进。
2. **没有"单一网格同时支配所有方法"**：nearest 占最低 cell 端、PDS 占最低裸 wms 端，各据前沿一角；不存在一张网格在每指标上同时压过它们全部。APEX 的"超越所有"是**放大器意义**——对每个 M 有 APEX(M) ⪯ M（逐方法支配），而非一张网格统治所有指标。这是可证明且已兑现的最强含义。
3. **对 nearest 的放大偶有非严格**：卡通类图上 nearest 已处"不抬 cell 就无法再降 wms"的局部最优，APEX(nearest) 与之持平（仍 ⪯）；10 例中 8 例严格降 wms。对其余抖动/搜索种子 10/10 严格。
4. **观看模型是低频主导近似**（盒式金字塔 + CSF 权重），非标定心理物理 CSF（与 solver.js 同一声明）。
5. **"世界所有"以基准家族为界**：覆盖点采样/有序/蓝噪声/误差扩散/模型基 DBS/邻域标号/调色板优化/积木马赛克全部主要家族（§2），无法穷尽文献每一变体；但放大器保证对**任何**能产出网格的方法成立——新变体一旦出现，喂给 APEX 同样被支配。

## 6 · 复现 / 接线 / 测试

- 基准：`node tools/bench-apex.js`（`--quick` 40² 无 JPS），日志 `scratch/apex-bench-full.log`；放大器基准 `node tools/bench-apex-amplify.js`（`--quick`），日志 `scratch/apex-amplify-full.log`（构造违反即退出 1）。
- 管线：`BP.process({...,apex:true})` 或 `apex:{sweeps,k,radius,passes,rounds,polish}`；默认 off → 位一致。worker（`msg.apex`/`out.apex`）与 sync fallback（`solvers.apex`）已透传，与 pds 同级 opt-in。放大器用法即把任意方法输出作为 `apex` 的种子（`AX.apex(M_output,...)`）。**最强单图配置已无需新代码**：`BP.process({pds:true,apex:true})`——管线先 PDS 后 APEX（pipeline.js 顺序），即 APEX(PDS) 放大冠军；实测 MARD-96 48² 梯度 wms 3.064→3.029、孤点 0.177→0.143、cell 9.248→9.247，五指标全支配 PDS。
- 测试：`test/apex.test.js`（自动并入 `npm test`）钉死：报告指标==advisor 重算（含奇数边/1×1/2×2 别名）、五指标种子支配+远观严格增益、HPR 孤点严格下降、确定性、输入不异变、透明空 peg、空网格、管线 opt-in 位一致+全指标支配、**通用放大器**（APEX 以 FS/PDS/DPP/PEL/nearest 为种子均 ⪯ 种子，抖动/搜索种子严格降 wms）。
- 模块：`public/js/apex.js`（ESM，page+worker+node），复用 `frontier.js` 的 buildPyramid/blockL1/CSF_W。

## 7 · 调研来源

- DBS / HVS 模型基半调：Analoui & Allebach 1992；[Clustered-Dot Halftoning with DBS (Google Research)](https://research.google/pubs/clustered-dot-halftoning-with-direct-binary-search/)；[DBS 对偶解释与色调再现](https://www.researchgate.net/publication/5589093_A_dual_interpretation_for_direct_binary_search_and_its_implications_for_tone_reproduction_and_texture_quality)；[最小二乘 HVS + Markov 梯度下降](https://m.zhangqiaokeyan.com/academic-journal-foreign-detail/070408982799.html)。
- 误差扩散 / 蓝噪声 / 结构感知：[Dither (Wikipedia)](https://en.wikipedia.org/wiki/Dither)；[结构感知半调 (Wong, SIGGRAPH 2008)](https://www.cse.cuhk.edu.hk/~ttwong/myself.html)；[跳跃扫描路径误差扩散](https://m.zhangqiaokeyan.com/academic-conference-foreign_meeting_thesis/0705018949233.html)；[纹理与色调感知变系数误差扩散](https://zrb.bjb.scut.edu.cn/CN/Y2016/V44/I9/41)。
- 积木/拼豆马赛克：[Legolization  referenced (arXiv 2505.05469)](https://arxiv.org/html/2505.05469v1)；[brickMosaic（最近色+RGB 暴力交换）](https://github.com/liangdabiao/brickMosaic)；[Legofy 量化流程](https://wenku.csdn.net/doc/wpc7q5x6f3)。
- 感知色空间：[CAM16-UCS＞CIEDE2000＞CMC＞CIELAB 一致性研究](https://m.zhangqiaokeyan.com/academic-degree-domestic_mphd_thesis/0203114270640.html)；[color-util 色差最佳实践](https://m.blog.csdn.net/gitblog_00386/article/details/148155175)；[调色板重着色凸包 (JCST)](https://jcst.ict.ac.cn/cn/supplement/60a07f1a-1074-4a0e-bbc8-9385271f0980)。