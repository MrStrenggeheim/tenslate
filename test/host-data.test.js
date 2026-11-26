'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {workspaceFile, sourceFile, pickedSource, plotTable, refreshPlot} = require('../host-data');

test('CSV import handles quoted labels, BOMs and nonnumeric annotations', () => {
  const table = plotTable('metrics.csv', '\uFEFF"Time, seconds",Energy,Note\n1,2,a\n3,4,"b,b"');
  assert.deepEqual(table.columns,[{name:'Time, seconds',index:0},{name:'Energy',index:1}]);
  assert.equal(table.rows[1][2], 'b,b');
});

test('JSON rows and import failures', () => {
  assert.equal(plotTable('input.json','[[1,2],[3,4]]').columns[1].name, 'y');
  assert.equal(plotTable('input.json','[{"t":1,"a":2}]').columns[0].name, 't');
  for (const data of ['[]','[{},42]','[[1,2],[1]]','[[1,null]]']) {
    assert.throws(() => plotTable('input.json', data));
  }
  assert.throws(() => plotTable('input.csv','a,a\n1,2'));
  assert.throws(() => plotTable('input.csv','t,e\n1,2\n2,'));
});

test('code and data references stay inside their workspace across symlinks', async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(),'axonquill-refs-'));
  t.after(() => fs.rm(tmp,{recursive:true, force:true}));
  const root = path.join(tmp,'project');
  await fs.mkdir(root);
  await fs.writeFile(path.join(root,'inside'),'');
  await fs.writeFile(path.join(tmp,'outside'),'');
  assert.equal(await workspaceFile(root,'inside'),await fs.realpath(path.join(root,'inside')));
  for (const location of ['../outside', path.join(tmp,'outside'), 'https://example.org', '..\\outside']) {
    await assert.rejects(workspaceFile(root,location));
  }
  if (process.platform !== 'win32') {
    await fs.symlink(path.join(tmp,'outside'),path.join(root,'link'));
    await assert.rejects(workspaceFile(root,'link'));
  }
});

test('workspace and standalone sources resolve relative to the intended folders', async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(),'axonquill-source-'));
  t.after(() => fs.rm(tmp,{recursive:true,force:true}));
  const workspace = await fs.realpath(tmp);
  const boardDirectory = path.join(workspace,'boards');
  await fs.mkdir(boardDirectory);
  const roots = {workspace,boardDirectory};
  const workspaceFilePath = path.join(workspace,'series.csv');
  const boardFilePath = path.join(boardDirectory,'series.csv');
  await fs.writeFile(workspaceFilePath,'time,value\n1,2');
  await fs.writeFile(boardFilePath,'time,value\n3,4');
  assert.equal(await sourceFile(roots,{path:'series.csv'}),workspaceFilePath);
  assert.equal(await sourceFile(roots,{path:'series.csv',pathBase:'board'}),boardFilePath);
  assert.equal(await sourceFile({boardDirectory},{path:'series.csv'}),boardFilePath);
  await assert.rejects(sourceFile({boardDirectory},{path:'series.csv',pathBase:'workspace'}),/source folder is unavailable/);
  assert.deepEqual((await pickedSource(roots,boardFilePath)).source,{path:'boards/series.csv',pathBase:'workspace'});
  const {source} = await pickedSource({boardDirectory},boardFilePath);
  assert.deepEqual(source,{path:'series.csv',pathBase:'board'});
  const filename = await sourceFile(roots,source);
  assert.deepEqual(await refreshPlot(filename,{xLabel:'Elapsed time',yLabel:'Result',xColumn:'time',yColumn:'value'}),
    {xColumn:'time',yColumn:'value',points:[[3,4]]});
});

test('only explicit picks can authorize an absolute source and symlink escapes are blocked', async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(),'axonquill-source-'));
  t.after(() => fs.rm(tmp,{recursive:true,force:true}));
  const directory = await fs.realpath(tmp);
  const boardDirectory = path.join(directory,'boards');
  await fs.mkdir(boardDirectory);
  const external = path.join(directory,'external.csv');
  await fs.writeFile(external,'x,y\n1,2');
  const {source} = await pickedSource({boardDirectory},external);
  assert.deepEqual(source,{path:external,pathBase:'absolute'});
  await assert.rejects(sourceFile({boardDirectory},source),/approve access/);
  await assert.rejects(sourceFile({boardDirectory},{...source,path:external + '.missing'}),/approve access/);
  await assert.rejects(sourceFile({boardDirectory},{path:external}),/relative file path/);
  await assert.rejects(sourceFile({boardDirectory},{path:'../external.csv'}),/relative file path/);
  const approvedRoots = {boardDirectory,isApproved:filename => filename === external};
  assert.equal(await sourceFile(approvedRoots,source),external);

  if (process.platform !== 'win32') {
    const link = path.join(boardDirectory,'alias.csv');
    await fs.symlink(external,link);
    await assert.rejects(sourceFile(approvedRoots,{path:'alias.csv'}),/inside the board’s board folder/);
    assert.deepEqual((await pickedSource({boardDirectory},link)).source,source);
    await fs.rename(external,external + '.moved');
    await fs.symlink(external + '.moved',external);
    await assert.rejects(sourceFile(approvedRoots,source),/changed location/);
  }
});
