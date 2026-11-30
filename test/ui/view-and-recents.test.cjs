'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium, expect} = require('@playwright/test');
const {createBoard, apply} = require('../../model');

async function openEditor(t, initialBoard) {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:680,height:560}});
  page.setDefaultTimeout(7000);
  const errors = [];
  const messages = [];
  page.on('pageerror', error => {
    errors.push(error.message);
    t.diagnostic(error.stack);
  });
  t.after(() => assert.deepEqual(errors, []));
  await page.exposeFunction('sendToHost', message => messages.push(message));

  const media = path.join(__dirname, '../../media');
  const markup = await fs.readFile(path.join(media, 'editor.html'), 'utf8');
  const send = message => page.evaluate(data => window.postMessage(data, '*'), message);
  let board = initialBoard;
  let revision = 1;
  async function load(view = {}) {
    await page.setContent(markup);
    await page.evaluate(initial => {
      window.viewState = initial;
      window.acquireVsCodeApi = () => ({
        getState:() => window.viewState,
        setState:state => { window.viewState = structuredClone(state); },
        postMessage:window.sendToHost,
      });
    }, view);
    await page.addStyleTag({path:path.join(media, 'editor.css')});
    for (const name of ['vendor/notes.js', 'vendor/icons.js', 'notation.js', 'geometry.js', 'circuit.js', 'circuit-editor.js', 'editor.js'])
      await page.addScriptTag({path:path.join(media, name)});
    await send({type:'state', board, revision, filename:'Test board'});
    await expect(page.locator('#zoom')).toBeEnabled();
  }
  await load();
  return {
    page, send,
    view: () => page.evaluate(() => window.viewState),
    async reload(view) {
      await page.goto('about:blank');
      await load(view);
    },
    async take(type) {
      await expect.poll(() => messages.some(message => message.type === type)).toBe(true);
      return messages.splice(messages.findIndex(message => message.type === type), 1)[0];
    },
    async edit(operations) {
      board = apply(board, operations);
      await send({type:'state', board, revision:++revision, filename:'Test board'});
    },
    operations: () => messages.filter(message => message.type === 'apply'),
  };
}

