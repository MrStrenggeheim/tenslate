'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {render} = require('../note-renderer');

test('notes render Markdown, inline math and display math while leaving code literal', () => {
  const source = '## Spectrum\n\nThe **first** energy is $E_0$.\n\n$$H \\psi=E\\psi$$\n\n- `$x$` is literal.';
  const html = render('note',source);
  assert.match(html,/<h2>Spectrum<\/h2>/);
  assert.match(html,/<strong>first<\/strong>/);
  assert.match(html,/<span class="katex-display">/);
  assert.equal((html.match(/class="katex"/g)||[]).length,2);
  assert.match(html,/<li><code>\$x\$<\/code>/);
});

test('legacy equation objects still typeset undelimited LaTeX', () => {
  const html = render('equation','E_{ij}=\\sum_n A_{in}B_{nj}');
  assert.match(html,/class="katex"/);
  assert.match(html,/<msub>/);
});

test('notes keep user HTML inert, restrict links and never load Markdown images', () => {
  const content = '<img src="https://example.org/beacon">\n\n[ok](https://example.org) [unsafe](command:editor.action) ![plot](https://example.org/plot.svg)\n\n$\\href{javascript:alert(1)}{a}$';
  const html = render('note',content);
  assert.match(html,/&lt;img/);
  assert.match(html,/href="https:\/\/example.org"/);
  assert.doesNotMatch(html,/<img|href="(?:command|javascript):/);
});
