'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {chromium,expect}=require('@playwright/test');
const {createBoard,apply}=require('../../model');

test('create, drag, connect and edit dimensions on the canvas',async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1024,height:640},hasTouch:true});
  const errors=[];
  page.on('pageerror', e=>errors.push(e.message));
  const media=path.join(__dirname,'../../media');
  let revision=1;
  let board=apply(createBoard(),[{op:'add',kind:'tensor',id:'A',label:'A',x:2,y:3},
    {op:'add',kind:'tensor',id:'B',label:'B',x:11,y:3}]);
  const state=()=>page.evaluate(m=>window.postMessage(m,'*'),{type:'state',board,revision});
  const batches=[];
  await page.exposeFunction('send',async m=>{
    if(m.type!=='apply') return;
    assert.equal(m.revision,revision);
    board=apply(board,m.operations);batches.push(m.operations);revision++;await state();
  });
  await page.setContent(await fs.readFile(path.join(media,'editor.html'),'utf8'));
  await page.evaluate(()=>{window.acquireVsCodeApi=()=>({getState:()=>({}),setState(){},postMessage:window.send});});
  await page.addStyleTag({path:path.join(media,'editor.css')});
  for(const name of ['vendor/notes.js','vendor/icons.js','notation.js','geometry.js','editor.js']) await page.addScriptTag({path:path.join(media,name)});
  await state();
  const a=page.locator('[data-node="A"]'), b=page.locator('[data-node="B"]');
  const handle=(id,side)=>page.locator(`[data-owner="${id}"][data-add-side="${side}"]`);
  await expect(handle('A','right')).toBeHidden();
  await a.click();
  await expect(handle('A','right')).toBeVisible();
  await handle('A','right').click();
  const open=page.locator('[data-port]');
  await expect(open).toHaveCount(1);
  const aIndex=board.nodes[0].axes[0].index;
  const dimension=()=>page.locator(`[data-dimension="${aIndex}"]`);
  await dimension().click();
  const input=page.getByRole('textbox',{name:'Index dimension'});
  await input.fill('χ'); await input.press('Enter');
  await expect.poll(()=>board.indices[0].dim).toBe('χ');
  const center=async locator=>{
    const r=await locator.boundingBox();return {x:r.x+r.width/2,y:r.y+r.height/2};
  };
  async function drag(from,target) {
    const start=await center(from);
    await page.mouse.move(start.x,start.y);await page.mouse.down();
    await page.mouse.move(target.x,target.y,{steps:8});
    await expect(page.locator('.edge-preview')).toBeVisible();
    await expect(b).toHaveClass(/edge-target/);
    await page.mouse.up();
    await expect(page.locator('.edge-preview')).toHaveCount(0);
  }
  const r=await b.boundingBox();
  await drag(open,{x:r.x+8,y:r.y+r.height/2});
  await expect(open).toHaveCount(0);
  assert.equal(board.indices.length,1);
  assert.equal(board.nodes[1].axes[0].side,'left');
  assert.deepEqual(board.output,[]);
  assert.equal(batches.at(-1).length,1);
  assert.equal(batches.at(-1)[0].op,'connectEdges');
  await drag(handle('A','top'),{x:r.x+r.width/2,y:r.y+8});
  await expect.poll(()=>board.indices.length).toBe(2);
  await dimension().focus(); await page.keyboard.press('Enter');
  await input.fill('9');await input.press('Escape');
  assert.equal(board.indices[0].dim,'χ');
  await handle('A','bottom').focus();await page.keyboard.press('Enter');
  await expect(open).toHaveCount(1);
  // The same drag path is used by pen, touch, and mouse.
  const touch=await page.context().newCDPSession(page);
  const point=await center(open), target={x:r.x+r.width-8,y:r.y+r.height/2};
  await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
  await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[target]});
  await expect(page.locator('.edge-preview')).toBeVisible();
  await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await expect(open).toHaveCount(0);
  assert.equal(board.indices.length,3);
  const start=await center(handle('A','top'));
  const count=batches.length;
  await page.mouse.move(start.x,start.y);await page.mouse.down();
  await page.mouse.move(target.x,target.y,{steps:5});await page.keyboard.press('Escape');await page.mouse.up();
  await expect(page.locator('.edge-preview')).toHaveCount(0);
  assert.equal(batches.length,count);
  assert.deepEqual(errors,[]);
});