test('Canvas settings anchor to their trigger and keep dimensions in local view state', async t => {
  const board = apply(createBoard(), [{op:'add', id:'a', x:2, y:2}, {op:'leg', id:'a', dim:3}]);
  const editor = await openEditor(t, board);
  const {page} = editor;
  const trigger = page.locator('#zoom');
  const canvas = page.locator('#canvas');
  const panel = page.getByRole('dialog', {name:'Zoom options'});
  const grid = panel.getByRole('spinbutton', {name:'Cell size (pixels)'});
  const shape = panel.getByRole('combobox', {name:'Ordinary tensor shape'});
  const dimensions = panel.getByRole('checkbox', {name:'Show index dimensions'});

  for (const width of [320, 680, 1120]) {
    await page.setViewportSize({width,height:560});
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await expect(panel.getByRole('slider')).toBeFocused();
    await grid.focus();
    const anchor = await trigger.boundingBox();
    const box = await panel.boundingBox();
    assert.ok(box.y + box.height <= anchor.y && box.x >= 0 && box.x + box.width <= width);
    await page.keyboard.press('Tab');
    await expect(shape).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(dimensions).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(trigger).toBeFocused();
  }

  await trigger.click();
  await trigger.click();
  await expect(panel).toBeHidden();
  await trigger.click();
  await dimensions.uncheck();
  await expect(canvas).toHaveClass(/hide-dimensions/);
  assert.equal((await editor.view()).dimensionsVisible, false);
  assert.deepEqual(editor.operations(), []);
  await page.locator('header .brand').click();
  await expect(panel).toBeHidden();
  await editor.reload(await editor.view());

  await trigger.click();
  await expect(panel.getByRole('button', {name:/apply/i})).toHaveCount(0);
  await expect(dimensions).not.toBeChecked();
  await grid.fill('7');
  await grid.press('Enter');
  await expect(panel).toBeVisible();
  await expect(grid).toHaveAttribute('aria-invalid', 'true');
  await expect(panel.getByRole('status')).toHaveText('Enter 8–128 whole pixels.');
  assert.deepEqual(editor.operations(), []);

  await grid.fill('48');
  await expect(grid).not.toHaveAttribute('aria-invalid', 'true');
  await grid.press('Enter');
  const gridEdit = await editor.take('apply');
  assert.deepEqual(gridEdit.operations, [{op:'grid',size:48}]);
  await expect(grid).toBeFocused();

  // A board edit waits for the current revision, while a view preference applies immediately.
  await shape.selectOption('square');
  await dimensions.check();
  await expect(canvas).not.toHaveClass(/hide-dimensions/);
  await expect(panel).toBeVisible();
  assert.deepEqual(editor.operations(), []);
  await editor.edit(gridEdit.operations);
  const shapeEdit = await editor.take('apply');
  assert.equal(shapeEdit.revision, gridEdit.revision + 1);
  assert.deepEqual(shapeEdit.operations, [{op:'tensorShape',shape:'square'}]);
  await editor.edit(shapeEdit.operations);
  await expect(page.getByLabel('Cell size (pixels)')).toHaveValue('48');
  await expect(page.locator('[data-node="a"] rect.body')).toBeVisible();
  await expect(shape).toHaveValue('square');
  await expect(panel).toBeVisible();

  await grid.fill('52');
  const debounced = await editor.take('apply');
  assert.deepEqual(debounced.operations, [{op:'grid',size:52}]);
  await grid.fill('56');
  await grid.press('Tab');
  await expect(shape).toBeFocused();
  assert.deepEqual(editor.operations(), []);
  await editor.edit(debounced.operations);
  const blurred = await editor.take('apply');
  assert.deepEqual(blurred.operations, [{op:'grid',size:56}]);
  await editor.edit(blurred.operations);
  await expect(page.getByLabel('Cell size (pixels)')).toHaveValue('56');
  await expect(grid).toHaveValue('56');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('Zoom slider applies live changes, aligns with the toolbar, and keeps framing actions', async t => {
  const board = apply(createBoard(), [
    {op:'add', id:'a', x:2, y:2},
    {op:'add', id:'b', x:40, y:25},
  ]);
  const editor = await openEditor(t, board);
  const {page} = editor;
  const trigger = page.locator('#zoom');
  const panel = page.getByRole('dialog', {name:'Zoom options'});
  const percent = panel.getByRole('slider', {name:'Zoom percentage'});
  const boardFit = (await editor.view()).camera.z;
  const fit = page.locator('#fit');
  await expect(fit).toHaveAccessibleName('Fit board');
  await expect(fit).toHaveText('');
  await expect(fit.locator('svg')).toBeVisible();

  for (const width of [320, 680, 1120]) {
    await page.setViewportSize({width,height:560});
    await trigger.focus();
    await page.keyboard.press('Space');
    await expect(percent).toBeFocused();
    const anchor = await page.locator('#zoomtools').boundingBox();
    const box = await panel.boundingBox();
    assert.ok(box.y + box.height <= anchor.y && box.x >= 0 && box.x + box.width <= width);
    assert.ok(Math.abs(box.x - anchor.x) < 1, `Left edges differ at ${width}px`);
    assert.ok(Math.abs((box.x + box.width) - (anchor.x + anchor.width)) < 1, `Right edges differ at ${width}px`);
    const settings = await panel.locator('#canvasSettings').boundingBox();
    const sliderBox = await percent.boundingBox();
    assert.ok(sliderBox.y >= settings.y + settings.height);
    for (const icon of await panel.locator('.zoom-controls button svg').all()) {
      const glyph = await icon.boundingBox();
      assert.ok(Math.abs(sliderBox.y + sliderBox.height / 2 - glyph.y - glyph.height / 2) < 1);
    }
    await expect(panel.getByRole('button',{name:/^Fit /})).toHaveCount(0);
    await page.keyboard.press('Tab');
    await expect(panel.getByRole('button', {name:'Zoom in'})).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(trigger).toBeFocused();
  }
  await page.setViewportSize({width:680,height:560});
  await trigger.click();
  await expect(panel.getByRole('button',{name:'Apply'})).toHaveCount(0);
  await expect(panel.getByRole('button',{name:'Actual size'})).toHaveCount(0);
  await percent.press('End');
  await expect(trigger).toHaveText('400%');
  await percent.press('ArrowLeft');
  await expect(trigger).toHaveText('375%');
  await expect(percent).toHaveAttribute('aria-valuetext','375%');
  await expect(panel).toBeVisible();
  const track = await percent.boundingBox();
  const center = await panel.getByText('100%',{exact:true}).boundingBox();
  assert.ok(Math.abs(center.x + center.width / 2 - (track.x + track.width / 2)) <= 1);
  await page.mouse.click(track.x + track.width / 2,track.y + track.height / 2);
  await expect(trigger).toHaveText('100%');
  await expect(percent).toHaveValue('18');
  await percent.press('ArrowLeft');
  await expect(trigger).toHaveText('95%');
  assert.equal((await editor.view()).camera.z, 0.95);
  assert.deepEqual(editor.operations(), []);
  await editor.reload(await editor.view());
  await expect(trigger).toHaveText('95%');
  await fit.click();
  assert.equal((await editor.view()).camera.z, boardFit);
  await page.locator('[data-node="a"]').click();
  await expect(fit).toHaveAccessibleName('Fit selection');
  await expect(fit.locator('circle')).toBeVisible();
  await page.locator('#canvas').press('f');
  const framed = (await editor.view()).camera;
  await fit.click();
  assert.deepEqual((await editor.view()).camera,framed);
  assert.ok((await editor.view()).camera.z > boardFit);
  await expect(page.locator('[data-node="a"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#canvas').click({position:{x:2,y:2}});
  await expect(fit).toHaveAccessibleName('Fit board');
  await expect(fit.locator('circle')).toBeHidden();
  await page.locator('#canvas').press('f');
  assert.equal((await editor.view()).camera.z,boardFit);
  await trigger.click();
  await panel.getByRole('button',{name:'Zoom in'}).focus();
  await page.keyboard.press('Tab');
  await expect(page.locator('#fit')).toBeFocused();
  await expect(panel).toBeHidden();
});

test('The sidebar overlays a stationary canvas and fit frames the exposed area', async t => {
  const board = apply(createBoard(), [
    {op:'add', id:'a', x:2, y:2},
    {op:'leg', id:'a', side:'right', dim:2},
    {op:'leg', id:'a', side:'bottom', dim:2},
  ]);
  const editor = await openEditor(t, board);
  const {page} = editor;
  const node = page.locator('[data-node="a"]');
  const drawer = page.locator('#sidebar');
  const toggle = page.getByRole('button', {name:'Inspect board'});
  const collapse = page.getByRole('button', {name:'Collapse sidebar'});
  const properties = page.getByRole('button', {name:'Properties', exact:true});
  const canvas = page.locator('#canvas');
  const view = () => page.evaluate(() => {
    const bounds = document.getElementById('canvas').getBoundingClientRect();
    return {canvas:bounds.toJSON(), transform:document.getElementById('world').getAttribute('transform')};
  });

  for (const [width, height] of [[320,400], [375,680], [500,560], [680,560], [1120,680]]) {
    await page.setViewportSize({width,height});
    await editor.reload({camera:{x:3 - 2 * board.grid, y:5 - 2 * board.grid, z:1}});
    await expect(drawer).toBeHidden();
    const initialView = await view();
    const nodeBounds = await node.locator('.body').boundingBox();
    await page.mouse.click(nodeBounds.x + nodeBounds.width / 2, nodeBounds.y + nodeBounds.height / 2);
    await expect(drawer).toBeHidden();
    await page.getByRole('button',{name:'Edit properties',exact:true}).press('Enter');
    await expect(drawer).toBeVisible();
    await expect(node).toHaveAttribute('aria-pressed', 'true');
    assert.deepEqual(await view(), initialView);

    const drawerBounds = await drawer.boundingBox();
    const stage = initialView.canvas;
    assert.ok(drawerBounds.x >= stage.x && drawerBounds.y >= stage.y);
    assert.equal(drawerBounds.x + drawerBounds.width, stage.right);
    assert.equal(drawerBounds.y + drawerBounds.height, stage.bottom);
    await expect(properties).toHaveAttribute('aria-pressed', 'true');
    await canvas.click({position:{x:1,y:1}});
    await expect(drawer).toBeHidden();
    await expect(node).toHaveAttribute('aria-pressed','false');
    assert.deepEqual(await view(), initialView);

    await node.press('Enter');
    await toggle.press('Enter');
    await canvas.click({position:{x:1,y:1}});
    await expect(node).toHaveAttribute('aria-pressed','false');
    await expect(drawer).toContainText('Select one canvas object or index');
    await node.press('Enter');
    await node.press('F2');
    await expect(drawer.getByRole('textbox',{name:'Label',exact:true})).toBeFocused();
    await canvas.click({position:{x:1,y:1}});
    await expect(node).toHaveAttribute('aria-pressed','false');
    await expect(drawer.getByText('Select one canvas object or index', {exact:false})).toBeVisible();
    await toggle.press('Enter');
    await expect(drawer).toBeHidden();
    await node.press('Enter');
    await node.press('F2');
    await expect(drawer).toBeVisible();
    assert.deepEqual(await view(), initialView);
    await collapse.press('Enter');
    await expect(node).toBeFocused();
    await expect(drawer).toBeHidden();
    assert.deepEqual(await view(), initialView);
    await toggle.press('Enter');
    await expect(properties).toBeFocused();
    assert.deepEqual(await view(), initialView);

    await page.locator('#fit').click();
    const fitted = await node.locator('.body').boundingBox();
    assert.ok(width <= 500 ? fitted.y + fitted.height < drawerBounds.y : fitted.x + fitted.width < drawerBounds.x);
    assert.notEqual((await view()).transform, initialView.transform);
    const fittedView = await view();
    await page.locator('#zoom').click();
    await page.getByRole('button', {name:'Zoom out', exact:true}).click();
    await page.keyboard.press('Escape');
    assert.notEqual((await view()).transform, fittedView.transform);
    await canvas.press('f');
    assert.deepEqual(await view(), fittedView);
    assert.deepEqual(editor.operations(), []);
  }
});

test('Transient properties close on deselection and Escape restores keyboard focus', async t => {
  const board = apply(createBoard(), [{op:'add',id:'a',label:'Original'}]);
  const {page,operations} = await openEditor(t,board);
  const node = page.locator('[data-node="a"]');
  const drawer = page.locator('#sidebar');
  const label = drawer.getByRole('textbox',{name:'Label',exact:true});
  const canvas = page.locator('#canvas');
  for (const open of [async () => { await node.click(); await node.press('F2'); }, () => node.dblclick()]) {
    await open();
    await expect(label).toBeFocused();
    await canvas.click({position:{x:1,y:1}});
    await expect(node).toHaveAttribute('aria-pressed','false');
    await expect(drawer).toBeHidden();
  }
  await node.click();
  await node.press('F2');
  await label.fill('Discard');
  await page.keyboard.press('Escape');
  await expect(label).toHaveValue('Original');
  await expect(label).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(node).toBeFocused();
  assert.deepEqual(operations(),[]);
});

test('Circuit placement keeps dense slots distinct and skips occupied qubits and columns beyond the limit', async t => {
  const wires = Array.from({length:32}, (_, i) => ({id:`q${i}`,label:`q${i}`,kind:'quantum'}));
  const gates = [{id:'controlled',kind:'cx',col:63,targets:['q1'],controls:[{wire:'q0',value:1}]}];
  const board = apply(createBoard(), [{op:'add',kind:'circuit',id:'circuit',wires,gates}]);
  const {page} = await openEditor(t, board);
  await page.locator('[data-node="circuit"]').press('Enter');
  await expect(page.getByRole('button', {name:'Place gate', exact:true})).toHaveCount(0);
  await expect(page.locator('[data-circuit-part="add-wire"]')).toHaveCount(0);
  await expect(page.locator('[data-circuit-column="64"]')).toHaveCount(0);
  await expect(page.locator('[data-circuit-column="63"]')).toHaveCount(30);
  await expect(page.locator('[data-circuit-column="63"][data-circuit-row="q0"], [data-circuit-column="63"][data-circuit-row="q1"]')).toHaveCount(0);
  const adjacentSlots = page.locator('[data-circuit-row="q2"]:is([data-circuit-column="62"],[data-circuit-column="63"]) > .circuit-hit');
  const [left, right] = await adjacentSlots.evaluateAll(elements => elements.map(element => {
    const {x, width} = element.getBBox();
    return {x, width};
  }));
  assert.ok(left.x + left.width < right.x);
});

test('Insert opens a real teleportation circuit and edits classical feed-forward', async t => {
  const editor = await openEditor(t, createBoard());
  const {page} = editor;
  await page.setViewportSize({width:1200,height:760});
  await page.locator('#insert').click();
  const insert = page.getByRole('dialog', {name:'Insert',exact:true});
  await insert.getByRole('searchbox').fill('example circuit');
  await insert.getByRole('button', {name:'Quantum teleportation',exact:true}).click();
  const insertion = (await editor.take('apply')).operations;
  assert.equal(insertion[0].template, 'circuit');
  await editor.edit(insertion);
  await expect(page.locator('[data-circuit-gate]')).toHaveCount(8);
  await expect(page.locator('[data-circuit-wire]')).toHaveCount(5);
  await page.locator('[data-node]').press('Enter');
  const correction = page.locator('[data-circuit-part="gate"][data-circuit-gate="correct-x"]');
  await expect(correction).toHaveAccessibleName(/if a = 1/);
  await correction.press('Enter');
  await page.getByRole('button',{name:'Gate settings',exact:true}).click();
  const dialog = page.getByRole('dialog', {name:'Edit gate',exact:true});
  await dialog.getByRole('combobox',{name:'Bit equals',exact:true}).selectOption('0');
  await dialog.getByRole('button',{name:'Save gate',exact:true}).click();
  const changes = (await editor.take('apply')).operations;
  assert.deepEqual(changes[0].changes.gates.find(gate => gate.id === 'correct-x').condition, {wire:'c1',value:0});
  await editor.edit(changes);
  await expect(dialog).toBeHidden();
  await expect(correction).toHaveAccessibleName(/if a = 0/);
});

test('four tensor handles offer neighboring diagonals when a side is occupied', async t => {
  const board = apply(createBoard(), [
    {op:'add',id:'a',x:2,y:2},
    {op:'add',id:'b',x:2,y:8},
    {op:'connectEdges',from:{node:'a',side:'bottom'},to:{node:'b',side:'top'}},
  ]);
  const editor = await openEditor(t,board);
  const {page} = editor;
  const top = page.locator('[data-node="a"]');
  await top.press('Enter');
  await expect(top.locator('[data-add-side]:visible')).toHaveCount(4);
  const bottom = top.locator('[data-add-side="bottom"]');
  const bond = page.locator('[data-wire] .bond').first();
  const initialPath = await bond.getAttribute('d');
  for (const direction of ['bottom-right','bottom-left']) {
    await expect(bottom).toHaveAccessibleName(new RegExp('Add ' + direction + ' index'));
    await bottom.press('Enter');
    const {operations} = await editor.take('apply');
    assert.equal(operations[0].side,direction);
    await editor.edit(operations);
    await expect(top.locator('[data-add-side]:visible')).toHaveCount(4);
    await expect(bond).toHaveAttribute('d',initialPath);
  }
});

test('Recent inserts follow confirmed additions and never duplicate filtered results', async t => {
  const editor = await openEditor(t, createBoard());
  const {page} = editor;
  const dialog = page.getByRole('dialog', {name:'Insert'});
  const search = dialog.getByRole('searchbox');
  const history = dialog.locator('details').filter({has:page.getByText('Recent inserts',{exact:true})});
  const recent = history.locator('summary');
  const recentEntries = history.getByRole('button');
  const list = dialog.locator('.insert-grid').getByRole('button');
  const open = () => page.locator('#insert').click();
  async function choose(query, name) {
    await open();
    await search.fill(query);
    await expect(recent).toBeHidden();
    const item = dialog.locator('.insert-grid').getByRole('button', {name,exact:true});
    await expect(item).toHaveCount(1);
    await item.click();
  }
  async function commit(query, name) {
    await choose(query, name);
    await editor.edit((await editor.take('apply')).operations);
  }

  await choose('tensor', 'General tensor');
  const first = await editor.take('apply');
  await open();
  await expect(recent).toBeHidden();
  await page.keyboard.press('Escape');
  await editor.send({type:'error',message:'The board changed.'});
  await expect(page.locator('#notice')).toHaveText('The board changed.');
  await editor.edit([{op:'add', kind:'tensor', x:first.operations[0].x, y:first.operations[0].y}]);
  await open();
  await expect(recent).toBeHidden();
  await page.keyboard.press('Escape');

  await choose('plot', 'Plot from data');
  await editor.take('importPlot');
  await choose('code', 'Code reference');
  const file = await editor.take('addCode');
  await editor.edit([{op:'add', kind:'code', path:'script.py', x:file.x, y:file.y}]);
  await commit('tensor', 'General tensor');
  await commit('matrix product op', 'Matrix product operator');
  await commit('scalar', 'Scalar');
  await commit('latex', 'Note');
  await commit('tensor', 'General tensor');
  await open();
  await recent.press('Enter');
  const expected = ['General tensor', 'Note', 'Scalar', 'Matrix product operator', 'Code reference'];
  await expect(recentEntries).toHaveText(expected);
  await search.fill('latex');
  await expect(list).toHaveText(['Note']);
  await search.press('ArrowDown');
  await expect(list.first()).toBeFocused();
  await search.fill('no matching item');
  await expect(list).toHaveCount(0);
  await expect(dialog.getByText(/no match/i)).toBeVisible();
  await search.fill('');
  await expect(recent).toBeVisible();
  await expect(recentEntries).toHaveText(expected);
  await page.keyboard.press('Escape');
  await editor.reload(await editor.view());
  await open();
  await recent.press('Enter');
  await expect(recentEntries).toHaveText(expected);
  await page.keyboard.press('Escape');
  await choose('plot', 'Plot from data');
  const plot = await editor.take('importPlot');
  await editor.edit([{op:'add', kind:'plot', path:'series.csv', x:plot.x, y:plot.y}]);
  await open();
  await recent.press('Enter');
  await expect(recentEntries).toHaveText(['Plot from data', ...expected.slice(0,4)]);
});

test('zoom decimates visible dots while preserving the 24 px board grid', async t => {
  const editor = await openEditor(t, createBoard());
  const {page} = editor;
  const dots = page.locator('#dots');
  const camera = await editor.view();
  assert.equal(camera.camera.z,1);
  await expect(dots).toHaveAttribute('width','24');
  await page.locator('#zoom').click();
  const percent = page.getByRole('slider',{name:'Zoom percentage'});
  await percent.press('Home');
  for (let i=0;i<3;i++) await percent.press('ArrowRight');
  await expect(percent).toHaveAttribute('aria-valuetext','25%');
  await expect(dots).toHaveAttribute('width','24');
  await expect(page.getByLabel('Cell size (pixels)')).toHaveValue('24');
  assert.deepEqual(editor.operations(),[]);
});

test('circuits expose canvas labels, gate slots, endpoint drag and part deletion', async t => {
  const board = apply(createBoard(),[{op:'add',kind:'circuit',id:'circuit',columns:5,wires:[
    {id:'a',kind:'quantum',label:'a'}, {id:'b',kind:'quantum',label:'b'},
    {id:'c',kind:'quantum',label:'c'}
  ],gates:[{id:'controlled',kind:'cx',col:1,targets:['b'],controls:[{wire:'a',value:1}]}]}]);
  const editor = await openEditor(t,board);
  const {page} = editor;
  await page.setViewportSize({width:1220,height:780});
  const circuit = page.locator('[data-node="circuit"]');
  await expect(circuit.locator('[data-circuit-part]')).toHaveCount(0);
  await circuit.press('Enter');
  await page.locator('#sequence').click();
  const fit = page.locator('#inspector').getByRole('button',{name:'Fit selection',exact:true});
  await fit.click();
  await expect(page.locator('#inspector').getByRole('button',{name:'Place gate',exact:true})).toHaveCount(0);

  const title = circuit.locator('[data-circuit-part="title"] > rect');
  await title.dblclick();
  const label = page.getByRole('textbox',{name:'Circuit label',exact:true});
  await expect(label).toBeFocused();
  await label.fill('Controlled operation');
  await label.press('Enter');
  await editor.edit((await editor.take('apply')).operations);
  await expect(title.locator('..')).toHaveAccessibleName(/Controlled operation/);

  const stage = circuit.locator('[data-circuit-stage="0"]');
  await stage.press('F2');
  const columnTitle = page.getByRole('textbox',{name:'Column 1 title',exact:true});
  await columnTitle.fill('Start');
  await columnTitle.press('Enter');
  await editor.edit((await editor.take('apply')).operations);
  await expect(stage).toHaveAccessibleName('Column 1, Start');

  const output = circuit.locator('[data-circuit-wire="b"][data-circuit-field="output"]');
  await output.locator('rect').dblclick();
  const wireLabel = page.getByRole('textbox',{name:'Wire output label'});
  await wireLabel.fill('ψ');
  await wireLabel.press('Enter');
  await editor.edit((await editor.take('apply')).operations);
  await expect(output).toHaveAccessibleName(/ψ/);

  const control = circuit.locator('[data-circuit-endpoint="control"] > rect');
  const slot = circuit.locator('[data-circuit-column="1"][data-circuit-row="c"]');
  const mark = slot.locator('.circuit-affordance');
  await expect(mark).toHaveCSS('opacity','0');
  await expect(mark.locator('.circuit-plus-body')).toHaveAttribute('width','24');
  await slot.locator('.circuit-hit').hover();
  await expect(mark).toHaveCSS('opacity','1');
  const from = await control.boundingBox(), to = await slot.locator('.circuit-hit').boundingBox();
  await page.mouse.move(from.x + from.width/2, from.y + from.height/2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width/2, to.y + to.height/2,{steps:5});
  await expect(page.locator('.circuit-drop')).toBeVisible();
  await page.mouse.up();
  const move = (await editor.take('apply')).operations;
  assert.deepEqual(move[0].changes.controls,[{wire:'c',value:1}]);
  await editor.edit(move);

  await control.click({button:'right'});
  await expect(page.getByRole('menu',{name:'Gate actions'})).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Delete');
  const remove = (await editor.take('apply')).operations;
  assert.equal(remove[0].op,'deleteCircuitGate');
  await editor.edit(remove);
  await expect(circuit).toBeVisible();
  await expect(control).toHaveCount(0);
  const available = circuit.locator('[data-circuit-column="1"][data-circuit-row="c"] > .circuit-hit');
  await available.click();
  await page.getByRole('menuitem',{name:'Hadamard',exact:true}).click();
  const place = (await editor.take('apply')).operations;
  assert.equal(place[0].op,'placeCircuitGate');
  assert.deepEqual(place[0].gate.targets,['c']);
  await editor.edit(place);

  await circuit.locator('[data-circuit-part="add-column"] > rect').click();
  const add = (await editor.take('apply')).operations;
  assert.deepEqual(add,[{op:'insertCircuitColumn',id:'circuit',col:5}]);
  await editor.edit(add);
  const last = circuit.locator('[data-circuit-stage="5"] > rect');
  await last.click();
  await page.keyboard.press('Delete');
  const removeColumn = (await editor.take('apply')).operations;
  assert.equal(removeColumn[0].op,'deleteCircuitColumn');
  await editor.edit(removeColumn);
  await expect(last).toHaveCount(0);
});

test('a new parallel bond keeps the original bond and its Auto angles in place', async t => {
  const first = {op:'connectEdges',from:{node:'A',side:'bottom'},to:{node:'B',side:'top'},attachment:'center'};
  const board = apply(createBoard(),[
    {op:'add',id:'A',x:0,y:0},{op:'add',id:'B',x:3,y:7},first
  ]);
  const editor = await openEditor(t,board);
  const bond = editor.page.locator('[data-wire]').first().locator('.bond');
  const initial = await bond.getAttribute('d');
  await editor.edit([{...first,from:{node:'A',side:'right'},to:{node:'B',side:'right'}}]);
  await expect(editor.page.locator('[data-wire]')).toHaveCount(2);
  await expect(bond).toHaveAttribute('d',initial);
  await editor.edit([{op:'move',id:'B',x:5,y:7}]);
  await expect(bond).not.toHaveAttribute('d',initial);
});

test('The header shows the board name between the logo and Insert and moves history at 660 px', async t => {
  const board = createBoard();
  const editor = await openEditor(t,board);
  const {page} = editor;
  const header = page.locator('header');
  const trigger = header.locator('#boardCommands');
  const panel = page.getByRole('dialog',{name:'Board commands'});
  const logo = header.getByRole('img',{name:'TenSlate',exact:true});
  const title = header.locator('#boardTitle');
  const insert = header.getByRole('button',{name:'Insert',exact:true});
  const name = 'Experiment 2.board.json with a long descriptive name';
  await expect(title).toHaveText('Test board');
  await editor.send({type:'state',board,revision:2,filename:name + '.board.json'});
  await expect(title).toHaveText(name);
  await expect(trigger).toHaveAccessibleName(name);

  for (const width of [320,661,660,1120]) {
    const compact = width <= 660;
    await page.setViewportSize({width,height:560});
    const [brandBox,titleBox,insertBox,commandsBox] = await Promise.all(
      [logo,title,insert,trigger].map(control => control.boundingBox()));
    assert.ok(titleBox.width > 0 && brandBox.x + brandBox.width <= titleBox.x);
    assert.ok(titleBox.x + titleBox.width <= insertBox.x);
    assert.ok(commandsBox.x + commandsBox.width <= width);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth),width);
    const toolbar = header.getByRole('group',{name:'History',exact:true});
    if (!compact) {
      for (const name of ['Undo','Redo']) {
        const button = toolbar.getByRole('button',{name,exact:true});
        await expect(button).toHaveText('');
        await expect(button.locator('svg')).toBeVisible();
        await button.press('Enter');
        await editor.take(name.toLowerCase());
      }
    } else {
      await expect(toolbar).toBeHidden();
    }
    await trigger.press('Enter');
    const first = panel.getByRole('button',{name:compact ? 'Undo' : 'Export SVG',exact:true});
    await expect(first).toBeFocused();
    const order = await panel.locator('button:visible, hr:visible').evaluateAll(items =>
      items.map(el => el.tagName === 'HR' ? 'separator' : el.getAttribute('aria-label')));
    assert.deepEqual(order,[
      ...(compact ? ['Undo','Redo','separator'] : []),
      'Export SVG','Open board JSON','separator','Keyboard shortcuts',
    ]);
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
  }
});

test('Board commands work from the keyboard and invalid JSON can be repaired', async t => {
  const editor = await openEditor(t,createBoard());
  const {page} = editor;
  const trigger = page.locator('#boardCommands');
  await page.setViewportSize({width:660,height:560});
  await trigger.press('Enter');
  await expect(page.locator('#undo')).toBeFocused();
  for (const id of ['redo','export','source','help']) {
    await page.keyboard.press('Tab');
    await expect(page.locator('#' + id)).toBeFocused();
  }
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  for (const [id,message] of [['undo','undo'],['redo','redo'],['export','exportSvg'],['source','editJson']]) {
    await trigger.press('Enter');
    await page.locator('#' + id).press('Enter');
    await editor.take(message);
    await expect(trigger).toBeFocused();
  }
  await trigger.press('Enter');
  await page.locator('#help').press('Enter');
  await expect(page.getByRole('dialog',{name:'Canvas controls'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await editor.send({type:'error',invalid:true,message:'Source references an unknown tensor.'});
  await expect(page.locator('#insert')).toBeDisabled();
  await page.locator('#repair').press('Enter');
  await editor.take('editJson');
  await editor.edit([{op:'add',id:'repaired',kind:'tensor'}]);
  await expect(page.locator('#invalid')).toBeHidden();
  await page.locator('[data-node="repaired"]').press('Enter');
  await expect(page.locator('#sidebar')).toBeHidden();
  await trigger.focus();
  await editor.edit([{op:'update',id:'repaired',changes:{label:'Reviewed'}}]);
  await expect(page.locator('[data-node="repaired"] .node-label')).toHaveText('Reviewed');
  await expect(trigger).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#undo')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await page.getByRole('button',{name:'Edit properties'}).press('Enter');
  await expect(page.getByRole('textbox',{name:'Label',exact:true})).toBeFocused();
});

test('Tensor selection preserves the whole contraction study and editing keeps its chart exposed', async t => {
  const editor = await openEditor(t,require('../../examples/contraction.board.json'));
  const {page} = editor;
  for (const width of [1280,360,320]) {
    await page.setViewportSize({width,height:width > 500 ? 760 : 640});
    await editor.reload();
    const original = await page.locator('#world').getAttribute('transform');
    const chart = page.locator('[data-node="metrics"]');
    const chartBounds = await chart.boundingBox();
    await page.locator('[data-node="basis"]').click();
    await expect(page.locator('#sidebar')).toBeHidden();
    assert.deepEqual(await chart.boundingBox(),chartBounds);
    await expect(page.locator('#world')).toHaveAttribute('transform',original);
    const header = page.locator('header');
    const selection = header.locator('#selectionTools');
    await expect(selection.getByRole('button',{name:'More selection actions'})).toBeVisible();
    const insert = await header.locator('#insert').boundingBox();
    const tools = await selection.boundingBox();
    assert.ok(tools.x >= insert.x + insert.width && tools.x + tools.width <= width);
    await page.getByRole('button',{name:'Edit properties'}).press('Enter');
    await expect(page.getByRole('textbox',{name:'Label',exact:true})).toBeFocused();
    await expect(page.locator('.index-fields')).toHaveJSProperty('open',true);
    await expect(page.locator('.geometry-fields:not(.index-fields)')).toHaveJSProperty('open',true);
    const drawer = await page.locator('#sidebar').boundingBox();
    if (width <= 500) {
      const canvas = await page.locator('#canvas').boundingBox();
      assert.equal(drawer.x,canvas.x);
      assert.equal(drawer.width,canvas.width);
      assert.ok(drawer.y > canvas.y && drawer.y < canvas.y + canvas.height);
      for (const id of ['#selectionTools','#zoomtools']) {
        const bounds = await page.locator(id).boundingBox();
        assert.ok(bounds.y + bounds.height <= drawer.y, id + ' overlaps the inspector');
      }
    }
    const editedChart = await chart.boundingBox();
    assert.ok(width > 500 ? editedChart.x + editedChart.width <= drawer.x : editedChart.y + editedChart.height <= drawer.y);
    await page.locator('#closeSidebar').press('Enter');
    await expect(page.locator('#world')).toHaveAttribute('transform',original);
  }
});

test('Narrowing the header moves tensor actions into More without duplicating them', async t => {
  const {page} = await openEditor(t,require('../../examples/contraction.board.json'));
  await page.setViewportSize({width:1280,height:640});
  await page.locator('[data-node="basis"]').click();
  const tools = page.locator('header #selectionTools');
  const more = tools.getByRole('button',{name:'More selection actions'});
  const labels = () => tools.locator('[data-selection-action]:visible').evaluateAll(buttons =>
    buttons.map(button => button.getAttribute('aria-label')));
  const wide = await labels();
  assert.ok(wide.includes('Add index') && wide.includes('Split'));
  await page.setViewportSize({width:320,height:640});
  await expect.poll(labels).not.toEqual(wide);
  const narrow = await labels();
  assert.ok(narrow.includes('Edit properties'));
  await more.press('Enter');
  const menu = page.getByRole('menu');
  for (const name of wide) {
    await expect(menu.getByRole('menuitem',{name,exact:true})).toHaveCount(narrow.includes(name) ? 0 : 1);
  }
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  await page.setViewportSize({width:1280,height:640});
  await expect.poll(labels).toEqual(wide);
});

test('closing properties keeps a manual pan and opening properties preserves a clipped board', async t => {
  const editor = await openEditor(t,require('../../examples/contraction.board.json'));
  const {page} = editor;
  await page.setViewportSize({width:1000,height:700});
  const original = {x:145,y:50,z:1};
  await editor.reload({camera:original});
  const basis = page.locator('[data-node="basis"]');
  const camera = async () => (await editor.view()).camera;
  const close = page.getByRole('button',{name:'Collapse sidebar'});
  await basis.click();
  assert.deepEqual(await camera(),original);
  await basis.press('F2');
  await expect(close).toBeVisible();
  const fitted = await camera();
  assert.notDeepEqual(fitted,original,'the inspector covers part of the initially visible chart');
  await page.getByRole('button',{name:'Pan tool'}).click();
  const canvas = await page.locator('#canvas').boundingBox();
  const x = canvas.x + 100, y = canvas.y + 60;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x + 75,y + 24,{steps:4});
  await page.mouse.up();
  const panned = await camera();
  assert.deepEqual(panned,{x:fitted.x + 75,y:fitted.y + 24,z:fitted.z});
  await close.click();
  assert.deepEqual(await camera(),panned);

  const cropped = {x:0,y:0,z:2};
  await editor.reload({camera:cropped});
  const chart = await page.locator('[data-node="metrics"]').boundingBox();
  assert.ok(chart.x + chart.width > canvas.x + canvas.width);
  await basis.click();
  await basis.press('F2');
  await expect(close).toBeVisible();
  assert.deepEqual(await camera(),cropped);
  await close.click();
  assert.deepEqual(await camera(),cropped);
  assert.deepEqual(editor.operations(),[]);
});

test('a board with saved steps reopens with the user’s inspector preferences', async t => {
  const board = apply(createBoard(),[
    {op:'add',id:'tensor',label:'A'},
    {op:'createSequence',id:'walk',label:'Walkthrough'}
  ]);
  const editor = await openEditor(t,board);
  const {page} = editor;
  const drawer = page.locator('#sidebar');
  const inspect = page.getByRole('button',{name:'Inspect board'});
  const sequences = page.getByRole('button',{name:'Sequences',exact:true});
  await expect(drawer).toBeHidden();
  await inspect.press('Enter');
  await expect(sequences).toBeFocused();
  await expect(page.getByRole('combobox',{name:'Sequence',exact:true})).toHaveValue('walk');
  await editor.reload(await editor.view());
  await expect(sequences).toHaveAttribute('aria-pressed','true');
  await page.getByRole('button',{name:'Properties',exact:true}).press('Enter');
  await editor.reload(await editor.view());
  await expect(page.getByRole('complementary',{name:'Selection properties'})).toBeVisible();
  await page.getByRole('button',{name:'Collapse sidebar'}).press('Enter');
  await expect(inspect).toBeFocused();
  await editor.reload(await editor.view());
  await expect(drawer).toBeHidden();
  await inspect.press('Enter');
  await expect(page.getByRole('button',{name:'Properties',exact:true})).toBeFocused();
  assert.deepEqual(editor.operations(),[]);
});

test('inspector disclosures remember independent choices across selection and view reload', async t => {
  const editor = await openEditor(t,require('../../examples/contraction.board.json'));
  const {page} = editor;
  const geometry = page.locator('details.geometry-fields:not(.index-fields)');
  const indices = page.locator('details.index-fields');
  async function openTensor(id) {
    const node = page.locator('[data-node="' + id + '"]');
    await node.click();
    await node.press('F2');
  }
  await openTensor('basis');
  await expect(geometry).toHaveJSProperty('open',true);
  await expect(indices).toHaveJSProperty('open',true);
  await geometry.locator('summary').click();
  await expect.poll(async () => (await editor.view()).sectionOpen.geometry).toBe(false);
  await openTensor('amplitude');
  await expect(geometry).toHaveJSProperty('open',false);
  await expect(indices).toHaveJSProperty('open',true);
  await indices.locator('summary').click();
  await expect.poll(async () => (await editor.view()).sectionOpen.indices).toBe(false);
  await editor.reload(await editor.view());
  await openTensor('basis');
  await expect(geometry).toHaveJSProperty('open',false);
  await expect(indices).toHaveJSProperty('open',false);
  await indices.locator('summary').press('Enter');
  await expect(indices).toHaveJSProperty('open',true);
  await expect(geometry).toHaveJSProperty('open',false);
  assert.deepEqual(editor.operations(),[]);
});

test('Fit frames the same pair through a selected bond or a multi-selection', async t => {
  const board = apply(createBoard(), [
    {op:'add',id:'a',x:0,y:0}, {op:'add',id:'b',x:5,y:0},
    {op:'connectEdges',from:{node:'a',side:'right'},to:{node:'b',side:'left'}},
    {op:'add',id:'far',x:45,y:0},
  ]);
  const editor = await openEditor(t,board);
  const {page} = editor;
  const fit = page.locator('#fit');
  const canvas = page.locator('#canvas');
  await fit.click();
  const whole = (await editor.view()).camera;
  await page.locator('[data-wire]').first().press('Enter');
  await expect(fit).toHaveAccessibleName('Fit selection');
  await fit.click();
  const linked = (await editor.view()).camera;
  assert.ok(linked.z > whole.z);
  await page.locator('[data-node="a"]').click();
  await page.locator('[data-node="b"]').click({modifiers:['Shift']});
  await expect(page.locator('.object.selected')).toHaveCount(2);
  await canvas.press('f');
  assert.deepEqual((await editor.view()).camera,linked);
  await canvas.press('Escape');
  await fit.click();
  assert.deepEqual((await editor.view()).camera,whole);
  assert.deepEqual(editor.operations(),[]);
});
