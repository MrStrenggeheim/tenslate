'use strict';

// Build a reproducible view of the real editor for Holz snapshots.
// The host stub only opens the fixture; model and extension tests exercise writes.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const media = path.join(root, 'media');
const dir = path.join(root, '.holz/cache');
const scripts = ['vendor/notes.js', 'vendor/icons.js', 'notation.js', 'geometry.js',
  'circuit.js', 'circuit-editor.js', 'editor.js'];
for (const script of scripts) {
  if (!fs.existsSync(path.join(media, script))) throw Error('Run npm run build before capturing the editor.');
}
const fragment = fs.readFileSync(path.join(media, 'editor.html'), 'utf8');
const board = JSON.parse(fs.readFileSync(path.join(root, 'examples/contraction.board.json'), 'utf8'));
const tags = scripts.map(name => '<script src="../../media/' + name + '"></script>').join('\n');
const message = {type:'state',revision:1,filename:'contraction.board.json',board};
const serialized = JSON.stringify(message).replaceAll('<', '\\u003c');
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Insert on a scientific board</title>
<link rel="stylesheet" href="../../media/vendor/katex/katex.min.css"><link rel="stylesheet" href="../../media/editor.css">
</head><body>${fragment}
<script>window.acquireVsCodeApi=()=>({getState:()=>({}),setState(){},postMessage(){}});</script>
${tags}
<script>window.dispatchEvent(new MessageEvent('message',{data:${serialized}}));</script>
</body></html>`;
fs.mkdirSync(dir, {recursive:true});
fs.writeFileSync(path.join(dir,'insert-preview.html'), page);
