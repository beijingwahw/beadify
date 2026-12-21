# Mean-preserving contrast and fixed-color beads: registered experiment

[Cao et al., 2026](https://doi.org/10.12792/jiiae.14.134) enhance pixel saliency by moving paired colors in opposite directions while retaining their average. Their enhanced checker pattern and saliency metric are not evidence that a fixed real bead palette is more faithful or easier to build. [Differentiable Search Based Halftoning, 2025](https://diglib.eg.org/items/dd81b482-443b-4623-ab20-d4fefeaaa6f1) motivates separate tone/structure objectives under a discrete dot or color constraint; this experiment does not implement or replicate its optimization.

Before computing any diagrams, fix the four held-out official image sources, file hashes, 1/4 physical board and 12/24 color ceilings, and three variants:

1. Reference: linear-light area averaging and existing Beadify CROWN/adaptive with Floyd–Steinberg, stock off, same actual 96-color MARD palette, no cleanup.
2. A contrasting checker: horizontal cell pairs move in equal and opposite linear-RGB directions according to parity. Move 10% of the available per-channel gamut margin. This is a conservative paper-inspired ablation, not the paper implementation.
3. Preserve polarity: choose horizontal or vertical pairs independently within each non-overlapping 2×2 target tile according to the greater total lightness difference. Adjust only existing 1.5–12 L* transitions. Use an equal and opposite neutral RGB offset: 35% of the linear-luminance difference, at most 0.020 and capped by the joint gamut margin. Average linear RGB is unchanged before 8-bit encoding; neither variant changes the board dimensions or introduces new catalog entries. Edge cases in odd dimensions do not invent neighbors.

Score every printed-grid variant against the same original, unmodified area-sampled reference, not its contrast-enhanced optimization target. Report near ΔE00 mean/P95, Gaussian-overlapped far-field mean/P95, signed edge retrieval and precision with one-cell tolerance, and singleton counts under physical board boundaries (an adjacent bead across an acrylic seam does not support that board). Use two deterministic runs per setting, rotating order where possible; report solver times as local observations only. All methods must have zero physical-board/actual-color violations. An individual contrast result qualifies only if signed edge F1 improves ≥0.020, precision loses ≤0.020, far color error worsens by ≤0.100, near error worsens by ≤0.150, and added physical singleton share is ≤0.005 of cells. To consider changing the default, require at least 12 of 16 qualified cases and no material (>0.30 far ΔE or >0.02 singleton share) regression. No threshold tuning after results.

Exact source URLs/hashes in tools/contrast-study-photos.json. Photos are test-only, not included in output packages. Scope: the official portraits are for technical testing only; no endorsement use. This is a small study under one catalog, not a user study or universal aesthetic ranking.

## Results, without changing the registered gate

All 48 final patterns (16 original plus 32 alternatives; 96 timed solver passes) obeyed the actual board and MARD color ceilings. Each candidate returned the identical palette index array in its two repetitions. Contrast preprocessing held pair means to approximately 1.1×10⁻¹⁶ linear RGB before 8-bit rounding; the maximum pair/channel average perturbation after rounding was 0.00375. That does **not** constrain the subsequently chosen plastic colors.

| Variant | Qualified cases | Material setbacks | Keep out of default? |
| --- | ---: | ---: | --- |
| Checker | 2 / 16 | 6 / 16 | Yes |
| Existing-edge (signed) | 0 / 16 | 1 / 16 | Yes |

- In the four-board, 12-color Namib image, the checker treatment improved signed edge F1 by 0.084 and far color error by 0.071 ΔE, but physical isolated pegs increased from 132 to 1,078 (of 3,364). This is a case where visual structure scores alone would recommend a poor craft pattern.
- In the one-board, 12-color Namib result, far color error fell by about 1.50 ΔE but isolated pegs rose from 53 to 152 (of 841). The signed variant kept more structure intact but still raised the same count from 53 to 69 and did not improve measured signed edge F1.
- Both qualifying checker cases were 12-color crops of the **same** Cernan image: one and four boards. The one-board edge F1 gain was 0.022, far cost was +0.038 ΔE, and isolated pegs fell 101→96. One source image is not a sound basis for a new default.

There was **no change** to production sampling/quantization. These results do not contradict the original paper's pixel-saliency claim: local edge contrast on a screen is not the same as honoring the source's edges, staying in the true palette or making each board easier to build. The two candidates were our own pre-quantization experiments, not replications of either paper. Timing samples record this shared computer only, not mobile p95.

```sh
node tools/bench-pair-contrast.js /your/fixed/photos /tmp/beadify-contrast-results
python3 tools/render-pair-contrast-sheet.py /tmp/beadify-contrast-results/pair-contrast-results.json /tmp/beadify-contrast-results/pair-contrast-grids.json /tmp/beadify-contrast-sheet.png
```

See the raw numbers in benchmarks/pair-contrast-results.json. The rendering script omits the portrait and uses catalog RGB in its sketched thumbnails; physical color comparisons in the report use the modeled effective bead colors.
