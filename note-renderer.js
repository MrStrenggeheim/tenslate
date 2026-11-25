'use strict';
const MarkdownIt = require('markdown-it');
const katex = require('katex');
const mathPlugin = require('@vscode/markdown-it-katex').default;

const mathOptions = {output:'htmlAndMathml', trust:false, throwOnError:false, strict:'ignore'};
const markdown = new MarkdownIt({html:false, breaks:true, linkify:false})
  .disable('image')
  .use(mathPlugin, {...mathOptions, katex, enableFencedBlocks:true});
markdown.validateLink = url => /^(?:https?:\/\/|mailto:)/i.test(url);

function render(kind, text) {
  if (kind === 'equation') return katex.renderToString(text, mathOptions);
  return markdown.render(text);
}

module.exports = {render};
