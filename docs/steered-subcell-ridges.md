# Preregistered pilot: opposite-flank thin detail before bead selection

A narrow dark wire and a hard boundary are different evidence. [Steger's original TPAMI research](https://doi.org/10.1109/34.659930) distinguishes a line from an isolated ridge by modeling its flanks. [Öztireli and Gross use a different, perceptual downscaling objective](https://cgl.ethz.ch/publications/papers/paperOzt15b.php); [SD-πXL](https://igl.ethz.ch/projects/sd-pixl/) instead supports image-conditioned generation in a limited palette. This research uses neither their model, optimizer, nor learned prior. It asks whether sparse evidence directly present in a photo is worth emphasizing without changing the physical color budget or inventing unsupported texture. It follows the prior negative [strict shared-edge pilot](coherent-subcell-sampling.md).

Use exact linear-light area samples at 1× and 4× in the target geometry. The proposed rule, frozen before viewing output: consider normals at 0°, 45°, 90°, 135°. At a fine pixel with alpha ≥230, use both opposite flanks two fine indices away; require both have alpha ≥230, equal contrast sign on each side of the center, at least 0.10 linear luma on each flank, and weaker/stronger contrast ≥0.40. Require a same-sign matching direction at both ±2 tangent knots, with up to one fine index of normal drift at each knot. A coarse cell qualifies only if fully in the opaque analysis population (all 16 alpha ≥230), one polarity has between 1 and 6 qualifying knots, and there are no opposite-polarity knots with ≥75% of the strongest response. Average the selected fine RGB values in linear light, require a signed difference ≥0.055 from ordinary area, and blend 40% with a max absolute luma shift of 0.12. Do not change alpha. This is a directional witness, not a claim of true subpixel annotation or line extraction. Compare against exact area and the previous coherent and ungated pilot methods, where O(4×) rather than a globally optimized competition is sufficient.

Tests: 48 analytic 29×29 lines: previous four incl vertical plus four out-of-development slopes, three phase offsets and both luminance polarities. Use the same width .25 peg, coverage threshold .16 and fixed physical MARD-96 plus 12 colors as the old pilot. Separately all budgets 1/4 plates × 12/24 colors on six independent photos `tools/symmetric-assembly-photos.json` (24 paired photo/budget settings; only six distinct photos), no use of them for tuning. Negative unit controls: flat, single unsupported impulse, hard opaque step with aligned and off-phase edge, and alpha boundary plus equal alpha bytes. Keep exact board/peg/color bounds. Do not display or ship recommendations from this pilot alone.

Advance only if median dark signed-feature F1 rises ≥0.05, bright median changes by ≥−0.02, paired median false-positive rate grows ≤0.01 in each polarity, median photo signed-edge F1 improves ≥0.003, ≥17/24 photos/budgets preserve near ΔE ≤+0.25, far ΔE ≤+0.10, signed edge ≥−0.015, and isolated share ≤+0.02, and none is severe (far ΔE >+0.40 or signed F1 <−0.08). Include all misses, axes, alpha checks, timings and original attribution. This pilot alone provides no physical assembly times or claim about the best style.

## Outcome: useful geometric witness; rejected as a general photographic sampler

Seven negative controls passed without changing any bytes. In the paired synth test the directional rule rescued many known dark lines, including the four undeveloped orientations (median dark F1 uplift **+0.55398** overall and **+0.60859** holdout). Bright lines also improved at the paired median (+0.05342), but an apparently easy 45° bright line dropped 1.00000→0.68657 at individual phase 0.15. Median synthetic false-positive gain was +0.00733 for bright and 0 for dark lines. Dark-line success therefore does not establish that a photo gains real detail.

| Same physical MARD-96 solver | Median dark-line ΔF1 | Median bright-line ΔF1 | Median photo signed edge ΔF1 | Qualified photo settings | Severe photo settings |
|---|---:|---:|---:|---:|---:|
| Linear area control | 0 | 0 | 0 | 24 / 24 | 0 |
| Previous 2× shared-edge gate | 0 | 0 | 0 | 13 / 24 | 0 |
| Previous 2× ungated blend | +0.19539 | 0 | +0.00087 | 7 / 24 | 0 |
| New 4× opposite-flank witness | **+0.55398** | +0.05342 | **−0.00960** | **7 / 24** | **5** |

There were no alpha, permitted-color, board-budget or grid-size failures. On the one-board/12-color National Park Service canid, edge gain was −0.15573 accompanied by near ΔE +1.07021 and isolated share +0.08405, even though far ΔE was better (−0.49262). On the one-board/24-color Chicago scene, edge loss was only −0.00254 while far ΔE worsened by +0.48031; checking edges alone therefore would not protect most view distances. Directional samples changed color data in every one of the 24 photos/budget settings. Median sampler-only time was 18.14 ms versus 4.42 ms (one shared host, not total wall time or a device metric). The prior default is unchanged. Do not retune on these same scenes and call them a holdout. Future work could use a line witness solely as a reviewer of candidate charts and demand a paired color/edge check, before trying bright or dark line rescue as a user-facing toggle.

```sh
node tools/bench-steered-subcell.js /path/to/pinned-public-photos /tmp/beadify-steered
```

[All paired results](benchmarks/steered-subcell-ridges.json) are saved independently of the fixture images. See the signed photo provenance and checksums in `tools/symmetric-assembly-photos.json`.
