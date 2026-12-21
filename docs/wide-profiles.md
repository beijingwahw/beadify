# Wide camera profiles and real material colors

The preregistered question is whether keeping hue and chroma in a wider working space until downsampling improves the actual MARD chart, not whether wide-gamut screen pixels are more vivid.

Fixtures are four [official WebKit color examples](https://webkit.org/blog-files/color-gamut/) with pinned hashes: an untagged JPEG published as the sRGB control, two images carrying Display P3 profiles (flower and a previously untested Iceland scene), and one ProPhoto bouquet. They are technical examples only and are not redistributed in the study or product.

A real Beadify file input yields the normal sRGB source. Alternative “late” reads back the same image in Display P3, downsamples in that linear-light coordinate system, and only then converts/clips to sRGB; solver settings do not change. Alternative “direct” matches each P3 reference cell independently against the same actual subset of MARD colors used by the baseline. The Display P3 readback is also the comparison reference, so the ProPhoto result is only a P3-captured proxy for the wider original; the study cannot see additional ProPhoto colors beyond that.

Lock 1/4 physical plate caps and 24 real color labels at most. Use independent D65 Lab conversion, average far ΔE00 after overlapping two-stage low-pass filtering, near ΔE00 and physical singletons per plate (no neighbor support across a seam). A wide case qualifies only if near color error improves ≥0.100, far color error improves ≥0.050, and isolated pegs grow by at most 0.005 of cells. The default would require at least 4 of 6 wide cases qualifying and no material (>0.300 far error or >0.020 singles share) regression. The sRGB cases are diagnostic controls. Prior exploratory results influenced the choice of cases, so this is not a blind replication for the flowers.

Primary sources: [WHATWG Canvas](https://html.spec.whatwg.org/multipage/canvas.html), [W3C CSS Color 4 Dec 2026](https://www.w3.org/TR/2026/CRD-css-color-4-20261201/) for the D65 transforms, and [GamutMLP, CVPR 2023](https://openaccess.thecvf.com/content/CVPR2023/papers/Le_GamutMLP_A_Lightweight_MLP_for_Color_Loss_Recovery_CVPR_2023_paper.pdf) for a distinct approach which retains image-specific gamut-recovery metadata. This experiment does not implement that network, recover missing information from an sRGB file, or claim to measure the printout under physical lighting.

## Measured result: leave the conversion default unchanged

Chromium 158.0.8127.0 generated 24 legally sized material charts across eight fixture/board cases and three methods. The held decision rule was applied to the six wide-profile cases for each alternative.

| Alternative | Qualified wide cases | Material setbacks | Default change |
| --- | ---: | ---: | --- |
| Late P3 to sRGB | 0 / 6 | 0 / 6 | No |
| Direct nearest material in wide Lab | 0 / 6 | 6 / 6 | No |

Early versus late on the 29-column ProPhoto bouquet shows why source fidelity alone is insufficient: pre-grid mean ΔE00 vs the P3 proxy fell from 0.915 to 0.382, but chart near error increased 8.430→9.726. Chart far error decreased 2.253→1.986 and isolated pegs 130→120, so this is a tradeoff, not a uniformly better chart. On four-board Iceland, direct matching cuts near error 12.268→10.316 and singletons 263→71 but far error worsens 7.003→7.682. See [all rows, fixture hashes and thresholds](benchmarks/wide-profile-results.json).

Inputs are publisher examples, not the breadth of modern camera photo/ICC pipelines. The comparisons use modeled effective bead colors rather than a measured finished craft, eight-bit canvas readback, 24 colors at most, and only one browser run. We did not test HDR, preserve wider-than-P3 ProPhoto coordinates, or conclude that color profiles are never useful. A future holdout should split real phones, skin and difficult saturated regions before trying joint spatial-palette fitting rather than per-cell nearest assignment.

Reproduce with the files at the URLs/hash list in `tools/wide-profile-fixtures.json` downloaded into one scratch directory, Playwright Chromium installed separately, and `npm start` running locally:

```sh
BEADIFY_URL=http://127.0.0.1:3000/ BEADIFY_WIDE_FIXTURES=/path/to/fixtures \
  BEADIFY_WIDE_REPORT=/tmp/beadify-wide-profile.json node test/wide-profile.browser.js
node test/run.js wide-profile-metrics.test.js
```
