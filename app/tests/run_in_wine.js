// SPDX-License-Identifier: GPL-3.0-or-later
// Lance mods_test.js en écrivant tout dans un fichier (sous Wine, la sortie console de Node ne passe pas)
const fs = require('fs');
const path = require('path');
const out = path.join(__dirname, 'wine_result.txt');
fs.writeFileSync(out, `platform ${process.platform} node ${process.version} sep ${path.sep}\n`);
const log = (...a) => fs.appendFileSync(out, a.join(' ') + '\n');
console.log = log;
console.error = log;
try {
  require('./mods_test.js');
} catch (error) {
  log('FAILED:', error && error.stack ? error.stack : String(error));
}
