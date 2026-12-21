# Local camera intake

If the camera, clipboard, or drag-and-drop leaves a JPEG, PNG, GIF, WebP, AVIF, or HEIF without an image MIME type, Beadify reads at most 96 header bytes locally. The actual decode remains with the browser; there is no upload, remote decoder or additional conversion dependency. A failed replacement leaves the current pattern and paper download unchanged. Where HEIF is unsupported, re-export as JPEG or PNG and select the new file.

A mobile Chromium offline check imports the NASA Blue Marble as extensionless JPEG and AVIF, then verifies that a damaged replacement does not change one byte of the previous board PDF. An optional [libheif example](https://github.com/strukturag/libheif/blob/master/examples/example.heic) exercises either the native path or a clear JPEG/PNG fallback. The optional examples are not shipped in the source. This is not a claim of HEIF support for every phone/browser.

Run the targeted Node and browser check with the Beadify server on loopback: node test/run.js photo-format.test.js and node test/workspace.browser.js --camera-recovery-only. To enable both optional format cases set the environment variables BEADIFY_HEIF_FIXTURE and BEADIFY_AVIF_FIXTURE to local fixture paths.
