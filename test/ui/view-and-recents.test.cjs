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
    await expect(page.locator('#grid')).toBeEnabled();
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
  const trigger = page.getByRole('button', {name:'Canvas settings'});
  const canvas = page.locator('#canvas');
  const panel = page.getByRole('dialog', {name:'Canvas settings'});
  const grid = panel.getByRole('spinbutton', {name:'Cell size (pixels)'});
  const shape = panel.getByRole('combobox', {name:'Ordinary tensor shape'});
  const dimensions = panel.getByRole('checkbox', {name:'Show index dimensions'});

  for (const width of [320, 680, 1120]) {
    await page.setViewportSize({width,height:560});
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await expect(grid).toBeFocused();
    const anchor = await trigger.boundingBox();
    const box = await panel.boundingBox();
    assert.ok(box.y >= anchor.y + anchor.height && box.x >= 0 && box.x + box.width <= width);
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
  await page.locator('#filename').click();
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
  await shape.selectOption('round');
  await dimensions.check();
  await expect(canvas).not.toHaveClass(/hide-dimensions/);
  await expect(panel).toBeVisible();
  assert.deepEqual(editor.operations(), []);
  await editor.edit(gridEdit.operations);
  const shapeEdit = await editor.take('apply');
  assert.equal(shapeEdit.revision, gridEdit.revision + 1);
  assert.deepEqual(shapeEdit.operations, [{op:'tensorShape',shape:'round'}]);
  await editor.edit(shapeEdit.operations);
  await expect(page.locator('#gridValue')).toHaveText('48 px');
  await expect(page.locator('[data-node="a"] ellipse.body')).toBeVisible();
  await expect(shape).toHaveValue('round');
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
  await expect(page.locator('#gridValue')).toHaveText('56 px');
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
  const fitSelection = panel.getByRole('button', {name:'Fit selection'});
  const boardFit = (await editor.view()).camera.z;

  for (const width of [320, 680, 1120]) {
    await page.setViewportSize({width,height:560});
    await trigger.focus();
    await page.keyboard.press('Space');
    await expect(percent).toBeFocused();
    const anchor = await page.locator('#zoomtools').boundingBox();
    const box = await panel.boundingBox();
    assert.ok(box.y + box.height <= anchor.y && box.x >= 0 && box.x + box.width <= width);
    assert.ok(Math.abs(box.x - anchor.x) <= 1 && Math.abs(box.width - anchor.width) <= 1);
    await expect(fitSelection).toBeDisabled();
    await page.keyboard.press('Tab');
    await expect(panel.getByRole('button', {name:'Fit board'})).toBeFocused();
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
  await trigger.click();
  await panel.getByRole('button', {name:'Fit board'}).click();
  assert.equal((await editor.view()).camera.z, boardFit);
  await page.locator('[data-node="a"]').click();
  await trigger.click();
  await fitSelection.click();
  assert.ok((await editor.view()).camera.z > boardFit);
  await expect(page.locator('[data-node="a"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(trigger).toBeFocused();
  await trigger.click();
  await fitSelection.focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', {name:'Zoom in'})).toBeFocused();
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
  const toggle = page.getByRole('button', {name:'Toggle sidebar'});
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
    await expect(drawer).toBeVisible();
    await expect(node).toHaveAttribute('aria-pressed', 'true');
    assert.deepEqual(await view(), initialView);

    const drawerBounds = await drawer.boundingBox();
    const stage = initialView.canvas;
    assert.ok(drawerBounds.x >= stage.x && drawerBounds.y >= stage.y);
    assert.equal(drawerBounds.x + drawerBounds.width, stage.right);
    assert.equal(drawerBounds.y + drawerBounds.height, stage.bottom);
    await expect(properties).toHaveAttribute('aria-pressed', 'true');
    await canvas.press('Escape');
    await expect(drawer).toBeHidden();
    assert.deepEqual(await view(), initialView);

    await node.press('Enter');
    await expect(drawer).toBeVisible();
    assert.deepEqual(await view(), initialView);
    await collapse.press('Enter');
    await expect(toggle).toBeFocused();
    await expect(drawer).toBeHidden();
    assert.deepEqual(await view(), initialView);
    await toggle.press('Enter');
    await expect(properties).toBeFocused();
    assert.deepEqual(await view(), initialView);

    await page.locator('#zoom').click();
    await page.locator('#fitSelection').click();
    const fitted = await node.locator('.body').boundingBox();
    assert.ok(width <= 500 ? fitted.y + fitted.height < drawerBounds.y : fitted.x + fitted.width < drawerBounds.x);
    assert.notEqual((await view()).transform, initialView.transform);
    const fittedView = await view();
    await page.getByRole('button', {name:'Zoom out', exact:true}).click();
    assert.notEqual((await view()).transform, fittedView.transform);
    await canvas.press('f');
    assert.deepEqual(await view(), fittedView);
    assert.deepEqual(editor.operations(), []);
  }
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
  await insert.getByRole('button', {name:'Quantum teleportation example',exact:true}).click();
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
  await expect(page.locator('#gridValue')).toHaveText('24 px');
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
