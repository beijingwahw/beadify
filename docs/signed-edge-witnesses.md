# An exact signed-edge recall witness: development only

A radius-two lock near source contours passed the small Canyon development example but still damaged Edison at the 24-color cap in the new study. That rule protects around source coordinates, not around the matching **chart evidence**. A 5-tap lightness blur plus Sobel derivative can depend on samples up to three cells away from the matched chart location, and the allowed one-cell displacement can move source and chart edge centers apart.

A new optional research policy preserves one exact existing target witness for every already matched reference contour point. For each reference edge, find previous-grid gradients that satisfy the identical published threshold, radius and signed direction rule. Visit the edges with the fewest witnesses first, then raster order. Choose the qualifying previous-chart witness whose clipped ±3-cell input stencil adds the fewest locked cells (raster-index tie break). Union these stencils with each other and with user locks. Such a target gradient keeps its exact values if its stencil never changes, even across a visual seam; material swaps remain within one physical board. Therefore the old supported reference edges remain matched and signed-edge **recall cannot drop**. Precision can still drop if unrelated new edges appear; still use the independent photo, inventory, mask and isolated-peg gates. More frozen pegs may prevent a useful suggestion, which is an acceptable negative result.

Pilot-only: compare original optional, fixed-radius retry and exact-witness retry on the two now-known cases (Canyon 29×22/24 cap; Edison 23×28/24 cap). A pilot is a test of the reasoning and development feasibility, not a fresh holdout or grounds for release. Keep both cases and decline to ship any broader fallback based on these data.

## Pilot

| Known hard photo / 24-color cap | Locked cells | Previously matched reference edges | Signed edge F1, original → witness | Physical isolated pegs, original → witness |
|---|---:|---:|---:|---:|
| USGS canyon 29×22 | 290 / 638 | 69 / 82 | 0.90143 → 0.91391 | 138 → 120 |
| Edison 23×28 | 187 / 644 | 25 / 82 | 0.46729 → 0.46729 | 124 → 100 |

Both cases passed the strict independent visual, contour and isolated-peg gates with physical board counts, the entire hole mask and every frozen peg intact. The 24-color Edison fixed-radius attempt had previously fallen to 0.37624. The witness improves these two **known** cases; it shows a mechanism worth assessing on unseen photographs, not validation of a generalized on-by-default retry. Signed recall is analytically protected by exact stencils and tested after arbitrary changes outside them. This is not a proof of better precision or build speed.

Reproduce with the two earlier asset manifests and `node tools/bench-signed-edge-witness.js FIRST_FIXTURES RETRY_FIXTURES OUT_DIR`. The [raw pilot](benchmarks/signed-edge-witnesses-pilot.json) includes original, old optional, fixed-radius and new witness measures together.
