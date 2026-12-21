# Can both assembly directions improve together?

The [independent horizontal study](row-coherence-bench.md) passed physical and image checks but increased vertical color runs in all 16 settings. Test two principled interventions with the now-known four row-coherence media files as **development**, not another held-out confirmation:

1. **Two hard local guards:** in addition to the unchanged perceptual-energy and isolated-peg rules, no individual swap may increase horizontal **or** vertical runs.
2. **Two stock-like ledgers:** each swap may trade formerly saved runs between directions, provided the horizontal and vertical totals never exceed their original counts, and the sum of the two directional counters never increases. The same image and isolated-peg rules apply. Keep exact source, holes and per-board palette.

Keep prior chart results exact. A candidate that cuts isolated pegs and passes the prior quality gate, reduces both orientation counts by max(3, 1% each) in at least 8 of the 16 known settings, never increases either counter, and never hits the previous severe visual thresholds is worth a fresh real-photo holdout. Also report whether distinct colors per board-row still grow; a gain in these computational surrogates is not a measured improvement in manual build time. No production behavior changes. No visual holdout substitution.

## Development result

| Candidate | Joint gate | Median horizontal runs | Median vertical runs | Median board-isolated pegs |
|---|---:|---:|---:|---:|
| Older optional guard | 6/16 | −2.56% | −3.33% | −27.18% |
| Horizontal + groups | 0/16 | −13.09% | +4.66% | −22.52% |
| Two strict local guards | 15/16 | −5.27% | −4.67% | −20.08% |
| Two capped ledgers | 15/16 | −6.31% | −6.30% | −27.83% |

Both symmetric methods reduced actual physical runs in both orientations on all 16 cases, with zero severe visual regression or changes to physical color counts/holes. One case failed the stricter visual gate for each (keep the exact failed measurements in the report). Per-row color groups can still increase (three cases strict, four ledger); more regular adjacent runs do not subsume every assembly strategy. The two-ledger candidate has comparable joint pass rate with stronger median improvement in both directions and isolated pegs, so only it advances to the new holdout. No manual build time measured, no runtime changes.

Reproduce with the same [photo manifest](../tools/row-coherence-photos.json) and `node tools/bench-row-coherence.js FIXTURE_DIR OUT_DIR --two-axes`. The executable checks the archived base, horizontal + groups, and older guarded results bit-for-bit in measured scores and swap counts before comparisons. See [all development results](benchmarks/symmetric-assembly-development.json).
