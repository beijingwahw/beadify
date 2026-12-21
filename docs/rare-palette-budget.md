# Should a rare but connected detail earn a place in a physical color palette?

## Frozen protocol (before any comparisons)

A low-budget palette can leave the colored rim of a flower, lit windows, or an eye highlight without a distinct bead color. A mistake in the other direction promotes one JPEG fleck into an entire color that somebody has to buy. Decide whether a bounded, local, CPU-only refinement helps before adding any option.

[De Senneville and de Senneville, PAPify (Nov. 2026 preprint), appendix C](https://arxiv.org/html/2611.40102v1) weights samples in less common 32-wide RGB bins more heavily in one palette-extraction mode. It uses a generative diffusion prior and a model judge for part of its visual comparison; its fixed palette projects exactly, but coarse projections can still merge or erase small objects (appendix G). It does not prove that an actual photo, physical plate, or brand's stock benefits. [Gerstner et al.](https://cragl.cs.gmu.edu/pixelate/journal.html) demonstrate why jointly reasoning about feature placement and quantization can help; [Liang et al., CVPR 2024](https://openaccess.thecvf.com/content/CVPR2024/papers/Liang_Deep_Generative_Model_based_Rate-Distortion_for_Image_Downscaling_Assessment_CVPR_2024_paper.pdf) separate information retained from perceived appearance. We do not run diffusion, use a model judge, or claim equivalence to these methods.

- Keep cropped pixels, linear area sampling, physical MARD-96 colors, real board grid, and the same production dither/appearance/adaptive solver fixed. Change only the allowed size-K set. Compare the normal production set, a uniform-weight exact-exchange search to control for extra optimization, capped inverse-bin-frequency exchange, and an exchange giving the same boost only to rare RGB bins with at least 3 four-connected cells within a board. Start at the real baseline set; at most three single swappable stock-legal changes. Freeze a second-variant reserve for experimentation rather than tune this protocol to early plots.
- Use all five pinned original photos in `tools/workshop-photos.json`, 1 board/8 colors, 1 board/12 colors and 4 boards/12 colors per photo (15 matched cases). A second opt-in legality check marks fixed known material indices unavailable; choose none of them. Synthetic fixtures add tiny real-color 2×2 details, long thin details, and an isolated distractor on multi-color backgrounds at different position phases. These are failure-mode probes, not added at weighting-tuning time.
- Score the common source independently with normal and peripheral local Delta E00, overlapping far-color error, signed-edge F1, and isolated pegs partitioned by actual 29-hole plate boundaries. Rare-source-region error is diagnostic only because its bins resemble the treatment; report every matched case, synthetic distractor, and setup time. Use the same starting source for all solutions. Do not draw conclusions about people from JPEGs or machine measures.
- A variant qualifies a real case if rare-region Delta E gain is >=0.30, global near penalty <=0.25, far penalty <=0.10, signed F1 drop <=0.015, and physical isolated share grows <=0.01. Acceptance would require at least 9 of 15 cases, improvement over uniform exchange, and zero severe real failures: far +0.30, edge F1 -0.035, or isolated share +0.02. Zero color-cap or unavailable-stock violations are mandatory. This experiment alone cannot justify a new default.

## Result: do not add a mode or change the default

Node 24.24.0 ran all 15 matched photo cases, all three synthetic positions and the unavailable-material check (76 conversions total). Every selected and used material stayed within the declared cap and no unavailable index was used in the stock run. [All matched rows, exact selected/used palette indices and timings](benchmarks/rare-palette-budget.json):

| Extra rule vs production | Eligible cases (need 9/15) | Severe failures (need 0) | Median gain on rare regions, Delta E00 |
| --- | ---: | ---: | ---: |
| Uniform exchange | 0/15 | 5 | 0.000 |
| Bounded rare-bin weighting | 1/15 | 3 | -0.001 |
| Connected rare-bin weighting | 0/15 | 4 | 0.000 |

The real night scene is an important failure case: all three changed sets reduce overlapping far-color error slightly (16.172 → 16.127), but same-scale signed-edge F1 falls from 0.516 to 0.160 under eight colors. On the one-board portrait, the ungated rare-bin variant reduces local rare-region error by 0.354 but signed F1 falls from 0.297 to 0; this is a thresholded edge-metric result, not a claim that every outline disappears visually. On the one-board Earth with eight colors, uniform and supported exchange both improve nearby Delta E00 13.408 → 12.546 while far error increases 4.738 → 5.563. Do not let a lower pixel-wise score select the chart that people will see from across a room.

On two of three synthetic positions nothing changes. On the third, both rare variants reduce the intended colored-detail error 25.457 → 15.269 and physical singleton share 9.99% → 7.49% without making the isolated distractor more prominent. That proves the adjustment can act, not that it generalizes. These shared-host timings and a five-photo decision are not a mobile or maker study. A good next independently testable direction is to constrain a candidate **after** the ordinary near/far solve with full-source board-wise edge recall and stable physical color codes, rather than using rare-bin weights as sole judgment.

Reproduce: download or copy the four optional files named in `tools/workshop-photos.json` (the fifth is the checked-in Earth image). The runner validates every source hash before accepting it. The report contains numerical data only, no photos.

```sh
node tools/bench-rare-palette.js /path/to/photo-fixtures /tmp/rare-palette-report.json
```
