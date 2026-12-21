# Preregistered: improve spatial arrangement without changing any board's shopping list

**Question:** Starting with the existing Beadify chart, can strictly inventory-preserving bead swaps improve apparent contrast and reduce work? This is not a proposal to improve the print itself or force new colors on a user.

- [Liao, Direct Binary Search, IEEE TIP](https://doi.org/10.1109/TIP.2015.2449077) separates single-cell changes from positional exchanges. [E. Luci, Differentiable Search-Based Halftoning](https://doi.org/10.1111/cgf.70173) compares discrete search with a differentiable cost and demonstrates multi-color halftoning. [Binninger & Sorkine-Hornung, SD-πXL, SIGGRAPH Asia](https://doi.org/10.1145/3680528.3687570) explicitly supports small fabrication palettes. Their prompt/synthesis path is not used; generated details are inappropriate for this fidelity comparison.
- Use the four unchanged hashes in `tools/contrast-study-photos.json`, spanning low-light Earth-at-night, saturated Landsat terrain, close insect detail, and Apollo portrait. Baselines: current pipeline on 1 and 4 physical boards × 12 and 24 real MARD colors with its same output settings: 16 pairs. These are development fixtures, already used by another study. Require an independent held-out set before discussing any default change.
- **Constraints:** exact assigned color counts for each physical board (not just the whole image), dimensions, transparent-mask and occupied peg count. Restrict candidates to the four orthogonal/diagonal forward neighbors within a physical board; V1 uses two fixed row-major alternating passes, never examines a pixel outside the real grid. Freeze effective material colors, linear-light reconstruction, and low-pass/shape mix before computing any result. No public runtime changes.
- **Parameters V1:** rank exact cost change including fine and low-pass error, fixed separable 3×3 [1,2,1] blur with clamped coordinate boundaries, weighted color channels as Y/R−G/B−(R+G)/2 and weights 1.0/0.25/0.25. Fine error is 0.20 and blurred error 0.80 by squared energy. Accept only strictly improving joint change; do not filter metrics during the optimization. Record exact constraint violations and reject runs if any.
- **Independent score:** near ΔE00, two-stage low-pass far ΔE00, signed salient-edge F1, and physically isolated pegs (seams block same-color adjacency). For a case to qualify: far ΔE00 improves ≥0.08, near ΔE00 worsens by ≤0.15, signed F1 loses ≤0.015, and physical singleton share increases by no more than 0.003. Material setbacks: far error rises >0.30, signed F1 drops >0.04, or singleton share rises >0.02. Report all 16 rows and elapsed solve-only times, positive or negative. To advance to separate holdout, ask for ≥8 qualifying cases and zero material setbacks; no automatic product integration.
- Controls: input immutability, constant board histograms including alpha holes, inability to swap over a seam, unchanged symmetric flat-tone control, and independent rebuild of full objective at end. A single isolated good example is a lead, not a pass.

The reported color physics remains a software model; proof would require making real physical boards. Fresh CI and browser tests of the main workshop may continue in a different worktree; this is a separate offline research experiment.

## Result: reject V1, retain the test

All 16 paired cases preserved exact actual material counts separately within each board, and all 16 reduced the stated quadratic objective. Yet **0/16** passed the independent gate, **8/16** had a material setback, and none went forward to a holdout. See [all raw comparisons](benchmarks/board-stock-results.json). The median of each case's three candidate-only runs ranged from 1.87–50.01 ms (median case 12.43 ms) on the test computer; this excludes the existing conversion and does not measure a phone.

A good loss number did not necessarily produce a better physical workflow. The 4-board Namib 12-color chart improved signed-edge F1 by 0.156 (0.804→0.960) yet grew from 132 to 563 isolated pegs with exactly the same count of each color per board. With 24 colors the same chart went 129→594. For one-board Swallowtail with 12 colors, far error improved by 0.050 but near error got 0.525 worse, and isolated pegs went 70→96. None of these are reasons to change the default.

The next experiment should have a physical-aware objective or gate at each proposed move, not assume fixed inventory alone creates a simpler pattern. It should use fresh fixtures before evaluating a different acceptance rule. No new shippable solver is implied here.

Reproduce locally with Node 22.13 or later, Python Pillow, and the four linked and hash-pinned inputs from `tools/contrast-study-photos.json`:

```sh
node test/run.js board-stock-swaps.test.js
node tools/bench-board-stock-swaps.js /path/to/fixtures /tmp/beadify-board-stock
```
