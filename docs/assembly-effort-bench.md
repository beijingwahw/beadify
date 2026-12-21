# Exploratory check: isolated pegs vs different assembly habits

A swap policy may reduce isolated pegs without reducing the number of changes a maker sees when working row-by-row. Use the already evaluated four physical-singleton-holdout photos and the unchanged 1/4-board × 12/24-color settings to compare the same baseline, guarded and craft-first charts. This is an exploratory check of task surrogates, not a separate scene holdout and not human timing.

Record:
1. **Horizontal runs**: while scanning rows, one uninterrupted run of the same actual material color counts once. A new row, a board seam or a hole starts a new run. This models a strict left-to-right habit.
2. **Vertical runs**: the symmetric alternative within the same physical board, not a retiling of the design. This exposes directional bias.
3. **Color groups per row**: count a color once within a physical row segment, whether or not its positions are adjacent. This models using the guided row's one-color highlighting and placing every bead of that color before switching.

These are structural counters, not effort or seconds. Keep all cases, exact material counts per board, and show distributions separately. If either trend disagrees with the isolated-peg improvement, tell users what was actually measured instead of implying it is faster to build. A representative participant study would need counterbalanced order and real prints, like the current 29×19 A/B kit.

## What happened

| Candidate | Horizontal runs | Vertical runs | Distinct color groups per board-row |
|---|---|---|---|
| Physical guard (preview) | Lower 10/16; higher 5/16; median −1.14%; worst +8.75% | Lower 16/16; median −3.24% | Lower 9/16; higher 6/16; median −0.26%; worst +6.11% |
| Aggressive craft-first (not offered) | Lower 16/16; median −5.32% | Lower 16/16; median −6.63% | Lower 13/16; higher 2/16; median −1.05% |

The guarded 58×39 ladybeetle with 12 colors lost 149 isolated pegs but gained 96 horizontal runs, lost 32 vertical runs, and gained seven distinct color groups per board-row. These are 16 repeated budget combinations on **four photos**, not 16 independent scenes. The aggressive variant's lower run counts do not redeem its earlier visual gate failure (2/16 passed). Keep the preview optional and describe fewer isolated pegs, not assembly speed or universal ease.

Reproduce with `node tools/bench-assembly-effort.js FIXTURE_DIR OUT_DIR`. The runner uses the same hash-checked photo files, settings and already released candidates, and aborts if their original photo/stock statistics change. See [the complete paired results](benchmarks/assembly-effort-holdout.json) and the [physical guard study](physical-singleton-holdout.md).
