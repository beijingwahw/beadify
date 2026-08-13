'use strict';
/* Smoke test: load the 7 generated files in DOM-like order inside a vm sandbox,
   then assert the merged App object exposes everything the UI needs. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const dir = path.join(__dirname, '..', 'public', 'js');
const files = ['app.js', 'app-cloud.js', 'app-stock.js', 'app-shopping.js', 'app-assembly.js', 'app-editor.js', 'app-export.js'];

const sandbox = {
  console, setTimeout, clearTimeout, setInterval, clearInterval,
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: () => {},
  confirm: () => true,
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  ResizeObserver: function () { this.observe = () => {}; },
  Worker: function () { this.postMessage = () => {}; this.terminate = () => {}; },
  document: {
    addEventListener: () => {},
    getElementById: () => ({ addEventListener: () => {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} }, querySelectorAll: () => [], querySelector: () => null, closest: () => null, style: {}, hidden: true, value: '', textContent: '', setAttribute: () => {} }),
    createElement: () => ({ classList: { add: () => {}, remove: () => {}, toggle: () => {} }, style: {}, appendChild: () => {}, setAttribute: () => {} }),
    createElementNS: () => ({ getContext: () => ({ drawImage: () => {}, getImageData: () => ({ data: new Uint8ClampedArray(4) }), putImageData: () => {}, fillRect: () => {}, clearRect: () => {}, setTransform: () => {}, scale: () => {}, save: () => {}, restore: () => {}, beginPath: () => {}, fill: () => {}, stroke: () => {}, moveTo: () => {}, lineTo: () => {}, arc: () => {}, fillText: () => {}, translate: () => {}, rotate: () => {} }) }),
    createTextNode: () => ({}),
    body: { appendChild: () => {} }
  },
  addEventListener: () => {}, dispatchEvent: () => {},
  window: {},
  URL: { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} },
  navigator: { clipboard: { writeText: () => Promise.resolve() } },
  Blob: function () {}, FileReader: function () { this.readAsDataURL = () => {}; },
  Image: function () { this.addEventListener = () => {}; this.setAttribute = () => {}; }
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

for (const f of files) {
  vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), sandbox, { filename: f });
}

const App = sandbox.BeadifyApp;
if (!App) { console.error('FAIL: window.BeadifyApp missing'); process.exit(1); }

const binders = ['bindCloud', 'bindStock', 'bindShopping', 'bindAssembly', 'bindEditor', 'bindExport'];
const missingBinders = binders.filter(b => typeof App[b] !== 'function');
if (missingBinders.length) { console.error('FAIL: missing binders', missingBinders); process.exit(1); }

const spot = ['init', 'bind', 'generate', 'undo', 'redo', 'updatePalette', 'loadFile', 'clearImage',
  'loadShared', 'doSave', 'openGallery', 'saveLocal', 'restoreLocal', 'renderStockGrid', 'bumpStock',
  'parseStockImport', 'renderShopping', 'exportShoppingCsv', 'renderAssembly', 'asmNext', 'openCrop',
  '_cropApply', 'pinColor', 'openReplace', 'exportPng', 'exportCsv', 'openCompare', 'renderCompare',
  'onHover', 'applyPalette', 'selectBrand', 'selectTier', 'toggleNospec', 'selectMaxColors'];
const missing = spot.filter(m => typeof App[m] !== 'function');
if (missing.length) { console.error('FAIL: missing methods', missing); process.exit(1); }

// optional-call contract: binders must be callable (they only addEventListener on stub els)
const stubEl = () => ({
  addEventListener: () => {}, classList: { add: () => {}, remove: () => {}, toggle: () => {}, contains: () => false },
  querySelectorAll: () => [], querySelector: () => null,   closest: () => ({ addEventListener: () => {}, click: () => {}, setAttribute: () => {} }), style: {},
  dataset: {}, value: '', textContent: '', checked: false, hidden: true, appendChild: () => {}, setAttribute: () => {}
});
const elProxy = new Proxy({}, { get: (t, p) => stubEl() });
try { App.bind.call({ ...App, el: elProxy }); } catch (e) { console.error('FAIL: bind() threw', e.message); process.exit(1); }

console.log('SMOKE OK — merged App methods:', Object.keys(App).length);
