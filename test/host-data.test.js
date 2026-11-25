'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {workspaceFile, plotTable} = require('../host-data');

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
