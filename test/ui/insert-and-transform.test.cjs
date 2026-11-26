'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium, expect} = require('@playwright/test');
const {createBoard, apply} = require('../../model');

async function openEditor(t, initialBoard, viewport) {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const operations = [];
  await page.exposeFunction('sendToHost', message => {
    if (message.type === 'apply') operations.push(message);
  });
  const media = path.join(__dirname, '../../media');
  await page.setContent(await fs.readFile(path.join(media, 'editor.html'), 'utf8'));
  await page.evaluate(() => {
    window.acquireVsCodeApi = () => ({getState:() => ({}), setState() {}, postMessage:window.sendToHost});
  });
  await page.addStyleTag({path:path.join(media, 'editor.css')});
  for (const name of ['vendor/notes.js', 'vendor/icons.js', 'notation.js', 'geometry.js', 'editor.js'])
    await page.addScriptTag({path:path.join(media, name)});
  const send = (message) => page.evaluate(data => window.postMessage(data, '*'), message);
  const state = (board, revision, filename = 'Test board') => send({type:'state', board, revision, filename});
  await state(initialBoard, 1);
  return {page, operations, state, send};
}

test('Insert finds note aliases and MPO, then focuses the acknowledged note', async t => {
  const board = apply(createBoard(), [{op:'createSequence',id:'sequence',label:'Example sequence'}]);
  const {page, operations, state} = await openEditor(t, board, {width:680,height:560});
  await expect(page.getByRole('complementary', {name:'Operation sequences'})).toBeVisible();
  await page.locator('#insert').click();
  const dialog = page.getByRole('dialog', {name:'Insert'});
  const search = dialog.getByRole('searchbox');
  const entries = dialog.locator('.insert-grid').getByRole('button');
  const define = dialog.locator('footer').getByRole('button', {name:'Define notation'});
  await expect(search).toBeFocused();
  await expect(search).toHaveAttribute('placeholder', 'Search objects and templates');
  await expect(dialog.getByRole('heading', {name:'Network templates'})).toBeVisible();
  await expect(entries.filter({hasText:'Define notation'})).toHaveCount(0);
  for (const query of ['equation', 'LaTeX', 'markdown eq']) {
    await search.fill(query);
    await expect(entries).toHaveText(['Note']);
  }
  for (const query of ['mpo', 'matrix product op']) {
    await search.fill(query);
    await expect(entries).toHaveText(['Matrix product operator']);
  }
  await search.fill('no such entry');
  await expect(search).toHaveValue('no such entry');
  await expect(entries).toHaveCount(0);
  await expect(dialog.getByText('No matching components.')).toBeVisible();
  await search.press('Enter');
  await expect(dialog).toBeVisible();
  await define.click();
  await expect(page.getByRole('dialog', {name:'Define notation'})).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('#insert').click();
  await search.fill('latex');
  await search.press('ArrowDown');
  await expect(entries).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => operations.length).toBe(1);
  const [insert] = operations[0].operations;
  assert.equal(insert.kind, 'note');
  await expect(dialog).toBeHidden();

  const unrelated = apply(board, [{op:'add',kind:'note',id:'other-note',x:1,y:1}]);
  await state(unrelated, 2);
  await expect(page.locator('[data-node="other-note"]')).toHaveAttribute('aria-pressed', 'false');
  const input = page.getByRole('textbox', {name:'Markdown and LaTeX'});
  await expect(input).toBeHidden();

  await state(apply(unrelated, [insert]), 3);
  await expect(page.locator('[data-node="' + insert.id + '"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(input).toBeFocused();
  await page.keyboard.type('$x$');
  await expect(input).toHaveValue('$x$');
});

for (const {mode, factorization, width} of [
  {mode:'Split', factorization:'qr', width:1024},
  {mode:'Split', factorization:'svd', width:680},
  {mode:'Fuse', width:320},
]) {
  const action = factorization ? mode + ' (' + factorization.toUpperCase() + ')' : mode;
  test(action + ' keeps its options on stale rejection and closes after retry succeeds', async t => {
    const board = apply(createBoard(), [
      {op:'add',id:'tensor-a',x:3,y:4},
      {op:'leg',id:'tensor-a',side:'left',dim:2},
      {op:'leg',id:'tensor-a',side:'right',dim:3},
      {op:'leg',id:'tensor-a',side:'bottom',dim:4},
    ]);
    const {page, operations, state, send} = await openEditor(t, board, {width,height:620});
    const tensor = page.locator('[data-node="tensor-a"]');
    await tensor.click({button:'right'});
    await page.getByRole('menuitem', {name:mode,exact:true}).click();
    const split = mode === 'Split';
    const dialog = page.getByRole('dialog', {name:split ? 'Split tensor' : 'Fuse open axes'});
    const submit = dialog.getByRole('button', {name:split ? 'Split tensor' : 'Fuse axes'});
    const method = dialog.getByRole('combobox', {name:'Factorization'});
    const axes = dialog.getByRole('checkbox');
    const error = dialog.getByRole('alert');
    await submit.click();
    await expect(error).toHaveText(split ? 'Choose some, but not all, axes.' : 'Choose at least two axes.');
    assert.equal(operations.length, 0);

    if (split) await method.selectOption(factorization);
    await axes.nth(0).check();
    if (!split) await axes.nth(1).check();
    await submit.click();
    await expect.poll(() => operations.length).toBe(1);
    await expect(submit).toBeDisabled();
    assert.equal(operations[0].revision, 1);

    const latest = apply(board, [{op:'update', id:'tensor-a', changes:{label:'Renamed tensor'}}]);
    await state(latest, 2, 'Updated board');
    await expect(page.locator('#filename')).toHaveText('Updated board');
    await expect(submit).toBeDisabled();
    await expect(tensor).toHaveAttribute('aria-pressed', 'true');
    const rejection = 'The board changed. Review its current state and retry.';
    await send({type:'error',message:rejection});
    await expect(error).toHaveText(rejection);
    await expect(axes.nth(0)).toHaveAccessibleDescription(rejection);
    await expect(axes.nth(0)).toBeChecked();
    if (split) await expect(method).toHaveValue(factorization);
    else await expect(axes.nth(1)).toBeChecked();

    await submit.click();
    await expect.poll(() => operations.length).toBe(2);
    assert.equal(operations[1].revision, 2);
    assert.deepEqual(operations[1].operations, operations[0].operations);
    await expect(dialog).toBeVisible();
    await state(apply(latest, operations[1].operations), 3);
    await expect(dialog).toBeHidden();
    if (split) await expect(page.locator('.object.selected')).toHaveCount(factorization === 'qr' ? 2 : 3);
    else await expect(tensor).toHaveAttribute('aria-pressed', 'true');
  });
}
