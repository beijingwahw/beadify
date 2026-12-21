'use strict';
/* Smoke test: import the REAL app module graph (require(esm)) with minimal
   DOM shims, then assert the merged App object exposes everything the UI
   needs. Loading via the module loader (not a vm sandbox) means c8's
   `--include=public/js` now sees the entire UI layer in coverage reports. */
const stubEl = () => ({
  addEventListener: () => {}, classList: { add: () => {}, remove: () => {}, toggle: () => {}, contains: () => false },
  querySelectorAll: () => [], querySelector: () => null, closest: () => ({ addEventListener: () => {}, click: () => {}, setAttribute: () => {} }), style: {},
  dataset: {}, value: '', textContent: '', checked: false, hidden: true, appendChild: () => {}, setAttribute: () => {}
});
const ctx2d = () => ({ drawImage: () => {}, getImageData: () => ({ data: new Uint8ClampedArray(4) }), putImageData: () => {}, fillRect: () => {}, clearRect: () => {}, setTransform: () => {}, scale: () => {}, save: () => {}, restore: () => {}, beginPath: () => {}, fill: () => {}, stroke: () => {}, moveTo: () => {}, lineTo: () => {}, arc: () => {}, fillText: () => {}, translate: () => {}, rotate: () => {} });

// DOM shims — module top-levels only touch document/navigator lazily, but
// app.js registers a DOMContentLoaded listener and sw-register probes
// navigator at import time
globalThis.document = {
  addEventListener: () => {},
  getElementById: () => stubEl(),
  createElement: () => stubEl(),
  createElementNS: () => ({ getContext: ctx2d }),
  createTextNode: () => ({}),
  body: { appendChild: () => {} }
};
// navigator is a read-only global on newer Node — only define when absent
// (no serviceWorker either way: registerSW() must no-op safely)
if (!globalThis.navigator) globalThis.navigator = {};
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
// bind() installs the overlay focus manager (MutationObserver over dialogs)
globalThis.MutationObserver = globalThis.MutationObserver || function () { this.observe = () => {}; };
globalThis.window = globalThis;
// window===globalThis in this shim: bind() registers window-level listeners
if (!globalThis.addEventListener) globalThis.addEventListener = () => {};

// the single ESM entry pulls in the whole graph (algorithms + mixins)
require('../public/js/app.js');

const App = globalThis.window.BeadifyApp;
if (!App) { console.error('FAIL: window.BeadifyApp missing'); process.exit(1); }

const binders = ['bindCloud', 'bindStock', 'bindShopping', 'bindAssembly', 'bindEditor', 'bindExport'];
const missingBinders = binders.filter(b => typeof App[b] !== 'function');
if (missingBinders.length) { console.error('FAIL: missing binders', missingBinders); process.exit(1); }

// undo history must exist on the literal App object from the very start:
// applyResult reads undoStack on the FIRST generate (before clearImage ever
// ran) and used to throw, freezing the loader overlay (P0 regression guard)
if (!Array.isArray(App.undoStack) || !Array.isArray(App.redoStack)) {
  console.error('FAIL: App.undoStack/redoStack must be initialized arrays');
  process.exit(1);
}

const spot = ['init', 'bind', 'generate', 'undo', 'redo', 'updatePalette', 'loadFile', 'clearImage',
  'loadShared', 'doSave', 'openGallery', 'saveLocal', 'restoreLocal', 'renderStockGrid', 'bumpStock',
  'parseStockImport', 'renderShopping', 'exportShoppingCsv', 'renderAssembly', 'asmNext', 'openCrop',
  '_cropApply', 'pinColor', 'openReplace', 'exportPng', 'exportCsv', 'openCompare', 'renderCompare',
  'onHover', 'applyPalette', 'selectBrand', 'selectTier', 'toggleNospec', 'selectMaxColors'];
const missing = spot.filter(m => typeof App[m] !== 'function');
if (missing.length) { console.error('FAIL: missing methods', missing); process.exit(1); }

// palette runtime must be seeded by import time (MARD 96 default)
if (!Array.isArray(App.pal()) || App.pal().length !== 96) {
  console.error('FAIL: palette runtime not seeded with the MARD-96 default');
  process.exit(1);
}

// optional-call contract: binders must be callable (they only addEventListener on stub els)
const elProxy = new Proxy({}, { get: () => stubEl() });
try { App.bind.call({ ...App, el: elProxy }); } catch (e) { console.error('FAIL: bind() threw', e.message); process.exit(1); }

console.log('SMOKE OK — merged App methods:', Object.keys(App).length);
