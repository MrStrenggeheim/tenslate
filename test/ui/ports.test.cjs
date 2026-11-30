'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium,expect} = require('@playwright/test');
const {createBoard,apply} = require('../../model');
const {exportSvg} = require('../../export-svg');

test('select a wire, drag a port, pin it by keyboard, and restore Auto', async t => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:1024,height:640}});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const media = path.join(__dirname,'../../media');
  let revision = 1;
  let board = apply(createBoard(),[
    {op:'add',id:'A',label:'A',x:2,y:3},
    {op:'add',id:'B',label:'B',x:9,y:3},
    {op:'connectEdges',from:{node:'A',side:'right'},to:{node:'B',side:'left'}},
  ]);
  const [axis] = board.nodes[0].axes;
  const publish = () => page.evaluate(state => window.postMessage(state,'*'),{type:'state',board,revision});
  const batches = [];
  await page.exposeFunction('send',async message => {
    if (message.type !== 'apply') return;
    assert.equal(message.revision,revision);
    board = apply(board,message.operations);
    batches.push(message.operations);
    revision++;
    await publish();
  });
  await page.setContent(await fs.readFile(path.join(media,'editor.html'),'utf8'));
  await page.evaluate(() => {
    window.acquireVsCodeApi = () => ({getState:() => ({}),setState(){},postMessage:window.send});
  });
  await page.addStyleTag({path:path.join(media,'editor.css')});
  for (const name of ['vendor/notes.js','vendor/icons.js','notation.js','geometry.js','editor.js'])
    await page.addScriptTag({path:path.join(media,name)});
  await publish();
  const wire = page.locator('[data-wire]');
  const bond = wire.locator('.bond');
  const handle = page.locator('[data-port-placement="'+axis.id+'"]');
  const original = await bond.getAttribute('d');
  await expect(handle).toHaveCount(0);
  await wire.focus();
  await page.keyboard.press('Enter');
  await expect(handle).toBeVisible();
  await expect(page.locator('#sidebar')).toBeHidden();
  await page.getByRole('button',{name:'Edit index',exact:true}).press('Enter');
  const row = page.locator('.index-row[data-axis="'+axis.id+'"]');
  const angle = row.getByRole('textbox',{name:/angle/});
  const reset = row.getByRole('button',{name:'Auto is active',exact:true});
  await expect(page.locator('.index-fields')).toHaveJSProperty('open',true);
  await expect(row).toBeFocused();
  await expect(row).toHaveAttribute('aria-current','true');
  await expect(reset).toBeDisabled();
  await expect(row.locator('button .index-direction')).toHaveCount(0);
  assert.equal(await row.locator('button.danger').evaluate(el => getComputedStyle(el).borderTopWidth),'0px');
  await row.focus();
  await expect(wire).toHaveAttribute('aria-pressed','true');
  async function dragTo(x,y) {
    const start = await handle.boundingBox();
    const end = await page.locator('#world').evaluate((world,[x,y]) => {
      const point = new DOMPoint(x,y).matrixTransform(world.getScreenCTM());
      return {x:point.x,y:point.y};
    },[x,y]);
    await page.mouse.move(start.x+start.width/2,start.y+start.height/2);
    await page.mouse.down();
    await page.mouse.move(end.x,end.y,{steps:5});
  }
  const {x,y,w,h} = board.nodes[0], grid = board.grid;
  await dragTo((x+w*.7)*grid,y*grid);
  await expect(page.locator('.port-angle-tick')).toHaveCount(24);
  await expect(bond).not.toHaveAttribute('d',original);
  assert.equal(batches.length,0);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(bond).toHaveAttribute('d',original);
  assert.equal(batches.length,0);

  await dragTo((x+w*.3)*grid,(y+h)*grid);
  await page.mouse.up();
  await expect(handle).toHaveAccessibleName(/pinned/);
  await expect.poll(() => board.nodes[0].axes[0].port).toEqual({angle:195});
  await expect(angle).toHaveValue('195');
  assert.ok(exportSvg(board).includes('d="'+await bond.getAttribute('d')+'"'));

  const peerAxis = board.nodes[1].axes[0].id;
  const peer = page.locator('[data-port-placement="'+peerAxis+'"]');
  await peer.click();
  await expect(page.locator('.index-row[data-axis="'+peerAxis+'"]')).toHaveAttribute('aria-current','true');
  await peer.press('Enter');
  await expect(page.locator('.index-row[data-axis="'+peerAxis+'"] [data-index-control="angle"]')).toBeFocused();
  for (const width of [320,640,1280]) {
    await page.setViewportSize({width,height:640});
    await handle.focus();
    await page.keyboard.press('Enter');
    await expect(angle).toBeFocused();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await angle.fill('115');
  await angle.press('Enter');
  await expect.poll(() => board.nodes[0].axes[0].port).toEqual({angle:115});
  await row.getByRole('button',{name:'Restore automatic angle'}).press('Enter');
  await expect(bond).toHaveAttribute('d',original);
  assert.equal(board.nodes[0].axes[0].port,undefined);
  assert.equal(batches.length,3);
  const name = row.getByRole('textbox',{name:'Index 1 label',exact:true});
  await name.fill('virtual');
  await name.press('Enter');
  await expect.poll(() => board.indices[0].label).toBe('virtual');
  await expect(page.locator('[data-index-label] text')).toHaveText('virtual');
  await expect(page.locator('[data-dimension] text')).toHaveText('2');
  await row.getByRole('button',{name:'Disconnect Index 1 from B'}).click();
  await expect.poll(() => board.output.length).toBe(2);
  const connect = row.getByRole('button',{name:'Connect Index 1',exact:true});
  await expect(connect).toBeVisible();
  const rowTop = (await row.boundingBox()).y;
  await connect.press('Enter');
  const menu = page.getByRole('menu',{name:'Connect index'});
  await expect(menu.getByRole('menuitem',{name:'B · axis 1'})).toBeFocused();
  assert.equal((await row.boundingBox()).y,rowTop);
  await page.keyboard.press('Enter');
  await expect.poll(() => board.output.length).toBe(0);
  await expect(row.getByRole('button',{name:'Disconnect Index 1 from B'})).toHaveText('B');
  assert.deepEqual(errors,[]);
});
