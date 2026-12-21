# Row-coherent fixed-stock refinement: confirmatory holdout

Question: can a maker opt into fewer isolated pegs without adding horizontal color breaks? A [previous exploratory measurement](assembly-effort-bench.md) found the existing guarded option added horizontal runs in 5 of 16 budget cases. There were only four distinct photos. This new check uses four different, hash-pinned sources selected by scene category before generating any candidate chart. Run counts are structural surrogates, not build time.

Keep the released baseline and original guarded comparator unchanged. Extend the same deterministic two sweeps, no continuous tuning, no extra color, board, placement, or physical hole. Test two policies:

- **horizontal**: same exact local image-energy decrease and nonincreasing board-local isolated-peg count as the older guard; reject if the changed bead placements would add any horizontal run within an individual board during that move.
- **horizontal + groups**: the above and never increase the sum of distinct material-color groups within the changed board rows during a move. This is an alternative for the in-app habit of placing a color's entire row set before switching.

For the same MARD 1/4-board × 12/24-color grid setup, compare each against baseline on 16 settings across four distinct original scenes: supported portrait/skin contrast, saturated produce, a subdued landscape, and a dark bright-edge telescope image (not a typical camera scene, explicitly a stress fixture). No people photos, government/agency marks, or third-party images will be published with the repo; only provenance and measurements. A method earns further review only if all 16 are exact on each board's inventory and openness, all 16 preserve its strict counters, zero cases exceed the old independent material fidelity limits (near +0.30, far +0.30, signed edges −.04), and at least eight cases pass the original perceptual/isolated-peg qualification **and** reduce horizontal runs by at least three or 1% of baseline, whichever is larger. Report both counter trends, all failures, and actual timings separate from image preparation; visually inspect representative charts but do not claim measured human ease. No default/production optimizer change in this experiment.

## Result

| Candidate | Joint gate | Severe photo/edge regressions | Median horizontal runs | Median row color groups | Median vertical runs |
|---|---:|---:|---:|---:|---:|
| Older optional guard | 8/16 | 0/16 | −2.56%; 4 rose | −0.40%; 4 rose | −3.33%; 3 rose |
| Horizontal | 16/16 | 0/16 | −13.24%; none rose | −3.68%; none rose | +4.61%; all rose |
| Horizontal + groups | 16/16 | 0/16 | −13.09%; none rose | −5.28%; none rose | +4.66%; all rose |

All charts retained exactly one budgeted color count per material on each original board and exactly the same holes. The horizontal + groups candidate reduced isolated pegs in all trials (11.9% to 45.5%, median 22.5%); worst near ΔE change was +0.111, far +0.046, and signed edge F1 −0.020. In the USDA produce case at 40×58/12 colors, the older optional guard added 46 horizontal runs; the new candidate removed 73 while preserving material counts. Vertical runs on that chart rose by 52. The strongest worst-case vertical increase was 9.20%. These are repeated budget settings across four distinct scenes, and placement times or person preferences have not been observed. A visually convincing local comparison isn't evidence of a universally easier assembly method. Keep both new variants off by default and out of this runtime. A next independent experiment should constrain both orientations, or explicitly tailor a candidate to the maker's existing row-by-row workflow and evaluate on fresh prints.

Measured on one shared development CPU, median isolated refinement was 19.4/13.0/15.3 ms; this excludes solver/preparation time and isn't a device performance claim.

**Reproduce**: retrieve the originals listed in [the hash-pinned fixture manifest](../tools/row-coherence-photos.json), install Pillow for fixture decoding, then run `node tools/bench-row-coherence.js FIXTURE_DIR OUT_DIR`. See [all cases and failure flags](benchmarks/row-coherence-holdout.json). The generated scratch grids and any chart preview that reconstructs third-party photos are not distributed.
