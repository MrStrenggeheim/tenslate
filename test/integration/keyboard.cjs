'use strict';
const { expect } = require('@playwright/test');
const fs = require('node:fs/promises');

async function checkKeyboard(page, frame, boardPath) {
  const original = JSON.parse(await fs.readFile(boardPath, 'utf8'));
  const initialLabel = original.nodes.find((n) => n.id === 'basis').label;
  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
  const basis = frame.locator('[data-node="basis"]');
  const canvas = frame.locator('#canvas');
  const input = frame.getByRole('textbox', {name:'Label', exact:true});
  const valueOnDisk = async () => JSON.parse(await fs.readFile(boardPath, 'utf8')).nodes.find((n) => n.id === 'basis').label;
  const display = basis.locator('.node-label');
  await basis.click();
  await input.fill('First edit');
  await expect(display).toHaveText('First edit');
  await page.keyboard.press(modifier + '+s');
  await expect.poll(valueOnDisk).toBe('First edit');
  await input.fill('Second edit');
  await page.keyboard.press(modifier + '+s');
  await expect.poll(valueOnDisk).toBe('Second edit');
  await expect(input).toBeFocused();
  await page.keyboard.press(modifier + '+a');
  await expect.poll(() => input.evaluate(el => el.value.slice(el.selectionStart,el.selectionEnd))).toBe('Second edit');
  await expect(frame.locator('[aria-pressed="true"][data-node]')).toHaveCount(1);
  await page.keyboard.press(modifier + '+z');
  await expect(display).toHaveText('First edit');
  await frame.locator('#redo').click();
  await expect(display).toHaveText('Second edit');
  await frame.locator('#undo').click();
  await expect(display).toHaveText('First edit');
  await canvas.focus();
  await page.keyboard.press(modifier + '+Shift+z');
  await expect(display).toHaveText('Second edit');
  await page.keyboard.press(modifier + '+z');
  await expect(display).toHaveText('First edit');
  await page.keyboard.press(modifier + '+z');
  await expect(display).toHaveText(initialLabel);
  await page.keyboard.press(modifier + '+s');
  await expect.poll(valueOnDisk).toBe(initialLabel);
  await canvas.focus();
  await page.keyboard.press(modifier + '+a');
  await expect(frame.locator('[aria-pressed="true"][data-node]')).toHaveCount(original.nodes.length);
  await expect.poll(() => canvas.evaluate(() => String(window.getSelection()))).toBe('');
  await canvas.press('Escape');
  await expect(frame.locator('[aria-pressed="true"][data-node]')).toHaveCount(0);
}

module.exports = {checkKeyboard};
