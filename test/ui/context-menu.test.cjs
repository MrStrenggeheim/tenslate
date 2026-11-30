'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium, expect } = require('@playwright/test');
const example = require('../../examples/contraction.board.json');
const { apply } = require('../../model');

test('object and bond menus respect selection, keyboard focus, revision and viewport', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1120, height: 720 } });
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on('pageerror', (error) => { errors.push(error.message); t.diagnostic(error.stack); });
  const media = path.join(__dirname, '../../media');
  let board = example, revision = 1;
  let labelWhenJsonOpened;
  const sourceActions = [];
  const pushState = () => page.evaluate((state) => window.postMessage(state, '*'),
    { type: 'state', board, revision, filename: 'contraction.board.json' });
  await page.exposeFunction('sendToHost', async (message) => {
    if (message.type === 'apply') {
      assert.equal(message.revision, revision);
      board = apply(board, message.operations);
      revision++;
      await pushState();
    }
    if (message.type === 'editJson') labelWhenJsonOpened = board.nodes.find(node => node.id === 'basis').label;
    if (message.type === 'openCode' || message.type === 'refreshPlot') {
      sourceActions.push(message);
      if (message.type === 'refreshPlot') await pushState();
    }
  });
  await page.setContent(await fs.readFile(path.join(media, 'editor.html'), 'utf8'));
  await page.evaluate(() => {
    window.acquireVsCodeApi = () => ({getState: () => ({}), setState() {}, postMessage: window.sendToHost});
  });
  await page.addStyleTag({ path: path.join(media, 'editor.css') });
  await page.addScriptTag({ path: path.join(media, 'vendor/notes.js') });
  await page.addScriptTag({ path: path.join(media, 'vendor/icons.js') });
  await page.addScriptTag({ path: path.join(media, 'notation.js') });
  await page.addScriptTag({ path: path.join(media, 'geometry.js') });
  await page.addScriptTag({ path: path.join(media, 'editor.js') });
  await pushState();

  const menu = page.getByRole('menu');
  const basis = page.locator('[data-node="basis"]');
  const amplitude = page.locator('[data-node="amplitude"]');
  const eq = page.locator('[data-node="expansion"]');
  await expect(eq.locator('strong')).toHaveText('shared bond');
  await expect(eq.locator('.katex')).toHaveCount(2);
  const action = (name) => menu.getByRole('menuitem', { name, exact: true });
  const toolbar = page.locator('header #selectionTools');
  const more = toolbar.getByRole('button', {name:'More selection actions'});
  const menuOrder = () => menu.getByRole('menuitem').allTextContents();
  const cellPoint = ([x,y]) => page.locator('#world').evaluate((world, [x,y]) => {
    const p = new DOMPoint(x, y).matrixTransform(world.getScreenCTM());
    return {x:p.x, y:p.y};
  }, [x * board.grid, y * board.grid]);
  const dragArea = async (from, to, add = false) => {
    const a = await cellPoint(from), b = await cellPoint(to);
    if (add) await page.keyboard.down('Shift');
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, {steps:5});
    await expect(page.locator('#marquee')).toBeVisible();
    await page.mouse.up();
    if (add) await page.keyboard.up('Shift');
    await expect(page.locator('#marquee')).toBeHidden();
  };

  await page.locator('#zoom').click();
  await page.locator('#out').click();
  await page.keyboard.press('Escape');
  await page.locator('#canvas').hover();
  await page.mouse.wheel(-24, 48);
  const fixedControls = page.locator('#select, #hand, #zoom, #fit');
  const locations = () => fixedControls.evaluateAll(elements => elements.map(el => [el.offsetLeft, el.offsetTop]));
  const fixedLocations = await locations();
  await expect(toolbar).toBeHidden();
  await dragArea([1, 3.5], [9.25, 5]);
  await expect(basis).toHaveAttribute('aria-pressed','true');
  await expect(amplitude).toHaveAttribute('aria-pressed','true');
  const contract = toolbar.getByRole('button', {name:'Contract',exact:true});
  await expect(contract).toBeVisible();
  await expect(contract).toHaveText('');
  await expect(contract.locator('svg')).toHaveCount(1);
  assert.deepEqual(await locations(), fixedLocations);
  await more.press('ArrowDown');
  await expect(action('Contract')).toHaveCount(0);
  const multiOrder = await menuOrder();
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  await dragArea([13, 8.25], [11.5, 8.75], true);
  await expect(eq).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.object.selected')).toHaveCount(3);
  await expect(contract).toHaveCount(0);
  await page.locator('#canvas').click({position:{x:6,y:8}});
  await expect(page.locator('.object.selected')).toHaveCount(0);
  assert.equal(await page.locator('#canvas').evaluate((el) => getComputedStyle(el).outlineStyle), 'none');
  await basis.click();
  const label = page.getByRole('textbox', {name:'Label',exact:true});
  await page.keyboard.press('F2');
  await expect(label).toBeFocused();
  const width = page.getByRole('spinbutton', {name:'Width (cells)'});
  await expect(width).toBeHidden();
  await page.getByText('Geometry',{exact:true}).press('Space');
  await expect(width).toBeVisible();
  const basisData = () => board.nodes.find((n) => n.id === 'basis');
  await label.fill('A private draft');
  await expect(basis.locator('.node-label')).toHaveText('A private draft');
  board = apply(board, [{op:'update',id:'basis',changes:{label:'External label'}}]);
  revision++;
  await pushState();
  await expect(label).toHaveValue('A private draft');
  await expect(page.getByRole('status')).toContainText('changed on the board');
  await label.press('Escape');
  await expect(label).toHaveValue('External label');
  await width.fill('');
  await expect(width).toHaveAttribute('aria-invalid','true');
  assert.equal(basisData().w,3);
  await width.fill('5');
  await width.press('Enter');
  await expect.poll(() => basisData().w).toBe(5);
  await page.getByRole('combobox', {name:'Notation'}).selectOption('operator');
  await expect.poll(() => basisData().notation).toBe('operator');
  await label.fill('W');
  await amplitude.click();
  await expect.poll(() => basisData().label).toBe('W');
  await expect(label).toHaveValue(board.nodes.find(n => n.id === 'amplitude').label);
  await page.locator('#closeSidebar').click();

  await basis.click({ button: 'right' });
  await expect(action('Edit properties')).toBeFocused();
  await expect(action('Add index')).toBeVisible();
  await expect(action('Split')).toBeVisible();
  const singleOrder = await menuOrder();
  await page.keyboard.press('End');
  await expect(action('Delete')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(action('Edit properties')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(basis).toBeFocused();
  await more.click();
  const directNames = await toolbar.locator('[data-selection-action]:visible').evaluateAll(
    buttons => buttons.map(button => button.getAttribute('aria-label')));
  assert.ok(directNames.includes('Edit properties') && directNames.includes('Add index'));
  assert.deepEqual(await menuOrder(), singleOrder.filter(name => !directNames.includes(name)));
  await page.keyboard.press('Escape');

  await amplitude.click({ modifiers: ['Shift'] });
  assert.equal(await amplitude.evaluate((n) => getComputedStyle(n).outlineStyle), 'none');
  assert.equal(await basis.locator('.outline').evaluate((n) => getComputedStyle(n).stroke),
    await amplitude.locator('.outline').evaluate((n) => getComputedStyle(n).stroke));
  await basis.click({ button: 'right' });
  await expect(menu).toHaveAccessibleName('2 selected objects');
  await expect(action('Contract')).toBeVisible();
  assert.deepEqual((await menuOrder()).filter(name => !['Contract','Align & Distribute'].includes(name)), multiOrder);
  await page.keyboard.press('Escape');
  await eq.click({ button: 'right' });
  await expect(action('Contract')).toHaveCount(0);
  await action('Edit note').click();
  await expect(page.getByRole('textbox', { name: 'Markdown and LaTeX' })).toBeFocused();
  await eq.focus();
  await page.keyboard.press('Shift+F10');
  await expect(action('Edit note')).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowUp');
  await expect(action('Duplicate')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-node]')).toHaveCount(5);
  await page.locator('#closeSidebar').click();

  const midpoint = await page.locator('[data-index="bond"] .bond-hit').evaluate((path) => {
    const p = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM());
    return {x:p.x,y:p.y};
  });
  await page.mouse.click(midpoint.x, midpoint.y);
  const wire = page.locator('[data-wire="bond"]');
  await expect(wire).toHaveAttribute('aria-pressed','true');
  await page.getByRole('button',{name:'Edit index',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Bond',exact:true})).toBeVisible();
  await expect(page.locator('.index-row[data-index="bond"][aria-current="true"]')).toBeFocused();
  await wire.focus();
  await page.keyboard.press('Shift+F10');
  await expect(action('Cut bond')).toBeVisible();
  const bondOrder = await menuOrder();
  await page.keyboard.press('Escape');
  await more.click();
  assert.deepEqual(await menuOrder(), bondOrder.filter(name => name !== 'Edit index'));
  await page.keyboard.press('Escape');
  const cut = page.getByRole('button', {name:'Cut bond',exact:true});
  const cutBounds = await cut.boundingBox();
  const dimensionBounds = await page.locator('[data-dimension="bond"]').boundingBox();
  assert.ok(cutBounds.width >= 24 && cutBounds.height >= 24);
  assert.ok(Math.abs(cutBounds.x - (dimensionBounds.x + dimensionBounds.width)) <= 8);
  await cut.press('Enter');
  await expect.poll(() => board.output.length).toBe(4);
  await expect(cut).toBeHidden();
  await expect(wire).toHaveAttribute('aria-pressed','true');
  await expect(wire).toBeFocused();
  await wire.focus();
  await page.keyboard.press('Delete');
  await expect(wire).toHaveCount(0);
  assert.ok(board.nodes.every(node => !node.axes?.some(axis => axis.index === 'bond')));
  await basis.click({ button: 'right' });
  revision++;
  await pushState();
  await expect(menu).toHaveCount(0);
  await page.locator('#canvas').click({ button: 'right', position: { x: 12, y: 12 } });
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');

  await basis.click();
  await basis.press('F2');
  await expect(page.locator('.index-fields')).toHaveJSProperty('open',false);
  const finalLabel = page.getByRole('textbox', {name:'Label',exact:true});
  await finalLabel.fill('Saved before opening JSON');
  await page.locator('#boardCommands').click();
  await page.locator('#source').click();
  await expect.poll(() => labelWhenJsonOpened).toBe('Saved before opening JSON');

  for (const width of [680, 320]) {
    await page.setViewportSize({ width, height: 520 });
    await page.locator('#fit').click();
    await basis.click({ button: 'right' });
    const bounds = await menu.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width);
    assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 520);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, await page.evaluate(() =>
      [...document.querySelectorAll('*')].filter(el => el.getBoundingClientRect().right > innerWidth)
        .map(el => el.id || el.tagName).slice(0, 12).join(', ')));
  }

  await page.setViewportSize({width:1120,height:720});
  board = apply(board, [
    {op:'update',id:'metrics',changes:{xColumn:'step',yColumn:'residual'}},
    {op:'add',id:'source-code',kind:'code',path:'src/model.js',symbol:'predict',x:15,y:12},
    {op:'add',id:'snapshot',kind:'plot',points:[[0,1]],x:2,y:14},
    {op:'add',id:'legacy-equation',kind:'equation',text:'x^2',x:2,y:20},
  ]);
  revision++;
  await pushState();
  await page.locator('#fit').click();
  const inspector = page.getByRole('complementary', {name:'Selection properties'});
  for (const [id, field] of [['basis','Label'], ['expansion','Markdown and LaTeX'],
    ['legacy-equation','LaTeX'], ['source-code','Label'], ['metrics','Label'], ['snapshot','Label']]) {
    const node = page.locator('[data-node="' + id + '"]');
    const primaryField = inspector.getByRole('textbox',{name:field,exact:true});
    await node.dblclick();
    await expect(primaryField).toBeFocused();
    await node.press('F2');
    await expect(primaryField).toBeFocused();
  }
  await expect(toolbar.getByRole('button',{name:'Refresh from file'})).toHaveCount(0);
  await page.locator('[data-node="metrics"]').dblclick();
  await expect(inspector.getByText('examples/metrics.csv')).toBeVisible();
  await expect(inspector.getByText('Columns: step → residual')).toBeVisible();
  await expect(inspector.getByRole('button',{name:'Refresh from file'})).toHaveCount(0);
  await toolbar.getByRole('button',{name:'Refresh from file'}).press('Enter');
  await expect.poll(() => sourceActions[0]).toEqual({type:'refreshPlot',id:'metrics',revision});
  await page.locator('[data-node="source-code"]').dblclick();
  await expect(inspector.getByRole('textbox',{name:'Workspace path'})).toHaveValue('src/model.js');
  await expect(inspector.getByRole('textbox',{name:'Symbol'})).toHaveValue('predict');
  await toolbar.getByRole('button',{name:'Open code'}).click();
  await expect.poll(() => sourceActions[1]).toEqual({type:'openCode',id:'source-code'});

  board = apply(board, [{op:'createSequence',id:'example-sequence',label:'Example sequence'}]);
  revision++;
  await pushState();
  await page.locator('#showSequences').click();
  const sequences = page.getByRole('complementary', {name:'Operation sequences'});
  await expect(sequences).toBeVisible();
  await basis.press('Enter');
  await amplitude.press('Shift+Enter');
  await expect(page.locator('.object.selected')).toHaveCount(2);
  await expect(sequences).toBeVisible();
  await expect(contract).toBeVisible();
  await expect(page.getByRole('button',{name:'Contract',exact:true})).toHaveCount(1);
  assert.deepEqual(errors, []);
});
