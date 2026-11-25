'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');

function enclosed(root, target) {
  const relative = path.relative(root, target);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

async function workspaceFile(root, relative) {
  if (typeof relative !== 'string' || !relative || /^(?:[/\\]|\w+:)/.test(relative) ||
      relative.split(/[\\/]/).includes('..')) {
    throw new Error('Choose a file inside the board’s workspace folder.');
  }
  const base = await fs.realpath(root);
  const resolved = await fs.realpath(path.resolve(base, relative));
  if (!enclosed(base, resolved) || !(await fs.stat(resolved)).isFile()) {
    throw new Error('This reference must point to a file inside the board’s workspace folder.');
  }
  return resolved;
}

function plotTable(filename, text) {
  let names, rows;
  if (path.extname(filename).toLowerCase() === '.json') {
    const data = JSON.parse(text);
    if (!Array.isArray(data) || !data.length) throw new Error('Expected a JSON array of rows.');
    if (data.every(Array.isArray)) {
      const width = data[0].length;
      if (data.some(row => row.length !== width)) throw new Error('Each row must have the same number of values.');
      names = Array.from({length:width}, (_, i) => ['x', 'y'][i] || 'Column ' + (i + 1));
      rows = data;
    } else {
      if (data.some(row => !row || typeof row !== 'object' || Array.isArray(row))) {
        throw new Error('Use an array of objects or an array of numeric rows.');
      }
      names = Object.keys(data[0]);
      rows = data.map(row => names.map(name => row[name]));
    }
  } else {
    const {parse} = require('./vendor/csv-parse.cjs');
    [names, ...rows] = parse(text, {bom:true, skip_empty_lines:true, trim:true});
  }
  if (!names || !rows.length || rows.length > 10000) throw new Error('Import between 1 and 10,000 data rows.');
  if (new Set(names).size !== names.length || names.some(name => !name)) {
    throw new Error('Give each column a distinct, nonempty name.');
  }
  const columns = names.map((name, index) => ({name,index})).filter(({index}) =>
    rows.every(row => {
      const value = row[index];
      return (typeof value === 'number' || typeof value === 'string' && value.trim() !== '') && Number.isFinite(Number(value));
    })
  );
  if (columns.length < 2) throw new Error('The file needs two numeric columns with a value in every row.');
  return {rows, columns};
}

module.exports = {enclosed, workspaceFile, plotTable};
