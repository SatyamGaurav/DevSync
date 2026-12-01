'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
function check(dir) {
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) check(file);
    else if (file.endsWith('.js')) execFileSync(process.execPath, ['--check', file], {stdio: 'inherit'});
  }
}
check(path.resolve(__dirname, '..'));
check(path.resolve(__dirname, '../../tests'));
console.log('All backend JavaScript modules passed syntax validation.');
