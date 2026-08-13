'use strict';
const fs = require('fs');
const path = require('path');
const files = fs.readdirSync(__dirname).filter(f => f.endsWith('.test.js')).sort();
(async () => {
  let failed = 0;
  for (const f of files) {
    process.stdout.write('• ' + f + ' ... ');
    try {
      const m = require(path.join(__dirname, f));
      if (m && typeof m.then === 'function') await m; // async test files export their promise
      console.log('ok');
    } catch (e) {
      failed++;
      console.log('FAIL');
      console.error('  ' + (e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n  ') : e));
    }
  }
  console.log(failed ? `\n${failed} test file(s) failed` : '\nAll tests passed');
  process.exit(failed ? 1 : 0);
})();
