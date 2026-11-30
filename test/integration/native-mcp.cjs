'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {execFile, spawn} = require('node:child_process');
const {createInterface} = require('node:readline');
const {once} = require('node:events');
const {promisify} = require('node:util');
const {setTimeout: delay} = require('node:timers/promises');
const {_electron} = require('playwright');
const {expect} = require('@playwright/test');
const {activateHistory, checkKeyboard} = require('./keyboard.cjs');
const {Client} = require('@modelcontextprotocol/sdk/client/index.js');
const {StdioClientTransport} = require('@modelcontextprotocol/sdk/client/stdio.js');
const exec = promisify(execFile);
const project = path.resolve(__dirname, '../..');

async function boardFrame(page, nodeSelector = '[data-node]') {
  const end = Date.now() + 30000;
  while (Date.now() < end) {
    for (const frame of page.frames()) {
      if (await frame.locator('#world').locator(nodeSelector).count()) return frame;
    }
    await delay(100);
  }
  throw new Error('No board rendered ' + nodeSelector);
}

async function nativeTools(options) {
  const child = spawn('claude',['-p','--input-format','stream-json','--output-format','stream-json',
    '--verbose','--no-session-persistence'],{...options,stdio:['pipe','pipe','ignore']});
  const lines = createInterface({input:child.stdout});
  const request = (id, subtype) => child.stdin.write(JSON.stringify({
    type:'control_request',request_id:id,request:{subtype}
  })+'\n');
  try {
    request('init','initialize');
    for await (const line of lines) {
      const message = JSON.parse(line);
      if (message.type !== 'control_response') continue;
      assert.equal(message.response.subtype,'success');
      if (message.response.request_id === 'status') {
        const server = message.response.response.mcpServers.find(s => s.name === 'axonquill');
        if (server?.status === 'connected') return server.tools.map(tool => tool.name).sort();
        await delay(150);
      }
      request('status','mcp_status');
    }
    throw new Error('Native Claude exited before exposing the TenSlate tools.');
  } finally {
    lines.close();
    child.stdin.end();
    if (child.exitCode === null) {
      const closed = once(child,'close');
      child.kill();
      await closed;
    }
  }
}

