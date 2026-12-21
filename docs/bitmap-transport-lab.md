# Large image readback: browser-engine acceptance gate

Question: can transferring the already-decoded workbench canvas as an `ImageBitmap` drag the last full-resolution readback off the UI thread without touching one peg? Keep the current RGBA worker as the control. This is about preserving canvas *readback* and material output, not decoding a second version of a camera photo. The [HTML bitmap](https://html.spec.whatwg.org/multipage/imagebitmap-and-animations.html) and [canvas standards](https://html.spec.whatwg.org/multipage/canvas.html) explicitly allow implementation-specific defaults and note that premultiplication can be lossy. Feature detection alone is not a proof of byte parity. The [Long Tasks threshold](https://wicg.github.io/longtasks/) also means a reported zero is “no observed task of 50 ms or more”, not zero work.

First test the actual file-picker source with NASA [AS17-148-22727](https://eol.jsc.nasa.gov/SearchPhotos/photo.pl?frame=22727&mission=AS17&roll=148) (4400×4600 original SHA-256 `94d529d4338a5e9a227a5f4cacf332e89c180c5414d185ee7eb0c48a61a5a7e5`) and USDA [D4114-1, honey bee and zinnia](https://www.ars.usda.gov/oc/images/photos/featuredphoto/jun21/honeybee/) (2707×1800, tagged JPEG, manifest SHA). Neither fixture is to be embedded in this repository or served outside local verification. Include a deterministic soft-alpha pattern with hard holes, a P3-tagged synthetic source composited into the ordinary sRGB canvas, and capped outputs with and without a soft cutout. The WAS/IS control and candidate for each scene run in the same browser, using the same source pixels, not cross-browser JPEG comparison. Each of Chromium, Firefox and WebKit must produce identical workbench RGBA, capped rasters, and 29/58 grid samples for every fixture. If any differ, no general bitmap path advances. We will report alternate Alpha/color conversion options even if different.

Separately, production adoption needs exact output grids and physical A4 PDF bytes on both real imports, a safe raw path after missing/failed bitmap support, and actual cancel/restart/offline injection. Five alternating page runs per side in Chromium, 390×844, 4× CPU throttling: on both real imports require at least 30% lower median worst qualifying main-thread task on the preparation window (or an absolute 40ms improvement) and no >10% total preparation slowdown. Resource tests run independently of the post-signoff matrix; never use a single best run. This is an estimate under emulation, not physical phone timing. If an exact candidate falls short on memory/time or an engine, record the negative result and keep production unchanged.

## First acceptance gate: paired byte equivalence

All 12 same-engine cases passed for default `ImageBitmap` and the explicit no-conversion/no-premultiply options. The full workbench canvas, capped raster, optional cutout raster and two grid buffers with/without cutout matched byte for byte within the same engine. The synthetic color test observed an actual P3-to-sRGB context only in Chromium; Firefox fell back to sRGB, and this Linux WebKit build did not expose an identifying context value. No browser-to-browser equality (or hardware Safari equivalence) is inferred. Shared machine one-run timings in the raw JSON are diagnostic and not the production gate.

```sh
BEADIFY_BIG_PHOTO=/path/to/AS17-148-22727.JPG \
BEADIFY_ZINNIA_PHOTO=/path/to/D4114-1.jpg \
BEADIFY_RASTER_BROWSER=chromium \
BEADIFY_URL=http://127.0.0.1:3000/ node tools/browser-bitmap-transport.js
```

The same harness runs with `firefox` and `webkit` when their local browser dependencies are available. Output is preserved in `docs/benchmarks/bitmap-transport-parity.json`. This lab did not alter the product.

## Workbench A/B: keep the incumbent default

Five pairs per input, alternating order, same 390×844 Chromium 158.0.8127.0 with 4× CDP UI simulation. Both checked the **actual** resampled Worker-input bytes, indexed color grid, and downloaded A4 PDF bytes for each pair. Every output matched exactly. Rejected/failing creation, missing API, transfer rejection, synthetic worker-read error, canceled late adoption/retry, and full offline reload then PDF all returned exactly the same 29×19 chart on the tagged USDA input. There was no non-loopback photo or API traffic. This is emulated Linux Chromium, not phone hardware or Safari battery/memory testing.

| Source / workbench size | Median longest preparation task: raw → bitmap | Median preparation elapsed: raw → bitmap | Median total generate: raw → bitmap | Frozen gate |
|---|---:|---:|---:|---:|
| Apollo 17 / 3918×4096 | 887 → 281 ms | 1754 → 1203 ms | 3242 → 3131 ms | passes |
| USDA bee/zinnia / 2707×1800 | 220 → 243 ms | 782 → 766 ms | 2131 → 2039 ms | fails |

The smaller image's median worst task did not improve, so the general path **does not advance**, even though the source buffers and outputs are exact on sampled inputs. The current live product stays with raw RGBA. A future narrowly gated experiment would need fresh high-megapixel photos, independent wide/tall content, and peak memory—not a post-hoc threshold chosen only to fit Apollo. Preserve both the failure and raw values in [the performance JSONL](benchmarks/bitmap-transport-performance.jsonl). The patch is not applied here. On the original research parent `0bdab7a`, apply it only in a disposable checkout with `git am`. To reproduce from a clean source archive while preserving the current generated assets and lint registry, initialize a disposable Git checkout and run `git apply --exclude=public/sw.js --exclude=eslint.config.js docs/benchmarks/bitmap-transport-candidate.patch` followed by `node tools/bump-version.js`. For that experimental server, use `BEADIFY_BASE_URL` and `BEADIFY_URL` for the separate raw and candidate loopback URLs plus the two source file variables above, then run `node tools/browser-bitmap-performance.js`. `node test/bitmap-recovery.browser.js` tests the candidate only.
