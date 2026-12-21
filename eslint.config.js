'use strict';

const BROWSER_GLOBALS = {
  window: 'readonly', document: 'readonly', navigator: 'readonly', location: 'readonly',
  history: 'readonly', localStorage: 'readonly', indexedDB: 'readonly', crypto: 'readonly', fetch: 'readonly',
  performance: 'readonly', requestAnimationFrame: 'readonly', cancelAnimationFrame: 'readonly', ResizeObserver: 'readonly',
  Worker: 'readonly', Image: 'readonly', ImageData: 'readonly', Blob: 'readonly',
  CompressionStream: 'readonly', DecompressionStream: 'readonly', Response: 'readonly',
  AbortController: 'readonly', AbortSignal: 'readonly', DOMException: 'readonly',
  FileReader: 'readonly', btoa: 'readonly', atob: 'readonly', URL: 'readonly', createImageBitmap: 'readonly',
  URLSearchParams: 'readonly', confirm: 'readonly', prompt: 'readonly', console: 'readonly',
  setTimeout: 'readonly', clearTimeout: 'readonly', devicePixelRatio: 'readonly',
  structuredClone: 'readonly', MutationObserver: 'readonly',
  // worker-context global (worker.js lives in public/js as a module worker)
  self: 'readonly',
};

// service worker context (public/sw.js): classic-worker globals on top of the
// browser set
const SW_GLOBALS = {
  ...BROWSER_GLOBALS,
  self: 'readonly',
  caches: 'readonly', clients: 'readonly', Cache: 'readonly', Client: 'readonly',
  ExtendableEvent: 'readonly', FetchEvent: 'readonly', InstallEvent: 'readonly',
  ActivateEvent: 'readonly', MessageEvent: 'readonly', skipWaiting: 'readonly',
};

const NODE_GLOBALS = {
  require: 'readonly', module: 'readonly', process: 'readonly', __dirname: 'readonly',
  __filename: 'readonly', global: 'readonly', Buffer: 'readonly', console: 'readonly',
  setTimeout: 'readonly', clearTimeout: 'readonly', setInterval: 'readonly', clearInterval: 'readonly',
  fetch: 'readonly', btoa: 'readonly', atob: 'readonly', URL: 'readonly', URLSearchParams: 'readonly',
  AbortSignal: 'readonly',
};

// shared rule set — context globals are layered per file group below, so
// browser code can't silently use require/Buffer and server code can't use window
const RULES = {
  'no-undef': 'error',
  'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none', varsIgnorePattern: '^_' }],
  'no-constant-condition': 'error',
  'no-dupe-keys': 'error',
  'no-duplicate-case': 'error',
  'no-empty': ['warn', { allowEmptyCatch: true }],
  'no-func-assign': 'error',
  'no-implied-eval': 'error',
  'no-obj-calls': 'error',
  'no-unreachable': 'error',
  'no-unsafe-negation': 'error',
  'no-useless-escape': 'warn',
  'no-var': 'warn',
  'no-new-func': 'error',
  'no-array-constructor': 'error',
  'no-prototype-builtins': 'error',
  'no-self-assign': 'error',
  'no-unexpected-multiline': 'error',
  'require-yield': 'error',
  'no-with': 'error',
  'no-delete-var': 'error',
  'no-shadow-restricted-names': 'error',
  'no-fallthrough': 'error',
  'no-return-await': 'off',
};

module.exports = [
  {
    // 'public/**' MUST be ignored here: flat config merges globals as a UNION
    // across every matching block, so if this block reached browser files they
    // would sit on top of NODE_GLOBALS — require/Buffer/process in public code
    // would lint clean and only crash at runtime. Browser files get their
    // globals exclusively from their own dedicated blocks below.
    files: ['**/*.js'],
    ignores: ['node_modules/**', 'package-lock.json', 'scratch/**', '.venv-oracle/**', 'public/**'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'commonjs', globals: { ...NODE_GLOBALS } },
    rules: RULES,
  },
  {
    // Playwright tests are Node files whose evaluate closures are shipped
    // to and executed inside Chromium (playwright page.evaluate) — it needs
    // BOTH contexts' globals, and only this one file gets the union
    files: ['test/golden-image.test.js', 'test/workspace.browser.js', 'test/cell-edit.browser.js', 'test/recrop.browser.js', 'test/workshop-a11y.browser.js', 'test/crop-points.browser.js', 'test/camera-orientation.browser.js', 'test/chart-format-limits.browser.js', 'test/recent-chart.browser.js', 'test/portable-cross-engine.browser.js', 'test/portable-quota.browser.js', 'test/wide-profile.browser.js', 'test/first-minute.browser.js', 'test/solve-cancel.browser.js', 'test/guarded-preview.browser.js', 'test/crop-raster.browser.js', 'test/physical-palette-summary.browser.js', 'test/assembly-reset.browser.js', 'test/letter-paper.browser.js', 'test/guarded-contours.browser.js', 'test/guarded-masked-integration.browser.js', 'test/native-intake.browser.js', 'test/offline-update.browser.js', 'test/assembly-tabs.browser.js', 'test/assembly-key-repeat.browser.js', 'test/assembly-history-scope.browser.js', 'test/printed-edit-impact.browser.js', 'test/replacement-paper.browser.js', 'test/apex-trial-work.browser.js', 'test/short-phone.browser.js', 'test/short-crop.browser.js', 'test/crop-touch-targets.browser.js', 'test/cold-photo-intake.browser.js', 'test/chinese-paper.browser.js', 'test/pdf-geometry-perf.browser.js', 'test/canvas-pinch.browser.js', 'test/forced-color-materials.browser.js', 'test/replace-material.browser.js', 'test/nested-dialog-focus.browser.js', 'test/no-empty-photo-chart.browser.js', 'test/stock-backup.browser.js', 'test/stock-fit.browser.js', 'test/stock-rows.browser.js', 'test/exact-pixel-grid.browser.js', 'test/stock-quantity.browser.js', 'test/omit-empty-paper.browser.js', 'test/photo-privacy.browser.js', 'test/saved-clean.browser.js', 'test/draft-recovery.browser.js', 'test/photo-cache-lifetime.browser.js', 'test/archive-draft-recovery.browser.js', 'test/photo-intent-order.browser.js', 'test/delayed-save.browser.js', 'test/jpeg-xl-intake.browser.js', 'test/aligned-photo-proof.browser.js', 'test/guarded-motif-paper.browser.js', 'test/known-stock-capacity.browser.js', 'test/physical-size-advisor.browser.js', 'tools/browser-assembly-coordinate-framing.js', 'tools/browser-dark-peg-boundaries.js', 'tools/browser-off-thread-paper.js', 'tools/browser-off-thread-paper-snapshot.js', 'tools/browser-off-thread-paper-panel.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'commonjs', globals: { ...NODE_GLOBALS, ...BROWSER_GLOBALS } },
    rules: RULES,
  },
  {
    // frontend is real ESM (see public/js/package.json) — import/export syntax
    files: ['public/js/**/*.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: { ...BROWSER_GLOBALS } },
    rules: RULES,
  },
  {
    files: ['public/sw.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'commonjs', globals: { ...SW_GLOBALS } },
    rules: RULES,
  },
];
