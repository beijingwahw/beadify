# Experiment 2: A per-region color budget for easier assembly

Released only as an **opt-in** in the local candidate. The existing default and
classic slider are unchanged. Use “保轮廓，少孤珠” before generation, or try it
from the original-image comparison. The output reports the actual number of
isolated beads before/after and leaves total bead count, geometry, palette
budget and stock constraints intact.

## Constraint, rather than a ranking claim

The first guard could reduce scattered beads but worsen mean regional ΔE by
up to about 1.4 in a synthetic portrait at a legitimate color budget. In the
bounded version, every nonempty, grid-aligned 2×2 block may increase its
seed's linearly pooled CIEDE2000 error by at most 0.45. The code checks both
the screen/catalog palette and, if applicable, the measured physical palette.
The set of nonempty blocks is unchanged because the pass never changes alpha
or peg occupancy. Thus the block average and block P95 each inherit that same
upper bound (within floating-point tolerance), rather than the bound being an
empirical observation. The pass still costs quality in some images, and does
not promise to improve every edge. The estimate is not a physical print/viewer
trial.

## Independent portrait, sampled out of the development set

[NASA photograph of Gene Cernan in the lunar module](https://science.nasa.gov/resource/gene-cernan-in-the-lunar-module/).
Used only as a locally decoded benchmark input, not bundled with the product.
The NASA 512×512 JPEG bytes used had SHA-256
6fb0b6938c31d1220d5ccb4c12c1811b4612a95b76ff8bedf8cc076ed74b7e52.
Metrics as base / classic / bounded guard:

| Grid / cap | Isolated beads | Edge F1 | Regional mean ΔE |
|---|---:|---:|---:|
| 29 / 12 | 94 / 0 / 75 | .672 / .509 / .679 | 6.677 / 8.119 / 6.378 |
| 29 / 24 | 109 / 0 / 92 | .675 / .500 / .681 | 6.785 / 8.805 / 6.480 |
| 58 / 12 | 207 / 5 / 171 | .584 / .516 / .585 | 6.757 / 7.689 / 6.652 |
| 58 / 24 | 362 / 6 / 290 | .592 / .486 / .598 | 6.747 / 7.903 / 6.597 |

The moderate number of changes is intentional. On this holdout, aggressive
cleanup nearly eliminated singletons but erased more useful structure. The
bounded alternative changed fewer beads while retaining more documented detail.
At 48×48 in real Chromium, the included Earth sample under a 12-color cap
changed from 382 to 312 isolated beads and retained 2,304 occupied pegs and
valid PNG/A4 exports.

## Reproduce

    node test/run.js craft-clean
    node test/run.js worker
    node tools/bench-craft.js --photo --out /tmp/beadify-craft-bounded
    node tools/bench-craft.js --only-input --input /path/to/nasa-cernan.jpg --out /tmp/beadify-craft-holdout
    node test/workspace.browser.js --budget-only

The offline tool's five output columns are reference, unmodified pattern,
classic cleanup, contour-only cleanup and bounded contour cleanup. The JPEG
decoder is optional and uses Python/Pillow; it does not access the internet.
