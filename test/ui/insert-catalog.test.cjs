'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {expect} = require('@playwright/test');
const {createBoard, apply} = require('../../model');
const {openEditor} = require('./insert-editor.cjs');

const button = (root, name) => root.getByRole('button', {name, exact:true});
const tab = (root, name) => root.getByRole('tab', {name, exact:true});
const catalog = page => page.getByRole('dialog', {name:'Insert', exact:true});
const projector = {id:'matrix-probe', label:'Matrix probe', shape:'diamond'};

async function rightClickBlank(page, grid, offset) {
  const screen = await page.locator('#canvas').evaluate((canvas, offset) => {
    const bounds = canvas.getBoundingClientRect();
    for (const yFraction of [.8,.2,.6,.4]) {
      for (const xFraction of [offset,.14,.32,.52,.76]) {
        const x = Math.floor(bounds.left + bounds.width * xFraction);
        const y = Math.floor(bounds.top + bounds.height * yFraction);
        const hit = document.elementFromPoint(x,y);
        if (canvas.contains(hit) && !hit.closest('[data-node], [data-index], [role="button"]')) return {x,y};
      }
    }
    throw new Error('No exposed blank canvas point found');
  }, offset);
  const anchor = await page.locator('#world').evaluate((world, {screen, grid}) => {
    const point = new DOMPoint(screen.x,screen.y).matrixTransform(world.getScreenCTM().inverse());
    return {x:Math.round(point.x / grid), y:Math.round(point.y / grid)};
  }, {screen, grid});
  await page.mouse.click(screen.x,screen.y,{button:'right'});
  await expect(catalog(page)).toBeVisible();
  return anchor;
}

async function expectFit(dialog) {
  // Controls can be clipped by a nested scrolling panel even when the dialog fits.
  await expect(dialog).toBeInViewport({ratio:1});
  for (const element of await dialog.locator('button:visible, input:visible, select:visible, summary:visible').all()) {
    await expect(element).toBeInViewport({ratio:1});
  }
  const overflow = await dialog.evaluate(root => [root, ...root.querySelectorAll('*')]
    .filter(el => el instanceof HTMLElement && el.clientWidth && el.clientHeight)
    .filter(el => (el === root || /auto|scroll/.test(getComputedStyle(el).overflowX + getComputedStyle(el).overflowY)) &&
      (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1))
    .map(el => el.tagName + '.' + el.className));
  assert.deepEqual(overflow, []);
}

for (const viewport of [{width:360,height:640}, {width:680,height:560}]) {
  test(`Insert browsing and keyboard return fit ${viewport.width}×${viewport.height}`, async t => {
    const board = apply(createBoard(), [{op:'defineNotation', notation:projector}]);
    const {page, operations} = await openEditor(t, board, viewport);
    const open = page.locator('#insert');
    const dialog = catalog(page);
    await open.press('Enter');
    await expect(dialog.getByRole('tab')).toHaveText(['Components','Examples','Custom blocks']);
    await expect(tab(dialog,'Components')).toHaveAttribute('aria-selected','true');
    const initialBox = await dialog.boundingBox();
    const canvasBox = await page.locator('#canvas').boundingBox();
    assert.ok(Math.abs(2 * initialBox.x + initialBox.width - 2 * canvasBox.x - canvasBox.width) < 2);
    assert.ok(Math.abs(2 * initialBox.y + initialBox.height - 2 * canvasBox.y - canvasBox.height) < 2);
    await expect(dialog.getByRole('tabpanel').getByRole('heading')).toHaveCount(0);
    const choices = dialog.locator('.insert-grid').getByRole('button');
    await expect(choices).toHaveText(['Tensor','Note','Plot from data','Code reference','Quantum circuit']);
    await expect(dialog).toBeInViewport({ratio:1});
    const tensor = button(dialog,'Tensor');
    await tensor.press('Enter');
    await expect(button(dialog,'General tensor')).toBeFocused();
    await expect(choices).toHaveCount(10);
    await expect(dialog.locator('.insert-grid:visible')).toHaveCount(1);
    await expect(dialog.getByRole('tabpanel').getByRole('heading')).toHaveCount(0);
    for (const name of ['Matrix','Scalar','Unitary']) await expect(button(dialog,name)).toBeVisible();
    assert.deepEqual(await dialog.boundingBox(), initialBox);
    await button(dialog,'Back to components').press('Enter');
    await expect(tensor).toBeFocused();
    await tab(dialog,'Components').press('ArrowRight');
    await expect(tab(dialog,'Examples')).toHaveAttribute('aria-selected','true');
    await expect(button(dialog,'Quantum teleportation')).toBeVisible();
    await expect(dialog.getByRole('tabpanel').getByRole('heading')).toHaveCount(0);
    assert.deepEqual(await dialog.boundingBox(), initialBox);
    await tab(dialog,'Examples').press('ArrowRight');
    await expect(tab(dialog,'Custom blocks')).toHaveAttribute('aria-selected','true');
    await expect(button(dialog,'Edit Matrix probe')).toBeVisible();
    await expect(dialog.getByRole('tabpanel').getByRole('heading')).toHaveCount(0);
    assert.deepEqual(await dialog.boundingBox(), initialBox);
    await button(dialog,'New custom block').press('Enter');
    const form = page.getByRole('dialog',{name:'New custom block'});
    await expectFit(form);
    await button(form,'Cancel').press('Enter');
    await expect(tab(dialog,'Custom blocks')).toHaveAttribute('aria-selected','true');
    await page.keyboard.press('Escape');
    await expect(open).toBeFocused();
    assert.deepEqual(operations, []);
  });
}

