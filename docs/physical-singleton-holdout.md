# Preregistered: reducing isolated pegs without touching stock

The inventory-only search failed in [the prior experiment](board-stock-swaps.md): a lower mathematical objective did not protect people from many additional isolated individual pegs. This follow-up compares actual chart invariants with a physical constraint at every proposed exchange.

The untouched fixture set (not in the previous workshop, contrast or wide-profile fixture sets) is hash-pinned in [the manifest](../tools/singleton-holdout-photos.json): Houston at night, close pink/green lady beetles, low-contrast Antarctic ice, and a vertical Sally Ride cabin portrait. Only technical comparisons; no original or portrait derivatives are redistributed. Reproduce the same physical 1/4-board, actual MARD 12/24-color budgets and current baseline, yielding 16 pairs per method.

Two variants share the original 3×3 visual cost, two alternating deterministic passes, no alpha edits and only neighbors on the same physical board:
- **Guarded:** accept an exchange only if the visual objective strictly improves and the local change does not create a net additional physical singleton.
- **Craft-first:** accept an exchange only if it removes at least one net singleton and the running visual energy is no more than 1.035× the original chart's energy. Do not run a separate second score to optimize these thresholds after seeing the results.

An isolated peg means a filled cell with no orthogonal same-color neighbor within its own physical board. Test each move's distinct neighborhood (the two positions and their orthogonal same-board neighbors) and independently rebuild counts afterward. Keep exact palette usage per board, overall peg count, mask, colors, dimensions, inventory counts and deterministic result; no new production entry point.

For each case to qualify, reduce isolated pegs by at least 10% and by at least 3 pegs; near ΔE00 may rise by at most .12, far ΔE00 by at most .15, and the existing signed edge F1 may drop by at most .025. As a safeguard a >.30 near rise, >.30 far rise or >.04 edge F1 drop is a material setback (any stock or singleton increase is an invariant failure). Discuss a new representative lab only if at least 8 of 16 cases qualify and no case has a material setback. Do not change the default based on this small test. Freeze gate and fixtures before evaluating results. Report all failures.

## Observed: take Guarded to a broader lab, not directly to the default

| Variant | Qualified | Material setbacks | Median reduction in isolated pegs |
| --- | ---: | ---: | ---: |
| Guarded | 16 / 16 | 0 / 16 | 27.7% |
| Craft-first | 2 / 16 | 0 / 16 | 50.4% |

Guarded reduced isolated pegs by 18.0–45.8% in these cases with identical board-by-board material counts. Worst measured near ΔE00 increase was +0.010; worst far increase was +0.022; worst signed-edge F1 change was −0.0013. Four-board ladybeetles at 12 colors fell from 325 isolated pegs to 176, while far error improved by 0.045 and signed edge F1 rose 0.099. Four-board ice at 12 colors fell 537→382, while far error rose 0.021 and edge F1 fell 0.0013. Guarded took a median 21.3ms across per-case medians (range 6.4–60.2ms) for the additional operation only on the test computer. Craft-first had larger reductions but usually made near color error too high for the preregistered threshold. All measurements, including tradeoffs, are in [the raw report](benchmarks/physical-singleton-holdout.json).

The count of independent subjects is **four**. Multiple board and palette budgets are useful repetitions, not sixteen distinct images. No real beads were built, no human preference or phone timings were measured, and transparency behavior is covered by algorithmic tests rather than this opaque photo set. An optional preview prototype and a broader camera-photo plus real-bead assessment are the next reasonable steps. Current production behavior is unchanged.

Re-run with the published photos hash-pinned above, Node 22.13+, and Pillow:

```sh
node test/run.js physical-singleton-holdout.test.js
node tools/bench-physical-singleton-holdout.js /path/to/new/fixtures /tmp/beadify-physical
```
