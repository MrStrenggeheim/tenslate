'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');

function enclosed(root, target) {
  const relative = path.relative(root, target);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

function relativeParts(relative) {
  if (typeof relative !== 'string' || !relative.trim() || /^(?:[/\\]|[\w+.-]+:)|\0/.test(relative) ||
      (process.platform === 'win32' && relative.includes(':'))) return;
  const parts = relative.split(/[\\/]/);
  if (!parts.includes('..')) return parts;
}

async function workspaceFile(root, relative, location = 'workspace folder') {
  const parts = relativeParts(relative);
  if (!parts) throw new Error('Use a relative file path inside the board’s ' + location + '.');
  const base = await fs.realpath(root);
  const resolved = await fs.realpath(path.resolve(base, ...parts));
  if (!enclosed(base, resolved) || !(await fs.stat(resolved)).isFile()) {
    throw new Error('This reference must point to a file inside the board’s ' + location + '.');
  }
  return resolved;
}

async function sourceFile({workspace, boardDirectory, isApproved}, source) {
  if (typeof source.path !== 'string' || !source.path.trim()) throw new Error('Choose a source file for this object.');
  const base = source.pathBase ?? (workspace ? 'workspace' : 'board');
  if (base === 'workspace' && workspace) return workspaceFile(workspace, source.path);
  if (base === 'board' && boardDirectory) return workspaceFile(boardDirectory, source.path, 'board folder');
  if (base === 'absolute') {
    // Check approval before touching the referenced path. Picks store the canonical filename.
    if (!path.isAbsolute(source.path) || !isApproved?.(source.path)) {
      throw new Error('Choose the external source file in this editor to approve access.');
    }
    const resolved = await fs.realpath(source.path);
    if (resolved !== source.path || !(await fs.stat(resolved)).isFile()) {
      throw new Error('The external source changed location. Choose the source file again.');
    }
    return resolved;
  }
  throw new Error('The source folder is unavailable. Choose the source file again.');
}

async function pickedSource({workspace, boardDirectory}, selected) {
  const filename = await fs.realpath(selected);
  if (!(await fs.stat(filename)).isFile()) throw new Error('Choose a regular file.');
  for (const [pathBase, root] of [['workspace', workspace], ['board', boardDirectory]]) {
    if (!root || !enclosed(root, selected)) continue;
    const relative = path.relative(root, selected).split(path.sep).join('/');
    if (!relative.includes('\\') && relativeParts(relative) && enclosed(await fs.realpath(root), filename)) {
      return {filename, source:{path:relative, pathBase}};
    }
  }
  return {filename, source:{path:filename, pathBase:'absolute'}};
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

async function readPlotTable(file) {
  if (!/\.(csv|json)$/i.test(file) || (await fs.stat(file)).size > 4 * 1024 * 1024) {
    throw new Error('Choose a CSV or JSON file smaller than 4 MiB.');
  }
  return plotTable(file, await fs.readFile(file,'utf8'));
}

async function refreshPlot(file, plot, xName, yName) {
  const table = await readPlotTable(file);
  function sourceColumn(column, label) {
    if (column !== undefined) return column;
    if (table.columns.some(item => item.name === label)) return label;
    const matches = table.columns.filter(item => item.name.toLowerCase() === label?.toLowerCase());
    return matches.length === 1 ? matches[0].name : label;
  }
  return plotSeries(table, xName ?? sourceColumn(plot.xColumn, plot.xLabel),
    yName ?? sourceColumn(plot.yColumn, plot.yLabel));
}

function plotSeries(table, xName, yName) {
  const {rows,columns} = table;
  const x = xName === undefined ? columns[0] : columns.find(column => column.name === xName);
  const y = yName === undefined ? columns.find(column => column !== x) : columns.find(column => column.name === yName);
  if (!x || !y || x === y) {
    throw new Error('Choose two distinct numeric columns. Available columns: ' + columns.map(column => column.name).join(', '));
  }
  return {xColumn:x.name, yColumn:y.name, points:rows.map(row => [Number(row[x.index]),Number(row[y.index])])};
}

module.exports = {enclosed, workspaceFile, sourceFile, pickedSource, plotTable, readPlotTable, plotSeries, refreshPlot};
