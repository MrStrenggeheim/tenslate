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
const {Client} = require('@modelcontextprotocol/sdk/client/index.js');
const {StdioClientTransport} = require('@modelcontextprotocol/sdk/client/stdio.js');
const exec = promisify(execFile);
const project = path.resolve(__dirname, '../..');

async function boardFrame(page) {
  const end = Date.now() + 30000;
  while (Date.now() < end) {
    for (const frame of page.frames()) {
      if (await frame.locator('#world [data-node]').count()) return frame;
    }
    await delay(100);
  }
  throw new Error('The sample board did not render.');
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
    throw new Error('Native Claude exited before exposing the Axonquill tools.');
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
    assert.deepEqual(tools.tools.map(tool => tool.name).sort(), ['apply_operations','get_board','get_selection']);
    const call = (name, args={}) => client.callTool({name,arguments:args});
    const read = async name => {
      const result = await call(name);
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
    assert.deepEqual(await nativeTools(cli), ['apply_operations','get_board','get_selection']);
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
    await frame.getByText('48 px',{exact:true}).waitFor();
    assert.equal((await call('apply_operations',batch)).isError,true);
    await frame.getByRole('button',{name:'Undo',exact:true}).click();
    await frame.getByText('32 px',{exact:true}).waitFor();
    await require('./keyboard.cjs').checkKeyboard(page, frame, path.join(workspace,'sample.board.json'));
    const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
    const objects = frame.locator('#world [data-node]');
    await frame.locator('[data-node="basis"]').click();
    const label = frame.getByRole('textbox',{name:'Label',exact:true});
    await label.focus();
    await page.keyboard.press(modifier+'+a');
    await page.keyboard.press(modifier+'+c');
    await frame.locator('#canvas').focus();
    const {expect} = require('@playwright/test');
    await page.keyboard.press(modifier+'+v');
    await expect(frame.locator('#notice')).toContainText('Copy one or more Axonquill objects');
    await expect(objects).toHaveCount(4);
    await label.focus();
    await page.keyboard.press(modifier+'+a');
    await page.keyboard.press(modifier+'+v');
    await expect(label).toHaveValue('W');
    await frame.locator('#canvas').focus();
    await page.keyboard.press(modifier+'+c');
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
      await frame.getByRole('combobox',{name:'Ordinary tensor shape'}).selectOption('round');
      await frame.getByRole('button',{name:'Apply settings'}).click();
      await expect(frame.locator('[data-node] ellipse.body')).toHaveCount(6);
    };
    await chooseRound();
    await frame.locator('#undo').click();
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
    await frame.getByRole('combobox',{name:'Ordinary tensor shape'}).selectOption('square');
    await frame.getByRole('button',{name:'Apply settings'}).click();
    await expect(frame.locator('[data-node] rect.body')).toHaveCount(6);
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
    console.log('Native Claude discovered all three tools. Live MCP edits, stale revision rejection, native save/undo, and structural and text clipboard shortcuts passed. All 12 rendered ring paths match the SVG export.');
  } finally {
    await app?.close();
    await client.close();
    await fs.rm(scratch,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  }
}
main().catch(error => {console.error(error); process.exitCode=1;});
