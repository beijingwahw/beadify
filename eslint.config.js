'use strict';

const BROWSER_GLOBALS = {
  window: 'readonly', document: 'readonly', navigator: 'readonly', location: 'readonly',
  history: 'readonly', localStorage: 'readonly', indexedDB: 'readonly', fetch: 'readonly',
  performance: 'readonly', requestAnimationFrame: 'readonly', ResizeObserver: 'readonly',
  Worker: 'readonly', Image: 'readonly', ImageData: 'readonly', Blob: 'readonly',
  FileReader: 'readonly', btoa: 'readonly', atob: 'readonly', URL: 'readonly',
  URLSearchParams: 'readonly', confirm: 'readonly', prompt: 'readonly', console: 'readonly',
  setTimeout: 'readonly', clearTimeout: 'readonly', devicePixelRatio: 'readonly',
  self: 'readonly', importScripts: 'readonly', structuredClone: 'readonly',
};

const NODE_GLOBALS = {
  require: 'readonly', module: 'readonly', process: 'readonly', __dirname: 'readonly',
  __filename: 'readonly', global: 'readonly', Buffer: 'readonly', console: 'readonly',
  setTimeout: 'readonly', clearTimeout: 'readonly', setInterval: 'readonly', clearInterval: 'readonly',
  fetch: 'readonly', btoa: 'readonly',
  atob: 'readonly', URL: 'readonly', URLSearchParams: 'readonly',
  AbortSignal: 'readonly',
};

module.exports = [
  {
    files: ['**/*.js'],
    ignores: ['node_modules/**', 'package-lock.json'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: { ...BROWSER_GLOBALS, ...NODE_GLOBALS },
    },
    rules: {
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
    },
  },
];