test('Insert follows the exposed canvas while long collections scroll inside the picker', async t => {
  const blocks = Array.from({length:24}, (_, i) => ({
    op:'defineNotation', notation:{...projector, id:'probe-' + i, label:'Probe ' + i}
  }));
  const {page} = await openEditor(t, apply(createBoard(), blocks), {width:900,height:640});
  const sidebar = page.locator('#sidebar');
  if (!await sidebar.isVisible()) await page.locator('#sequence').click();
  await page.locator('#insert').click();
  const dialog = catalog(page);
  await tab(dialog,'Custom blocks').click();
  for (const viewport of [{width:900,height:640}, {width:320,height:640}]) {
    await page.setViewportSize(viewport);
    const canvas = await page.locator('#canvas').boundingBox();
    const drawer = await sidebar.boundingBox();
    const right = viewport.width === 900 ? drawer.x : canvas.x + canvas.width;
    const bottom = viewport.width === 900 ? canvas.y + canvas.height : drawer.y;
    await expect.poll(async () => {
      const box = await dialog.boundingBox();
      return Math.max(Math.abs(2 * box.x + box.width - canvas.x - right),
        Math.abs(2 * box.y + box.height - canvas.y - bottom));
    }).toBeLessThan(2);
    const bounds = await dialog.boundingBox();
    assert.ok(bounds.x >= canvas.x && bounds.y >= canvas.y);
    const search = dialog.getByRole('searchbox');
    const searchBox = await search.boundingBox();
    await button(dialog,'New custom block').scrollIntoViewIfNeeded();
    await expect(button(dialog,'New custom block')).toBeInViewport({ratio:1});
    assert.ok(await dialog.locator('.catalog-results').evaluate(el => el.scrollTop > 0));
    assert.deepEqual(await search.boundingBox(), searchBox);
    await search.fill('absent');
    await expect(dialog.getByRole('status')).toBeVisible();
    assert.deepEqual(await dialog.boundingBox(), bounds);
    await search.fill('');
  }
  await page.setViewportSize({width:320,height:360});
  const end = button(dialog,'New custom block');
  await end.scrollIntoViewIfNeeded();
  await expect(end).toBeInViewport({ratio:1});
  await end.press('Enter');
  await expect(page.getByRole('dialog',{name:'New custom block'})).toBeVisible();
});