async function main() {
  const executablePath = process.env.VSCODE_EXECUTABLE;
  assert.ok(executablePath, 'Set VSCODE_EXECUTABLE to the desktop VS Code executable.');
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'axonquill-native-'));
  const workspace = path.join(scratch, 'research project');
  const runtime = path.join(scratch, 'runtime');
  const claudeConfig = path.join(scratch, 'claude');
  const client = new Client({name:'external-test-client',version:'1.0.0'});
  let app;
  try {
    for (const dir of [workspace, runtime, claudeConfig]) await fs.mkdir(dir, {mode:0o700});
    await fs.copyFile(path.join(project,'examples/contraction.board.json'),path.join(workspace,'sample.board.json'));
    const env = {...process.env, AXONQUILL_RUNTIME_DIR:runtime, CLAUDE_CONFIG_DIR:claudeConfig,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1'};
    let developmentPath = project;
    let extensionPath = project;
    const profile = path.join(scratch,'profile');
    const extensions = path.join(scratch,'extensions');
    if (process.env.AXONQUILL_VSIX) {
      const cli = process.env.VSCODE_CLI;
      assert.ok(cli,'Set VSCODE_CLI to the VS Code launcher for the VSIX installation test.');
      await exec(cli,['--user-data-dir',profile,'--extensions-dir',extensions,
        '--install-extension',path.resolve(process.env.AXONQUILL_VSIX)],{env});
      const installed = (await fs.readdir(extensions)).filter(f => /^florianhunecke\.axonquill-/i.test(f));
      assert.equal(installed.length,1);
      extensionPath = path.join(extensions,installed[0]);
      developmentPath = path.join(scratch,'test-harness');
      await fs.mkdir(developmentPath);
      await fs.writeFile(path.join(developmentPath,'package.json'),JSON.stringify({
        name:'axonquill-test-harness',version:'0.0.0',publisher:'local',engines:{vscode:'^1.102.0'}
      }));
    }
    const bundle = path.join(extensionPath, 'vendor/mcp.cjs');
    const args = [bundle,'--workspace',workspace];
    // This independently launched client starts before the board and stays connected.
    const childEnv = {PATH:process.env.PATH, HOME:os.homedir(), AXONQUILL_RUNTIME_DIR:runtime};
    const claudeEnv = {...childEnv, CLAUDE_CONFIG_DIR:claudeConfig, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1'};
    const cli = {cwd:workspace, env:claudeEnv, timeout:30000};
    await client.connect(new StdioClientTransport({command:process.execPath,args,cwd:workspace,env:childEnv}));
    const tools = await client.listTools();
    const names=tools.tools.map(tool=>tool.name).sort();
    for(const required of ['apply_operations','get_board','get_selection','describe_operations','export_svg','set_selection','get_sequences','create_board','open_board']) assert.ok(names.includes(required));
    const call = (name, args={}) => client.callTool({name,arguments:args});
    const read = async (name,args={}) => {
      const result = await call(name,args);
      assert.ok(!result.isError, result.content[0].text);
      return JSON.parse(result.content[0].text);
    };
    assert.equal((await call('get_board')).isError,true);
    app = await _electron.launch({executablePath,env,args:[
      '--extensionDevelopmentPath='+developmentPath,
      '--extensionTestsPath='+path.join(__dirname,'native-open.cjs'),
      '--user-data-dir='+profile, '--extensions-dir='+extensions,
      '--disable-workspace-trust','--disable-gpu','--skip-welcome','--skip-release-notes',workspace
    ]});
    const page = await app.firstWindow();
    page.on('pageerror',error=>console.error('VS Code renderer:',error.message));
    await page.setViewportSize({width:1400,height:900});
    let frame = await boardFrame(page);
    let health = '';
    for (let attempt=0; attempt<50; attempt++) {
      try { health = (await exec('claude',['mcp','get','axonquill'],cli)).stdout; }
      catch (error) { if (!error.message.includes('No MCP server found') && error.code !== 1) throw error; }
      if (/Status:.*Connected/i.test(health)) break;
      await delay(100);
    }
    assert.match(health,/Status:.*Connected/i);
    assert.deepEqual(await nativeTools(cli), names);
    await frame.locator('[data-node="basis"]').click();
    const board = await read('get_board');
    assert.equal(board.board.grid,32);
    let selection;
    for (let i=0; i<30; i++) {
      selection = await read('get_selection');
      if (selection.ids.includes('basis')) break;
      await delay(100);
    }
    assert.deepEqual(selection.ids,['basis']);
    const batch = {uri:board.uri, expectedRevision:board.revision, operations:[{op:'grid',size:48}]};
    const result = await call('apply_operations',batch);
    assert.ok(!result.isError,result.content[0].text);
    await frame.locator('#grid').click();
    await expect(frame.getByRole('spinbutton',{name:'Cell size (pixels)'})).toHaveValue('48');
    await page.keyboard.press('Escape');
    assert.equal((await call('apply_operations',batch)).isError,true);
    await activateHistory(frame,'Undo');
    await frame.locator('#grid').click();
    await expect(frame.getByRole('spinbutton',{name:'Cell size (pixels)'})).toHaveValue('32');
    await page.keyboard.press('Escape');
    await checkKeyboard(page, frame, path.join(workspace,'sample.board.json'));
    const indexName = frame.locator('[data-index-label="physical"]');
    const dimension = frame.locator('[data-dimension="physical"]');
    await indexName.click();
    await expect(frame.locator('[data-wire="physical"]')).toHaveAttribute('aria-pressed','true');
    const nameInput = frame.getByRole('textbox',{name:'Index label',exact:true});
    await expect(nameInput).toBeHidden();
    await indexName.dblclick();
    await expect(nameInput).toBeFocused();
    await nameInput.fill('spin');
    await nameInput.press('Enter');
    await expect.poll(async () => (await read('get_board')).board.indices.find(i => i.id === 'physical').label).toBe('spin');
    await dimension.dblclick();
    const sizeInput = frame.getByRole('textbox',{name:'Index dimension',exact:true});
    await expect(sizeInput).toBeFocused();
    await sizeInput.fill('16');
    await sizeInput.press('Escape');
    await expect(dimension.locator('text')).toHaveText('8');
    await activateHistory(frame,'Undo');
    await expect(indexName.locator('text')).toHaveText('physical');
    const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
    const objects = frame.locator('#world [data-node]');
    await frame.locator('[data-node="basis"]').click();
    await frame.locator('[data-node="basis"]').press('F2');
    const label = frame.getByRole('textbox',{name:'Label',exact:true});
    await label.focus();
    await page.keyboard.press(modifier+'+a');
    await page.keyboard.press(modifier+'+c');
    await frame.locator('#canvas').focus();
    await page.keyboard.press(modifier+'+v');
    await expect(frame.locator('#notice')).toContainText('Copy one or more TenSlate objects');
    await expect(objects).toHaveCount(4);
    await label.focus();
    await page.keyboard.press(modifier+'+a');
    await page.keyboard.press(modifier+'+v');
    await expect(label).toHaveValue('W');
    await frame.locator('#canvas').focus();
    await expect(frame.locator('[data-node="basis"]')).toHaveAttribute('aria-pressed','true');
    await page.keyboard.press(modifier+'+c');
    await expect(frame.locator('#notice')).toContainText('Copied 1 object');
    await page.keyboard.press(modifier+'+v');
    await expect(objects).toHaveCount(5);
    await expect(frame.locator('[data-node][aria-pressed="true"]')).toHaveCount(1);
    await page.keyboard.press(modifier+'+x');
    await expect(objects).toHaveCount(4);
    await page.keyboard.press(modifier+'+v');
    await expect(objects).toHaveCount(5);
    await expect(frame.locator('[data-node][aria-pressed="true"]')).toHaveCount(1);
    await page.keyboard.press(modifier+'+d');
    await expect(objects).toHaveCount(6);
    // Each paste, cut and duplicate is a separate native Undo step.
    for (const count of [5,4,5,4]) {
      await page.keyboard.press(modifier+'+z');
      await expect(objects).toHaveCount(count);
    }
    const restored = await read('get_board');
    assert.equal(restored.board.grid,32);
    const replace = await call('apply_operations',{uri:restored.uri, expectedRevision:restored.revision,
      operations:[{op:'delete',ids:restored.board.nodes.map(n=>n.id)},{op:'template',template:'ring',x:0,y:0}]});
    assert.ok(!replace.isError,replace.content[0].text);
    const ring = (await read('get_board')).board;
    await frame.locator('[data-node="'+ring.nodes[0].id+'"]').waitFor();
    await frame.locator('#fit').click();
    assert.ok(ring.nodes.every(n => n.w===2 && n.h===2));
    assert.equal(await frame.locator('[data-node] rect.body').count(),6);
    const rendered = await frame.locator('g[data-index] > .bond').evaluateAll(paths =>
      paths.map(p=>({id:p.parentElement.dataset.index, d:p.getAttribute('d')})));
    const exported = require(path.join(extensionPath,'export-svg')).exportSvg(ring);
    assert.equal(rendered.length,12);
    for (const wire of rendered) {
      assert.match(wire.d,/^M[-.\d]+ [-.\d]+L[-.\d]+ [-.\d]+$/);
      assert.ok(exported.includes('d="'+wire.d+'"'),'Standalone SVG should use the same route as the editor.');
    }
    const chooseRound = async () => {
      await frame.getByRole('button',{name:'Canvas settings'}).click();
      const settings = frame.getByRole('dialog',{name:'Canvas settings'});
      const shape = settings.getByRole('combobox',{name:'Ordinary tensor shape'});
      await shape.selectOption('round');
      await expect(frame.locator('[data-node] ellipse.body')).toHaveCount(6);
      await expect(settings).toBeVisible();
      await shape.press('Escape');
    };
    await chooseRound();
    await activateHistory(frame,'Undo');
    await expect(frame.locator('[data-node] rect.body')).toHaveCount(6);
    await chooseRound();
    await frame.locator('#canvas').focus();
    await page.keyboard.press(modifier+'+s');
    await expect.poll(async () => JSON.parse(await fs.readFile(path.join(workspace,'sample.board.json'),'utf8')).tensorShape).toBe('round');
    await page.keyboard.press(modifier+'+w');
    await expect.poll(() => frame.isDetached()).toBe(true);
    await page.keyboard.press(modifier+'+Shift+t');
    frame = await boardFrame(page);
    await expect(frame.locator('[data-node] ellipse.body')).toHaveCount(6);
    const roundSvg = require(path.join(extensionPath,'export-svg')).exportSvg((await read('get_board')).board);
    assert.equal((roundSvg.match(/<ellipse /g)||[]).length,6);
    for (const d of await frame.locator('g[data-index] > .bond').evaluateAll(paths => paths.map(p=>p.getAttribute('d')))) {
      assert.ok(roundSvg.includes('d="'+d+'"'));
    }
    await frame.getByRole('button',{name:'Canvas settings'}).click();
    const shape = frame.getByRole('combobox',{name:'Ordinary tensor shape'});
    await shape.selectOption('square');
    await expect(frame.locator('[data-node] rect.body')).toHaveCount(6);
    await shape.press('Escape');
    if (process.env.AXONQUILL_SCREENSHOT) {
      const firstNode = frame.locator('[data-node="'+ring.nodes[0].id+'"]');
      await firstNode.click();
      await frame.locator('#fit').click();
      await firstNode.hover();
      const toast = page.locator('.notifications-toasts .notification-list-item').first();
      if (await toast.isVisible()) {
        await toast.hover();
        const clear = toast.getByRole('button',{name:/clear notification/i});
        if (await clear.isVisible()) await clear.click();
        await firstNode.hover();
      }
      await page.screenshot({path:process.env.AXONQUILL_SCREENSHOT});
    }
    const current = async () => {
      const state=await read('get_board');
      return {uri:state.uri,expectedRevision:state.revision};
    };
    for(const op of ['insertStep','moveStep','deleteStep']) {
      const schema=await read('describe_operations',{name:op});
      assert.equal(schema.properties.op.const,op);
    }
    const wire=ring.indices[0].id;
    await read('set_selection',{...await current(),index:wire});
    await expect.poll(async()=> (await read('get_selection')).index?.id).toBe(wire);
    const beforeView=await read('get_view');
    assert.ok(beforeView.view.zoom>0);
    const modifiedView=await read('set_view',{...await current(),zoom:0.8,center:{x:3,y:4},dimensionsVisible:false});
    assert.equal(modifiedView.view.dimensionsVisible,false);
    assert.equal(modifiedView.view.zoom,0.8);
    const svg=await read('export_svg');
    assert.ok(svg.svg.startsWith('<svg'));
    const piece=await read('copy_selection',{ids:[ring.nodes[0].id]});
    assert.equal(piece.fragment.nodes.length,1);
    await fs.mkdir(path.join(workspace,'boards'));
    const scratchBoard='boards/sequence test.board.json';
    const created=await read('create_board',{path:scratchBoard});
    assert.equal(created.board.nodes.length,0);
    assert.equal((await call('create_board',{path:scratchBoard})).isError,true);
    assert.equal((await call('create_board',{path:'../outside.board.json'})).isError,true);
    await read('apply_operations',{...await current(),operations:[
      {op:'createSequence',id:'walk',label:'Walkthrough'},
      {op:'recordStep',id:'walk',label:'Add tensor',operations:[{op:'add',id:'walk-tensor',kind:'tensor',label:'A'}]},
      {op:'insertStep',id:'walk',step:1,label:'Inserted'},
      {op:'moveStep',id:'walk',from:1,to:0},
      {op:'deleteStep',id:'walk',step:1}
    ]});
    const seq=(await read('get_sequences')).sequences[0];
    assert.deepEqual(seq.frames.map(f=>f.label),['Inserted','Add tensor']);
    assert.deepEqual((await read('get_board')).board.sequences[0].frames.map(f=>f.label),['Inserted','Add tensor']);
    const seek = async step => read('apply_operations',{...await current(),operations:[{op:'seekSequence',id:'walk',step}]});
    await seek(1);
    await read('apply_operations',{...await current(),operations:[
      {op:'recordStep',id:'walk',label:'Larger grid',operations:[{op:'grid',size:64}]}
    ]});
    const persistedSeek = await seek(1);
    assert.equal(persistedSeek.saved,true);
    assert.equal(persistedSeek.board.grid,24);
    assert.equal(persistedSeek.board.sequences[0].position,1);
    const sequenceFile = path.join(workspace,scratchBoard);
    assert.equal(JSON.parse(await fs.readFile(sequenceFile,'utf8')).grid,24);
    await read('undo',await current());
    await expect.poll(async () => JSON.parse(await fs.readFile(sequenceFile,'utf8')).grid).toBe(64);
    const sequenceFrame = await boardFrame(page,'[data-node="walk-tensor"]');
    const inspect = sequenceFrame.getByRole('button',{name:'Inspect board'});
    if (await inspect.getAttribute('aria-expanded') === 'false') await inspect.press('Enter');
    await sequenceFrame.getByRole('button',{name:'Sequences',exact:true}).press('Enter');
    const beforePreview = await fs.readFile(sequenceFile,'utf8');
    const beforePreviewRevision = (await read('get_board')).revision;
    await sequenceFrame.locator('#stepList .step-name').filter({hasText:'2. Add tensor'}).click();
    await expect(sequenceFrame.locator('#sequencePreviewActions')).toBeVisible();
    for (const id of ['undoToolbar','redoToolbar','undo','redo']) {
      await expect(sequenceFrame.locator('#'+id)).toHaveJSProperty('inert',true);
    }
    await sequenceFrame.locator('#boardCommands').press('Enter');
    await expect(sequenceFrame.getByRole('button',{name:'Keyboard shortcuts'})).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(sequenceFrame.locator('#gridValue')).toHaveText('24 px');
    assert.equal(await fs.readFile(sequenceFile,'utf8'),beforePreview);
    assert.equal((await read('get_board')).revision,beforePreviewRevision);
    await expect(sequenceFrame.getByRole('button',{name:'Back to current board',exact:true})).toBeVisible();
    await sequenceFrame.getByRole('button',{name:'Restore this step',exact:true}).press('Enter');
    await expect(sequenceFrame.locator('#sequencePreviewActions')).toBeHidden();
    await expect.poll(async () => JSON.parse(await fs.readFile(sequenceFile,'utf8')).grid).toBe(24);
    await activateHistory(sequenceFrame,'Undo');
    await expect.poll(async () => fs.readFile(sequenceFile,'utf8')).toBe(beforePreview);
    await read('apply_operations',{...await current(),operations:[{op:'grid',size:80}]});
    await expect(sequenceFrame.locator('#captureStep')).toBeVisible();
    await expect(sequenceFrame.locator('#sequenceNavigation')).toBeHidden();
    const dirtyBytes = await fs.readFile(sequenceFile,'utf8');
    const blockedSeek = await call('apply_operations',{...await current(),operations:[{op:'seekSequence',id:'walk',step:1}]});
    assert.equal(blockedSeek.isError,true);
    assert.match(blockedSeek.content[0].text,/last checkpoint/);
    assert.equal(await fs.readFile(sequenceFile,'utf8'),dirtyBytes);
    await fs.writeFile(path.join(workspace,'metrics.csv'),'step,loss\n1,2.5\n2,0.7\n');
    const imported=await read('import_plot',{...await current(),path:'metrics.csv',xColumn:'step',yColumn:'loss'});
    assert.deepEqual(imported.board.nodes.at(-1).points,[[1,2.5],[2,0.7]]);
    await read('undo',await current());
    await expect.poll(async()=>(await read('get_board')).board.nodes.some(n=>n.kind==='plot')).toBe(false);
    await read('redo',await current());
    await expect.poll(async()=>(await read('get_board')).board.nodes.some(n=>n.kind==='plot')).toBe(true);
    const plot = imported.board.nodes.at(-1);
    await read('apply_operations',{...await current(),
      operations:[{op:'update',id:plot.id,changes:{yLabel:'Residual error'}}]});
    await fs.writeFile(path.join(workspace,'metrics.csv'),'step,loss\n1,9\n2,5\n');
    const refreshed = await read('refresh_plot',{...await current(),id:plot.id});
    assert.equal(refreshed.saved,true);
    assert.equal(refreshed.board.nodes.at(-1).yLabel,'Residual error');
    assert.deepEqual(refreshed.board.nodes.at(-1).points,[[1,9],[2,5]]);
    await fs.mkdir(path.join(workspace,'src'));
    await fs.writeFile(path.join(workspace,'src','contraction.js'),'export function contract(left, right) { return left * right; }\n');
    await read('apply_operations',{...await current(),operations:[
      {op:'add',id:'source',kind:'code',path:'src/contraction.js',label:'Contraction implementation',symbol:'contract',line:1}
    ]});
    await read('save_board',await current());
    await read('open_code_reference',{...await current(),id:'source'});
    assert.equal((await read('open_board',{path:'sample.board.json'})).board.nodes.length,6);
    console.log('Native Claude discovered all board tools. Live MCP checks passed for typed sequence editing, wire selection, viewport, undo/redo, copy, SVG, plot import and create/open/save. Keyboard and desktop render checks passed.');
  } finally {
    await app?.close();
    await client.close();
    await fs.rm(scratch,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  }
}
main().catch(error => {console.error(error); process.exitCode=1;});
