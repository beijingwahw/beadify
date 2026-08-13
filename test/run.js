'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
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
  // module-split smoke: merged App object exposes every binder + spot method
  process.stdout.write('• smoke.js ... ');
  const smoke = spawnSync(process.execPath, [path.join(__dirname, '..', 'tools', 'smoke.js')], { encoding: 'utf8' });
  if (smoke.status === 0) {
    console.log('ok (' + smoke.stdout.split('\n').filter(Boolean).pop() + ')');
  } else {
    failed++;
    console.log('FAIL');
    console.error(smoke.stdout || smoke.stderr);
  }
  console.log(failed ? `\n${failed} test file(s) failed` : '\nAll tests passed');
  process.exit(failed ? 1 : 0);
})();
