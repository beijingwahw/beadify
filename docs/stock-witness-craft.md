# Preregistered: can stock-safe edits save real pegs without touching contour witnesses?

Previous stock-safe local refinement reduced isolated pegs but damaged a few important outlines. Rather than loosen the previous near-color/clarity gate, this separate experiment asks a narrower craft question: can the maker get at least 15% fewer isolated pegs with virtually unchanged appearance, while every inventory bin remains feasible? It uses the same 20 development settings, not a new holdout or a claim of human speed.

Keep the same finite stock distribution and production chart already chosen. Use the existing signed-gradient witness support of the actual stock-feasible chart (not the unlimited-stock ideal). Lock every peg of a chosen 7×7 support inside the old signed-gradient estimator, including areas around a contour. For any proposed recolor the stock cap must be checked before scoring; swaps may not move a locked peg. Use the physical-board singleton metric internally and the same APEX neighborhood and search schedule as before. Its whole-chart metric caps remain in force. The first variant locks witnesses only. The second also locks every third row of the first physical board as a deterministic stand-in for a maker's confirmed rows. No exact total usage promise is made outside those locked rows; the per-material global capacities remain hard.

Craft gate (separate from the prior fidelity-focused gate): at least 15% and at least three fewer board-local singles, mean near ΔE00 rise ≤0.15, near P95 rise ≤0.35, mean far ΔE00 rise ≤0.15, signed edge F1 drop ≤0.010, unchanged marks under every lock and every hard stock cap; no severe flags from the previous trial. Require ≥14/20 if advancing to independent unseen validation. A fitted witness is a sufficient local stability condition for selected positive edges, not an overall perceptual or F1 guarantee; new false positives can still appear elsewhere. Complete every test and keep the original if the full gate fails.

## Complete result

| Candidate | Pass | Severe | Photo categories in pass set | Median signed edge F1 change | Median board-local singleton change |
|---|---:|---:|---:|---:|---:|
| Lock actual contour witnesses | 11/20 | 0/20 | 4/5 | 0.000 | −23 |
| Lock contour witnesses and simulated already-confirmed rows | 5/20 | 0/20 | 3/5 | +0.005 | −10 |

Every case obeyed its global stock caps and left every locked peg unchanged. In 58×58 Earth/24, locking 924 witness-support cells cut isolated beads from 818 to 652 with slightly higher signed edge F1, without re-spending a bin. The night cases did not qualify, and neither overall result reached 14/20. This is not a released feature or human assembly trial. The results do show why positional constraints helped: they removed the severe edge cases of the preceding stock-refinement experiment at the cost of leaving more of the chart untouched. A real already-built chart needs stronger evidence than our simulated third-row lock.

The raw report is `docs/benchmarks/stock-witness-craft.json`. In a disposable research checkout, run `git apply --unidiff-zero docs/benchmarks/stock-witness-craft-experiment.patch` (it includes the stock-refinement flags), then `BEADIFY_CAP_WITNESS=1 node tools/bench-stock-capacity.js FIXTURE_DIR OUTPUT_DIR`. Application APEX remains unchanged in the report branch.
