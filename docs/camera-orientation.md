# EXIF orientation through actual camera import and paper download

[Exif 3.1 (CIPA/JEITA)](https://www.cipa.jp/std/documents/download_e.html?CIPA_DC-008-2026-E) defines eight values for tag 274. The [WHATWG natural image dimensions](https://html.spec.whatwg.org/multipage/embedded-content.html#dom-img-naturalwidth) already account for orientation. Beadify relies on the browser's native decode once; rotating again based on metadata would be a bug.

The browser harness uses an asymmetric 250×174 crop of the bundled [NASA Apollo 17 Blue Marble](https://science.nasa.gov/resource/the-blue-marble/). It writes little- and big-endian EXIF tags without modifying the JPEG scan, uploads with both declared JPEG and generic MIME, and compares the entire decoded raster to an independent index transform. It then makes actual one-board diagrams for a rotation and a reflected rotation (tags 6 and 7) and compares all 580 bead positions and the downloaded PDF with an equivalent normalized PNG under the same display name.

| Engine | Orientation input | Equal grid and exact PDF |
| --- | --- | --- |
| Chromium 158.0.8127.0 | 8/8 × 43,500 pixels | 2/2 |
| Firefox 153.0 | 8/8 × 43,500 pixels | 2/2 |
| Playwright Linux WebKit 26.5 | 8/8 × 43,500 pixels | 2/2 |

Reproduce with the local server and Playwright using BEADIFY_BROWSER=chromium (or firefox, or webkit) node test/camera-orientation.browser.js. The same engine must be used on both sides of each comparison. Linux WebKit does not establish iPhone hardware behavior; the study does not verify HEIF metadata, malformed records, or wider-gamut image equivalence.
