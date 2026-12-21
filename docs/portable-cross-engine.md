# An offline workshop handoff across browser engines

Real browser controls, not direct storage writes: Linux WebKit 26.5 brought the bundled NASA Earth JPEG through the actual upload, one physical board, and generation. The maker physically confirmed two rows in assembly mode, exported an A4 board PDF, and downloaded a 2,317-byte .beadify project representing 29×29 cells and 38 real color labels. The payload contained neither the original image bytes nor its deliberately private source filename.

Firefox 153.0 and Chromium 158.0.8127.0 each first warmed the app shell, went offline and reloaded, then imported the same WebKit file at 320 CSS pixels. Both matched the physical drawing commands, printed coordinates, and material legend text from WebKit (not the private human-readable title or compression/whole-PDF bytes). Assembly showed exactly two rows on import. After a third row was physically confirmed, re-importing the older file kept that third local confirmation. Neither browser changed saved stock or called an application API while offline.

This is a Linux cross-engine check, not an iPhone, real printer, Safari file-picker or operating system integration test. First-time offline access requires a previously loaded app shell.

Run with externally installed Playwright Chromium, Firefox and WebKit and the local app server:

```sh
BEADIFY_URL=http://127.0.0.1:3000/ node test/portable-cross-engine.browser.js
```
