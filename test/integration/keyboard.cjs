'use strict';
const { expect } = require('@playwright/test');
const fs = require('node:fs/promises');

async function activateHistory(frame, name) {
  const action = frame.getByRole('button',{name,exact:true});
  if (!await action.isVisible()) await frame.locator('#boardCommands').press('Enter');
  await action.press('Enter');
}

async function checkKeyboard(page, frame, boardPath) {
  const original = JSON.parse(await fs.readFile(boardPath, 'utf8'));
  const initialLabel = original.nodes.find((n) => n.id === 'basis').label;
  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
  const basis = frame.locator('[data-node="basis"]');
  const canvas = frame.locator('#canvas');
  const input = frame.getByRole('textbox', {name:'Label', exact:true});
  const valueOnDisk = async () => {
    const text = await fs.readFile(boardPath, 'utf8');
    try {
      return JSON.parse(text).nodes.find(n => n.id === 'basis').label;
    } catch (error) {
      // VS Code can truncate and rewrite the file while autosave is in progress.
      if (!(error instanceof SyntaxError)) throw error;
      return undefined;
    }
  };
  const display = basis.locator('.node-label');
  await basis.click();
  await basis.press('F2');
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
  await expect.poll(valueOnDisk).toBe('First edit');
  await activateHistory(frame,'Redo');
  await expect(display).toHaveText('Second edit');
  await expect.poll(valueOnDisk).toBe('Second edit');
  await activateHistory(frame,'Undo');
  await expect(display).toHaveText('First edit');
  await expect.poll(valueOnDisk).toBe('First edit');
  await canvas.focus();
  await page.keyboard.press(modifier + '+Shift+z');
  await expect(display).toHaveText('Second edit');
  await expect.poll(valueOnDisk).toBe('Second edit');
  await page.keyboard.press(modifier + '+z');
  await expect(display).toHaveText('First edit');
  await page.keyboard.press(modifier + '+z');
  await expect(display).toHaveText(initialLabel);
  await expect.poll(valueOnDisk).toBe(initialLabel);
  await canvas.focus();
  await page.keyboard.press(modifier + '+a');
  await expect(frame.locator('[aria-pressed="true"][data-node]')).toHaveCount(original.nodes.length);
  await expect.poll(() => canvas.evaluate(() => String(window.getSelection()))).toBe('');
  await canvas.press('Escape');
  await expect(frame.locator('[aria-pressed="true"][data-node]')).toHaveCount(0);
  await expect(frame.locator('#sidebar')).toBeVisible();
  await frame.locator('#closeSidebar').press('Enter');
  await expect(frame.locator('#sidebar')).toBeHidden();
}

module.exports = {activateHistory, checkKeyboard};
