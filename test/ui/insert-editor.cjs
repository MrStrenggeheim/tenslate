'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium, expect} = require('@playwright/test');

async function openEditor(t, initialBoard, viewport) {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport});
  page.setDefaultTimeout(7000);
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
  for (const name of ['vendor/notes.js', 'vendor/icons.js', 'notation.js', 'geometry.js', 'circuit.js', 'circuit-editor.js', 'editor.js'])
    await page.addScriptTag({path:path.join(media, name)});
  const send = (message) => page.evaluate(data => window.postMessage(data, '*'), message);
  const state = (board, revision, filename = 'Test board') => send({type:'state', board, revision, filename});
  await state(initialBoard, 1);
  return {page, operations, state, send};
}

module.exports = {openEditor};
