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
for (const asset of ['katex.min.css','fonts']) {
  copy('node_modules/katex/dist/' + asset, 'media/vendor/katex/' + asset);
}
copy('node_modules/katex/LICENSE', 'media/vendor/katex/LICENSE');
fs.rmSync('media/vendor/katex/katex.min.js', {force:true});
copy('node_modules/csv-parse/dist/cjs/sync.cjs', 'vendor/csv-parse.cjs');
copy('node_modules/csv-parse/LICENSE', 'vendor/csv-parse-LICENSE');
const result = esbuild.buildSync({entryPoints:['mcp.js'], outfile:'vendor/mcp.cjs', platform:'node',
  target:'node22', bundle:true, minify:true, legalComments:'eof', metafile:true});
const notes = esbuild.buildSync({entryPoints:['note-renderer.js'],outfile:'media/vendor/notes.js',platform:'browser',
  globalName:'AxonquillNotes',target:'chrome120',bundle:true,minify:true,legalComments:'eof',metafile:true,
  alias:{katex:require.resolve('katex')}});
function writeNotices(build, dest, extraInputs = []) {
  const notices = new Map();
  for (const input of [...Object.keys(build.metafile.inputs), ...extraInputs]) {
    let dir = path.dirname(input);
    while (dir.includes('node_modules')) {
      if (fs.existsSync(path.join(dir, 'package.json'))) {
        const license = fs.readdirSync(dir).find(name => /^licen[cs]e(?:[.-]|$)/i.test(name));
        if (license) {
          notices.set(dir, fs.readFileSync(path.join(dir, license), 'utf8'));
          break;
        }
      }
      dir = path.dirname(dir);
    }
  }
  fs.writeFileSync(dest, Array.from(notices, ([name, notice]) => name + '\n' + notice).join('\n\n'));
}
writeNotices(result,'vendor/MCP-NOTICES.txt');
// markdown-it ships its entities decoder already bundled.
const entities = require.resolve('entities', {paths:[path.dirname(require.resolve('markdown-it'))]});
writeNotices(notes,'media/vendor/NOTE-NOTICES.txt',[path.relative(process.cwd(),entities)]);
const lucide = require('lucide-static/icon-nodes.json');
const iconNames = {
  edit:'pencil', sliders:'sliders-horizontal', contract:'minimize-2', split:'split', fuse:'merge', trace:'repeat-2',
  refresh:'refresh-cw', more:'ellipsis', cutBond:'scissors',
  indexDirection:'arrow-up', resetPort:'rotate-ccw', connectIndex:'link-2', disconnectIndex:'unlink', deleteIndex:'trash',
  plus:'plus', minus:'minus', down:'chevron-down', next:'chevron-right', back:'chevron-left', cursor:'mouse-pointer-2', hand:'hand',
  undo:'undo-2', redo:'redo-2', grid:'grid-2x2', help:'circle-question-mark', fit:'maximize', close:'x',
  code:'braces', network:'workflow', note:'sticky-note', plot:'chart-line', mps:'git-commit-horizontal',
  peps:'grid-2x2', ttn:'network', ring:'hexagon', layers:'layers', sequence:'list-video', export:'image-down',
  rect:'square', ellipse:'circle', triangle:'triangle', diamond:'diamond', wire:'minus', dimensions:'ruler'
};
const icons = Object.fromEntries(Object.entries(iconNames).map(([key,name]) => {
  if (!lucide[name]) throw new Error('Unknown Lucide icon: '+name);
  return [key,lucide[name]];
}));
fs.writeFileSync('media/vendor/icons.js', 'window.AxonquillIcons = '+JSON.stringify(icons)+';\n');
copy('node_modules/lucide-static/LICENSE','media/vendor/LUCIDE-LICENSE');