test('one query finds a tensor variant, network example and board-local block', async t => {
  const board = apply(createBoard(), [{op:'defineNotation', notation:projector}]);
  const {page, operations} = await openEditor(t, board, {width:680,height:560});
  await page.locator('#insert').press('Enter');
  const dialog = catalog(page);
  const search = dialog.getByRole('searchbox', {name:'Find an item to insert'});
  await search.fill('matrix');
  await expect(dialog.getByRole('tabpanel').getByRole('heading'))
    .toHaveText(['Components','Examples','Custom blocks']);
  for (const name of ['Matrix','Matrix product operator','Matrix probe']) {
    await expect(button(dialog,name)).toBeVisible();
  }
  await search.fill('matrix probe');
  await search.press('ArrowDown');
  await expect(button(dialog,'Matrix probe')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => operations.length).toBe(1);
  const [op] = operations[0].operations;
  assert.equal(op.kind, projector.id);
  assert.equal(apply(board,[op]).nodes[0].label, projector.label);
});

test('canvas insertion snaps a variant to the clicked cell and cancel discards that anchor', async t => {
  let board = apply(createBoard(), [{op:'add',kind:'tensor',id:'original',x:0,y:0}]);
  const {page, operations, state} = await openEditor(t, board, {width:900,height:640});
  const dialog = catalog(page);
  const open = page.locator('#insert');
  async function chooseMatrix() {
    await button(dialog,'Tensor').click();
    await button(dialog,'Matrix').click();
    await expect.poll(() => operations.length).toBe(1);
    const [op] = operations.shift().operations;
    assert.equal(op.op, 'primitive');
    assert.equal(op.name, 'matrix');
    return op;
  }
  const anchor = await rightClickBlank(page,board.grid,.22);
  const first = await chooseMatrix();
  assert.deepEqual({x:first.x,y:first.y}, anchor);
  board = apply(board,[first]);
  await state(board,2);
  await expect(page.locator('[data-node="' + first.id + '"]')).toBeVisible();
  const cancelled = await rightClickBlank(page,board.grid,.10);
  await button(dialog,'Tensor').click();
  await page.keyboard.press('Escape');
  await expect(button(dialog,'Tensor')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  assert.deepEqual(operations, []);
  await open.click();
  const second = await chooseMatrix();
  assert.notDeepEqual({x:second.x,y:second.y}, cancelled);
  await state(apply(board,[second]),3);
  await expect(page.locator('[data-node="' + second.id + '"]')).toBeVisible();
  await page.locator('[data-node="original"]').click({button:'right'});
  await expect(page.getByRole('menuitem',{name:'Edit properties'})).toBeVisible();
  await expect(dialog).toBeHidden();
});

test('custom definitions are board-local and preserve placement across acknowledged edits', async t => {
  let board = apply(createBoard(), [
    {op:'defineNotation', notation:projector},
    {op:'add', id:'saved-probe', kind:projector.id},
    {op:'createSequence', id:'snapshot', label:'Capture probe'},
    {op:'delete', ids:['saved-probe']},
    {op:'add', id:'ordinary', kind:'tensor'},
  ]);
  const {page, operations, state, send} = await openEditor(t, board, {width:680,height:560});
  let revision = 1;
  async function take() {
    await expect.poll(() => operations.length).toBe(1);
    const message = operations.shift();
    assert.equal(message.revision, revision);
    return message.operations;
  }
  async function acknowledge(batch) {
    board = apply(board,batch);
    await state(board,++revision);
  }
  const dialog = catalog(page);
  const custom = tab(dialog,'Custom blocks');
  const anchor = await rightClickBlank(page,board.grid,.18);
  await custom.click();
  await expect(button(dialog,'Delete Matrix probe')).toBeDisabled();
  await expect(dialog.getByText(/in saved steps/)).toHaveCount(0);
  await button(dialog,'New custom block').click();
  const create = page.getByRole('dialog',{name:'New custom block'});
  const name = create.getByRole('textbox',{name:'Display name'});
  const id = create.getByRole('textbox',{name:'Kind identifier'});
  await name.fill('Matrix probe');
  await button(create,'Create custom block').click();
  await expect(id).toBeFocused();
  assert.equal(await id.evaluate(el => el.validity.valid),false);
  assert.deepEqual(operations, []);
  await name.fill('Boundary map');
  await id.fill('boundary-map');
  await create.getByRole('combobox',{name:'Shape'}).selectOption('diamond');
  await button(create,'Create custom block').click();
  const definition = await take();
  assert.deepEqual(definition,[{op:'defineNotation',notation:{id:'boundary-map',label:'Boundary map',shape:'diamond'}}]);
  await expect(button(create,'Create custom block')).toBeDisabled();
  await acknowledge(definition);
  await expect(button(dialog,'Boundary map')).toBeFocused();
  await expect(custom).toHaveAttribute('aria-selected','true');
  await button(dialog,'Edit Boundary map').click();
  const edit = page.getByRole('dialog',{name:'Edit custom block'});
  await expect(edit.getByRole('textbox',{name:'Kind identifier'})).toBeDisabled();
  await edit.getByRole('textbox',{name:'Display name'}).fill('Unsaved name');
  await page.keyboard.press('Escape');
  await expect(button(dialog,'Edit Boundary map')).toBeFocused();
  assert.deepEqual(operations, []);
  await button(dialog,'Edit Boundary map').press('Enter');
  await edit.getByRole('textbox',{name:'Display name'}).fill('Boundary operator');
  await edit.getByRole('combobox',{name:'Shape'}).selectOption('triangle');
  await button(edit,'Save changes').click();
  const update = await take();
  assert.deepEqual(update,[{op:'updateNotation',id:'boundary-map',changes:{label:'Boundary operator',shape:'triangle'}}]);
  await expect(button(edit,'Save changes')).toBeDisabled();
  await acknowledge([{op:'update',id:'ordinary',changes:{label:'Concurrent edit'}}]);
  await expect(edit).toBeVisible();
  await send({type:'error',message:'The board changed. Review and retry.'});
  await expect(edit.getByRole('alert')).toHaveText('The board changed. Review and retry.');
  await expect(edit.getByRole('textbox',{name:'Display name'})).toHaveValue('Boundary operator');
  await expect(edit.getByRole('combobox',{name:'Shape'})).toHaveValue('triangle');
  await button(edit,'Save changes').press('Enter');
  const retry = await take();
  assert.deepEqual(retry,update);
  await acknowledge(retry);
  await expect(custom).toHaveAttribute('aria-selected','true');
  await button(dialog,'Boundary operator').click();
  const batch = await take();
  assert.equal(batch.length,1);
  const [node] = batch;
  assert.deepEqual(node,{op:'add',id:node.id,kind:'boundary-map',label:'Boundary operator',...anchor});
  await acknowledge(batch);
  await expect(page.locator('[data-node="' + node.id + '"]')).toBeVisible();
  await page.locator('#insert').click();
  await custom.click();
  await expect(button(dialog,'Delete Boundary operator')).toBeDisabled();
  await expect(dialog.getByText(/on canvas/)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await acknowledge([{op:'delete',ids:[node.id]}]);
  await page.locator('#insert').click();
  await custom.click();
  const remove = button(dialog,'Delete Boundary operator');
  await remove.click();
  const confirm = page.getByRole('dialog',{name:'Delete custom block'});
  await expect(button(confirm,'Cancel')).toBeFocused();
  await button(confirm,'Cancel').press('Enter');
  await expect(remove).toBeFocused();
  assert.deepEqual(operations, []);
  await remove.press('Enter');
  await button(confirm,'Delete block').press('Enter');
  const deletion = await take();
  assert.deepEqual(deletion,[{op:'deleteNotation',id:'boundary-map'}]);
  await expect(button(confirm,'Delete block')).toBeDisabled();
  await acknowledge(deletion);
  await expect(custom).toHaveAttribute('aria-selected','true');
  await expect(button(dialog,'Boundary operator')).toHaveCount(0);
  await expect(button(dialog,'Matrix probe')).toBeVisible();
  await page.keyboard.press('Escape');
  await state(createBoard(),++revision,'A different board');
  await expect(page.locator('[data-node="ordinary"]')).toHaveCount(0);
  await page.locator('#insert').click();
  await custom.click();
  await expect(dialog.getByText('No custom blocks yet.')).toBeVisible();
  await expect(button(dialog,'Matrix probe')).toHaveCount(0);
});
