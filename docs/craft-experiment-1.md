# Experiment 1: Preserve true detail while removing isolated beads

Status: **offline experiment only**. No conversion defaults or live sites changed.

A solitary dark bead can be a speck or an eye. The classic cleanup only sees
neighbor labels. This prototype joins a neighboring label when the added
per-cell ΔE is bounded, the move does not erase a source-supported CIELAB edge,
and the move does not increase inventory debt. It cannot invent a color or fill
a transparent cell. Each change removes at least one singleton: the selected
cell had no neighbor of its old color and acquires one of its new color.

Reproduce: node tools/bench-craft.js --quick --photo --out /tmp/beadify-craft.
The optional NASA JPEG decoder uses Python/Pillow; the other four fixtures
need only Node. All input is local and deterministic. The comparison starts from
the same pipeline result. The edge metric is exact-position F1 over orthogonal
CIEDE2000 threshold crossings (threshold 9), not a human preference score.
Group ΔE is 2×2 linearly averaged, calculated against raw catalog RGB rather than
a physical finished object. The separate invariant test checks transparency,
existing palette indices, stock debt and monotonically fewer singletons.

Measured at 29 columns (MARD 96 active, requested color limit 12). All numbers
are base / classic cleanup / guarded cleanup:

| Fixture | Singleton beads | Edge F1 | Group ΔE | Colors from the base |
|---|---:|---:|---:|---:|
| Portrait | 105 / 0 / 10 | .282 / .294 / .322 | 8.098 / 9.044 / 8.669 | 39 |
| Transparent lines | 84 / 0 / 4 | .309 / .281 / .366 | 5.489 / 6.362 / 5.971 | 21 |
| Flat gradients | 14 / 0 / 1 | .151 / .139 / .157 | 6.189 / 6.219 / 6.206 | 22 |
| Coast structure | 95 / 5 / 15 | .299 / .302 / .373 | 6.189 / 8.256 / 7.286 | 19 |
| NASA Earth | 223 / 5 / 53 | .673 / .549 / .716 | 5.965 / 7.961 / 6.287 | 40 |

**Release blocker found:** the existing full pipeline exceeds the requested
12-color limit in every row. The prototype cannot add a color, but cannot
retroactively make that initial result compliant. This is a diagnostic comparison,
not evidence of improvement under a hard 12-color budget. Fix and verify the
budget first, then rerun these fixtures and a fresh holdout. The guarded pass
is more faithful than aggressive cleanup on these cases, but slightly increases
group ΔE relative to no cleanup. That tradeoff should remain a visible choice.
