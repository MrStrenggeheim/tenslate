'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium, expect} = require('@playwright/test');
const {apply, createBoard} = require('../../model');

test('the shared menu arranges mixed objects with keyboard and pointer, one edit per action', async t => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:680,height:560}});
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on('pageerror', error => { errors.push(error.message); t.diagnostic(error.stack); });
  const media = path.join(__dirname, '../../media');
  const ids = ['a','b','c'];
  let board = apply(createBoard(), [
    {op:'add',id:'a',x:1,y:2,w:2,h:2},
    {op:'add',id:'b',kind:'note',x:4,y:4,w:3,h:1},
    {op:'add',id:'c',x:10,y:3,w:1,h:3},
  ]);
  let revision = 1;
  const edits = [];
  const pushState = () => page.evaluate(data => window.postMessage(data, '*'),
    {type:'state',board,revision,filename:'Arrangement'});
  await page.exposeFunction('sendToHost', async message => {
    if (message.type !== 'apply') return;
    assert.equal(message.revision, revision);
    edits.push(message.operations);
    board = apply(board, message.operations);
    revision++;
    await pushState();
  });
  await page.setContent(await fs.readFile(path.join(media, 'editor.html'), 'utf8'));
  await page.evaluate(() => {
    window.acquireVsCodeApi = () => ({getState:() => ({}), setState() {}, postMessage:window.sendToHost});
  });
  await page.addStyleTag({path:path.join(media, 'editor.css')});
  for (const name of ['vendor/notes.js','vendor/icons.js','notation.js','geometry.js','editor.js'])
    await page.addScriptTag({path:path.join(media,name)});
  await pushState();
  const node = id => page.locator('[data-node="' + id + '"]');
  const menu = page.getByRole('menu', {name:'Align & Distribute'});
  const openArrangement = () => page.getByRole('menuitem', {name:'Align & Distribute',exact:true}).click();
  const selectExtra = id => node(id).click({modifiers:['Shift']});
  await node('a').click({button:'right'});
  await expect(page.getByRole('menuitem',{name:'Align & Distribute'})).toHaveCount(0);
  await page.keyboard.press('Escape');
  await selectExtra('b');
  await node('a').click({button:'right'});
  await openArrangement();
  await expect(menu.getByRole('menuitem')).toHaveCount(6);
  await page.keyboard.press('Escape');
  await expect(node('a')).toBeFocused();

  await selectExtra('c');
  await node('a').click({button:'right'});
  await openArrangement();
  await expect(menu.getByRole('menuitem',{name:'Align left'})).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowUp');
  await expect(menu.getByRole('menuitem',{name:'Distribute horizontally'})).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => edits.length).toBe(1);
  assert.deepEqual(edits[0],[{op:'distribute',ids,axis:'x'}]);
  await expect(page.locator('.object.selected')).toHaveCount(3);
  assert.deepEqual(board.nodes.map(n => n.x),[1,5,10]);

  await page.setViewportSize({width:320,height:470});
  const toolbarMenu = page.locator('#selectionMenu');
  await toolbarMenu.click();
  await openArrangement();
  const bounds = await menu.boundingBox();
  assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 320);
  assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 470);
  await menu.getByRole('menuitem',{name:'Align top',exact:true}).click();
  await expect.poll(() => edits.length).toBe(2);
  assert.deepEqual(edits[1],[{op:'align',ids,axis:'y',anchor:'start'}]);
  assert.deepEqual(board.nodes.map(n => n.y),[2,2,2]);
  await expect(toolbarMenu).toBeFocused();
  await toolbarMenu.click();
  await openArrangement();
  await menu.getByRole('menuitem',{name:'Align top',exact:true}).click();
  const notice = page.locator('#notice');
  await expect(notice).toHaveText('Objects are already aligned.');
  await toolbarMenu.click();
  await openArrangement();
  await menu.getByRole('menuitem',{name:'Distribute vertically',exact:true}).click();
  await expect(notice).toHaveText('There is not enough space between the outer objects to distribute without overlap.');
  assert.equal(edits.length,2);
  assert.deepEqual(errors,[]);
});
