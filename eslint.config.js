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
    // golden-image.test.js is a Node file whose PAGE_SCRIPT closure is shipped
    // to and executed inside Chromium (playwright page.evaluate) — it needs
    // BOTH contexts' globals, and only this one file gets the union
    files: ['test/golden-image.test.js'],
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
