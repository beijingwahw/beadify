# 预注册：同一张照片转 90° 再制图，会变成另一份造型吗？

查看或旋转已生成图纸不是本实验。实验是针对**重新生成**同一个裁切，先以 0/90/180/270 度喂给现有受库存限制的求解器，再把结果转回同一坐标观察。逐格不同不能自动算误差：扫描方向可以合理影响抖动；真正要量的是同一照片的近远色差、强轮廓和拼搭变化。选用正方形完整 29 或 58 格；这样板的边界、列数、色数和原始像素（准确置换）都不能解释差异。

[Jagmohan、Sehgal、Ahuja 的原始研究](https://experts.illinois.edu/en/publications/isotropic-error-diffusion-halftoning/)讨论单遍扩散常有的方向性，并以双遍构造对称扩散；[Chang、Alain 与 Ostromoukhov 的结构感知扩散](https://perso.liris.cnrs.fr/victor.ostromoukhov/publications/pdf/SIGGRAPH-ASIA09_saed.pdf)也考察局部结构；它有别于 [Pang 等的结构感知半色调优化](https://ttwong12.github.io/papers/structurehalftone/structurehalftone.html)。上述研究针对其半色调方法及示例，不是固定实物色板的拼豆验证。这个实验不移植它们的算法，也不假设现代低分辨率生成模型能保持物料和来源轮廓。

固定六张 [有可查来源的照片](../tools/symmetric-assembly-photos.json)（夜色、宠物、峡谷、城市、人物、花），EXIF 校正后按原比例最长边 ≤1024 取固定中心正方形，在线性光中一次采样，随后仅重排整数 RGBA 格。两种方形 × 12/24 色 × 六张共 24 个条件。每个条件先冻结允许的 MARD 色号和具体库存，再给四种方向用同一个快照。这里使用有限材料的精细/实体模型配置，不代表无库存限制的所有默认输出；没有已拼区域，不能用于把确认后的板重新配色。

比较两层：① 普通求解器的四份格值及共同坐标的近/远代理、带方向轮廓和物理板内孤珠；② 只从四个精确的起始输入方向中选择唯一的字节字典序最小规范方向，施加同一求解器并转回用户要求的方向。不平均或混合候选色。任意正确的唯一规范方向原则上给出方向一致性；它只是廉价、可复现的排序，不保证视觉更好。对称输入使最小项并列时不走该法，也不声称其对称性。先用棋盘、非对称小图和渐变控制验证旋转、逆映射、方形板号对应与规范唯一性。逐格一致性和视觉价值分别报告。

冻结行动门槛：只有基础四方向的远观 ΔE 跨度至少 0.20、或方向 F1 跨度至少 0.035 才算实质方向敏感。只有规范方向同时将最坏远观误差改善 ≥0.15，四方向平均误差不恶化超过 0.02，且相对原本未旋转的候选不额外牺牲近误差 0.12、远误差 0.15、带方向 F1 0.025 和每板实物孤珠（不多于 3 或原数的 7%，取较大值），才标为联合收益。所有色号/库存/遮罩几何要合法。至少四个收益设置、三张不同照片且无严重回退（近/远变差 >0.30 或 F1 下滑 >0.04）才研究新照片；不达门槛则保留数字、原算法和无需反复试旋转的临时结论。不改生产默认，不从这组已在本项目其他研究用过的照片推出普遍规律。

完整复跑使用本地夹具及 node tools/bench-quarter-turn-chart.js FIXTURES OUTPUT。试验只保留公开来源、已知 SHA、预算、库存约束和数字，不保存原照片或渲染。

## Result: an orientation effect, not an accepted canonical fix

Across six actual photographs and 24 fixed crop/board/material cases, 21 settings had a preregistered meaningful difference when the *same already sampled grid* was quarter-turned before conversion. At 29×29/12 colors for the street scene the maximum spread in far-view modeled color error was 1.26495 ΔE00; at 29×29/24 colors for that same photo the signed edge-F1 span was 0.24111. These are different budgets for one scene, not independent replications. All 96 oriented results used exactly the legal supplied physical set within the same caps; no materials were consumed from the shared source during the audit. This is not JPEG EXIF behavior, a new crop, the viewer's display-only rotation, or evidence of physical finish quality.

Unique canonical byte orientation reproduced exactly the same output after each inverse transform in the nonsymmetric cases. That did **not** make it a better conversion. It qualified in nine settings and four scenes under the independent worst-direction/mean/commonly displayed original checks, but eight settings across Cabin, Canyon and Ranger had at least one severe regression. Against the original direction the worst observed far-error increase was 0.66964 ΔE00 (Canyon 58×58/24), where near-error also rose 0.38236. The worst signed-edge-F1 decrease was 0.13056 (Cabin 58×58/24). Therefore do not patch runtime or treat canonical order as visually privileged. This audit freezes an identical sampled image and material pool, so texture/edge/stock-aware labeling and candidate choice deserve separate diagnosis; it does not isolate one phase such as error diffusion. A future study can compare representative directional *pairs* with an independent acceptance check on new photos, reporting added compute rather than assuming a four-way search is free.

[Full numeric record including rejected cases and synthetic checks](benchmarks/quarter-turn-chart-audit.json). No original or derived image grids included.
