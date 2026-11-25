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
  const pushState = () => page.evaluate((state) => window.postMessage(state, '*'),
    { type: 'state', board, revision, filename: 'contraction.board.json' });
  await page.exposeFunction('sendToHost', async (message) => {
    if (message.type === 'apply') {
      assert.equal(message.revision, revision);
      board = apply(board, message.operations);
      revision++;
      await pushState();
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

  await page.locator('#out').click();
  await page.locator('#canvas').hover();
  await page.mouse.wheel(-24, 48);
  await dragArea([1, 3.5], [9.25, 5]);
  await expect(basis).toHaveAttribute('aria-pressed','true');
  await expect(amplitude).toHaveAttribute('aria-pressed','true');
  await dragArea([13, 8.25], [11.5, 8.75], true);
  await expect(eq).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.object.selected')).toHaveCount(3);
  await page.locator('#canvas').click({position:{x:6,y:8}});
  await expect(page.locator('.object.selected')).toHaveCount(0);
  assert.equal(await page.locator('#canvas').evaluate((el) => getComputedStyle(el).outlineStyle), 'none');
  await basis.click();
  const label = page.getByRole('textbox', {name:'Label',exact:true});
  const width = page.getByRole('spinbutton', {name:'Width (cells)'});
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

  await basis.click({ button: 'right' });
  await expect(action('Edit properties')).toBeFocused();
  await expect(action('Add index')).toBeVisible();
  await expect(action('Split')).toBeVisible();
  await page.keyboard.press('End');
  await expect(action('Delete')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(action('Edit properties')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(basis).toBeFocused();

  await amplitude.click({ modifiers: ['Shift'] });
  assert.equal(await amplitude.evaluate((n) => getComputedStyle(n).outlineStyle), 'none');
  assert.equal(await basis.locator('.outline').evaluate((n) => getComputedStyle(n).stroke),
    await amplitude.locator('.outline').evaluate((n) => getComputedStyle(n).stroke));
  await basis.click({ button: 'right' });
  await expect(menu).toHaveAccessibleName('2 selected objects');
  await expect(action('Contract')).toBeVisible();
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

  const midpoint = await page.locator('[data-index="bond"] .bond-hit').evaluate((path) => {
    const p = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM());
    return {x:p.x,y:p.y};
  });
  await page.mouse.click(midpoint.x, midpoint.y, { button: 'right' });
  await action('Disconnect bond').click();
  await expect.poll(() => board.output.length).toBe(4);
  await basis.click({ button: 'right' });
  revision++;
  await pushState();
  await expect(menu).toHaveCount(0);
  await page.locator('#canvas').click({ button: 'right', position: { x: 12, y: 12 } });
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');

  for (const width of [680, 320]) {
    await page.setViewportSize({ width, height: 520 });
    await page.locator('#fit').click();
    await basis.click({ button: 'right' });
    const bounds = await menu.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width);
    assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 520);
    await page.keyboard.press('Escape');
  }
  assert.deepEqual(errors, []);
});
