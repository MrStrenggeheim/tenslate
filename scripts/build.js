'use strict';
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
process.chdir(path.join(__dirname, '..'));
fs.mkdirSync('artifacts', {recursive:true});
function copy(source, dest) {
  fs.mkdirSync(path.dirname(dest), {recursive:true});
  fs.cpSync(source, dest, {recursive:true});
}
for (const asset of ['katex.min.js','katex.min.css','fonts']) {
  copy('node_modules/katex/dist/' + asset, 'media/vendor/katex/' + asset);
}
copy('node_modules/katex/LICENSE', 'media/vendor/katex/LICENSE');
copy('node_modules/csv-parse/dist/cjs/sync.cjs', 'vendor/csv-parse.cjs');
copy('node_modules/csv-parse/LICENSE', 'vendor/csv-parse-LICENSE');
const result = esbuild.buildSync({entryPoints:['mcp.js'], outfile:'vendor/mcp.cjs', platform:'node',
  target:'node22', bundle:true, minify:true, legalComments:'eof', metafile:true});
const notices = new Map();
for (const input of Object.keys(result.metafile.inputs)) {
  let dir = path.dirname(input);
  while (dir.includes('node_modules')) {
    if (fs.existsSync(path.join(dir, 'package.json'))) {
      const license = fs.readdirSync(dir).find(name => /^licen[cs]e(?:[.]|$)/i.test(name));
      if (license) {
        notices.set(dir, fs.readFileSync(path.join(dir, license), 'utf8'));
        break;
      }
    }
    dir = path.dirname(dir);
  }
}
fs.writeFileSync('vendor/MCP-NOTICES.txt', Array.from(notices, ([name, notice]) => name + '\n' + notice).join('\n\n'));
