'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {chromium,expect}=require('@playwright/test');
const {createBoard,apply,validate}=require('../../model');

test('create and connect indices, then independently edit labels and dimensions',async t=>{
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
  const placement = await handle('A','right').getAttribute('transform');
  await handle('A','right').click();
  const open=page.locator('[data-port]');
  await expect(open).toHaveCount(1);
  await expect(handle('A','right')).toHaveAttribute('transform',placement);
  const aIndex=board.nodes[0].axes[0].index;
  const dimension=()=>page.locator(`[data-dimension="${aIndex}"]`);
  await dimension().dblclick();
  const input=page.getByRole('textbox',{name:'Index dimension'});
  await input.fill('χ'); await input.press('Enter');
  await expect.poll(()=>board.indices[0].dim).toBe('χ');
  await expect(dimension()).toContainText('χ');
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
  const name=page.locator(`[data-index-label="${aIndex}"]`);
  const labelInput=page.getByRole('textbox',{name:'Index label',exact:true});
  await dimension().click();
  await expect(input).toHaveCount(0);
  await expect(name.locator('text')).toHaveText('Add label');
  const addBounds=await name.boundingBox();
  const cutBounds=await page.locator('#cutBond').boundingBox();
  assert.ok(addBounds.x+addBounds.width <= cutBounds.x);
  await name.dblclick();
  await labelInput.fill('χ');
  await labelInput.press('Enter');
  await expect(name.locator('text')).toHaveText('χ');
  await expect(dimension().locator('text')).toHaveText('χ');
  await expect(name).toBeFocused();
  await name.press('Space');
  await labelInput.fill('discard me');
  board=apply(board,[{op:'setIndexLabel',index:aIndex,label:'remote'}]);
  revision++;
  await state();
  await expect(labelInput).toHaveCount(0);
  await expect(name.locator('text')).toHaveText('remote');
  await expect(name).toBeFocused();
  await name.press('Enter');
  await labelInput.fill('2');
  board=apply(board,[{op:'setDimension',index:aIndex,dim:2}]);
  revision++;
  await state();
  await expect(dimension().locator('text')).toHaveText('2');
  await expect(labelInput).toHaveValue('2');
  await labelInput.press('Enter');
  await expect(name.locator('text')).toHaveText('2');
  await dimension().dblclick();
  await input.fill('0');
  await input.press('Enter');
  await expect(input).toBeFocused();
  await input.fill('χ');
  await input.press('Enter');
  await expect(dimension()).toBeFocused();
  assert.deepEqual(board.indices[0].label,'2');
  await page.getByRole('button',{name:'Inspect board'}).click();
  const row=page.locator(`.index-row[data-index="${aIndex}"][aria-current="true"]`);
  const labelField=row.locator('[data-index-control="label"]');
  const dimField=row.locator('[data-index-control="dimension"]');
  await expect(labelField).toBeVisible();
  await expect(dimField).toBeVisible();
  await expect(dimField).toHaveValue('χ');
  await a.click();
  await expect(page.locator('.index-fields')).toHaveJSProperty('open',true);
  const wire=page.locator(`[data-wire="${aIndex}"]`);
  await wire.focus();
  await wire.press('Enter');
  await expect(labelField).toBeVisible();
  await expect(dimField).toBeVisible();
  await labelField.fill('');
  await labelField.press('Enter');
  await expect(name.locator('text')).toHaveText('Add label');
  await dimField.fill('7');
  await dimField.press('Enter');
  await expect(dimension().locator('text')).toHaveText('7');
  await dimField.fill('χ');
  await dimField.press('Enter');
  await expect(dimension().locator('text')).toHaveText('χ');
  await a.click();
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
  // Older boards can use a readable ID as the open leg's displayed name.
  board=validate({
    ...createBoard(),
    nodes:[{id:'T',kind:'tensor',label:'T',x:2,y:3,w:3,h:3,axes:[{id:'edge',index:'2',side:'right'}]}],
    indices:[{id:'2',dim:2}],
    output:['2'],
  });
  revision++;
  await state();
  const fallback=page.locator('[data-index-label="2"]');
  const numeric=page.locator('[data-dimension="2"]');
  await expect(fallback.locator('text')).toHaveText('2');
  await expect(numeric.locator('text')).toHaveText('2');
  await fallback.click();
  await expect(labelInput).toHaveCount(0);
  await fallback.dblclick();
  await expect(labelInput).toHaveValue('2');
  const before=batches.length;
  await labelInput.press('Enter');
  assert.equal(batches.length,before);
  await fallback.press('Enter');
  await labelInput.fill('σ');
  await labelInput.press('Enter');
  await expect(fallback.locator('text')).toHaveText('σ');
  assert.deepEqual(board.indices[0],{id:'2',dim:2,label:'σ'});
  board=apply(board,[
    {op:'add',kind:'tensor',id:'U',label:'U',x:10,y:3},
    {op:'leg',id:'U',side:'left',dim:2},
  ]);
  revision++;
  await state();
  const firstTip=page.locator('[data-port][data-owner="T"]');
  const otherTip=page.locator('[data-port][data-owner="U"]');
  const beforeSelect=batches.length;
  for (const tip of [firstTip,otherTip]) {
    await tip.click();
    const id=await tip.getAttribute('data-index');
    await expect(page.locator('[data-wire="'+id+'"]')).toHaveAttribute('aria-pressed','true');
  }
  assert.equal(batches.length,beforeSelect);
  await expect(open).toHaveCount(2);
  assert.deepEqual(errors,[]);
});
