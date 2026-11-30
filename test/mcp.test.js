'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {Client} = require('@modelcontextprotocol/sdk/client/index.js');
const {StdioClientTransport} = require('@modelcontextprotocol/sdk/client/stdio.js');
const {register} = require('../agent-tools');
const {apply:applyBoard,createBoard} = require('../model');

test('the packaged MCP child reads selection and edits exactly the observed board revision', async t => {
  let provider;
  const board = {uri:'file:///test.board.json',revision:5,board:applyBoard(createBoard(),[
    {op:'add',id:'A'}, {op:'leg',id:'A',side:'right'},
  ])};
  const axis = board.board.nodes[0].axes[0].id;
  const vscode = {
    workspace:{isTrusted:true},
    lm:{registerMcpServerDefinitionProvider(_,value) {provider=value; return {dispose(){}};}},
    McpStdioServerDefinition:class {constructor(label,command,args,env){Object.assign(this,{label,command,args,env});}},
    commands:{async executeCommand(id, args) {
      if (id === 'axonquill.getSelection') return {...board,ids:['A']};
      if (id === 'axonquill.getBoard') return board;
      assert.equal(args.uri, board.uri);
      if (args.expectedRevision !== board.revision) throw new Error('Stale revision');
      return {...board, revision:6,board:applyBoard(board.board,args.operations)};
    }}
  };
  const context = {subscriptions:[],extensionPath:path.resolve(__dirname,'..')};
  register(vscode,context);
  t.after(() => context.subscriptions.forEach(s => s.dispose()));
  const definition = await provider.resolveMcpServerDefinition(provider.provideMcpServerDefinitions()[0]);
  const client = new Client({name:'test',version:'1.0.0'});
  await client.connect(new StdioClientTransport(definition));
  t.after(() => client.close());
  assert.equal(client.getServerVersion().name, 'axonquill');
  assert.equal(client.getServerVersion().title, 'TenSlate');
  const tools=(await client.listTools()).tools;
  const advertised=tools.find(t=>t.name==='apply_operations').inputSchema.properties.operations.items;
  assert.ok(advertised.oneOf || advertised.anyOf);
  const help=await client.callTool({name:'describe_operations',arguments:{name:'moveStep'}});
  assert.deepEqual(JSON.parse(help.content[0].text).required.sort(),['from','id','op','to']);
  const portHelp=await client.callTool({name:'describe_operations',arguments:{name:'setPort'}});
  assert.deepEqual(JSON.parse(portHelp.content[0].text).required.sort(),['axis','op','port']);
  const read = async name => JSON.parse((await client.callTool({name, arguments:{}})).content[0].text);
  assert.equal((await read('get_board')).uri,board.uri);
  assert.deepEqual((await read('get_selection')).ids,['A']);
  const port = {side:'top',slot:7};
  const apply = (uri, expectedRevision) => client.callTool({name:'apply_operations',arguments:{
    uri,expectedRevision,operations:[{op:'setPort',axis,port}]
  }});
  const saved = JSON.parse((await apply(board.uri,5)).content[0].text);
  assert.equal(saved.revision,6);
  assert.deepEqual(saved.board.nodes[0].axes[0].port,port);
  assert.equal((await apply('file:///another.board.json',5)).isError,true);
  assert.equal((await apply(board.uri,4)).isError,true);
});

test('external clients find trusted live workspaces and refuse ambiguous or replaced editor sessions', async t => {
  const fs = require('node:fs/promises');
  const os = require('node:os');
  const {fileURLToPath,pathToFileURL} = require('node:url');
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(),'aq-test-'));
  const root = path.join(tmp,'work');
  const other = path.join(tmp,'other');
  const nested = path.join(root,'src');
  await Promise.all([fs.mkdir(nested,{recursive:true}),fs.mkdir(other)]);
  const runtime = path.join(tmp,'run');
  const original = process.env.AXONQUILL_RUNTIME_DIR;
  process.env.AXONQUILL_RUNTIME_DIR = runtime;
  t.after(async () => {
    if (original === undefined) delete process.env.AXONQUILL_RUNTIME_DIR;
    else process.env.AXONQUILL_RUNTIME_DIR = original;
    await fs.rm(tmp,{recursive:true,force:true});
  });
  const client = new Client({name:'external-test',version:'1'});
  await client.connect(new StdioClientTransport({command:process.execPath,args:[path.resolve(__dirname,'../vendor/mcp.cjs'),'--workspace',nested],
    env:{AXONQUILL_RUNTIME_DIR:runtime}}));
  t.after(() => client.close());
  const read = () => client.callTool({name:'get_board',arguments:{}});
  const board = {uri:pathToFileURL(path.join(root,'test.board.json')).href,revision:1,documentId:'doc-1'};
  const write = () => client.callTool({name:'apply_operations',arguments:{uri:board.uri,expectedRevision:1,operations:[{op:'grid',size:64}]}});
  assert.match((await read()).content[0].text,/trusted VS Code workspace/);
  function editor() {
    const roots = [root,other].map(fsPath => ({uri:{fsPath,scheme:'file'}}));
    const workspace = {isTrusted:true,workspaceFolders:roots,getWorkspaceFolder(uri){return roots.find(f => path.dirname(uri.fsPath) === f.uri.fsPath);}};
    const context = {extensionPath:path.resolve(__dirname,'..'),subscriptions:[]};
    register({workspace,Uri:{parse(uri){return {fsPath:fileURLToPath(uri)};}},lm:{registerMcpServerDefinitionProvider(){return {dispose(){}};}},
      commands:{async executeCommand(cmd,args){if(args) assert.equal(args.expectedDocumentId,board.documentId); return {...board};}}}, context);
    return () => context.subscriptions.forEach(d=>d.dispose());
  }
  async function countRecords(count) {
    for (let i=0; i<100; i++) {
      if ((await fs.readdir(runtime)).filter(file=>file.endsWith('.json')).length === count) return;
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert.fail('Expected ' + count + ' editor records');
  }
  const close = editor();
  await countRecords(1);
  const record = (await fs.readdir(runtime)).find(file=>file.endsWith('.json'));
  if (process.platform !== 'win32') {
    assert.equal((await fs.stat(runtime)).mode & 0o777,0o700);
    assert.equal((await fs.stat(path.join(runtime,record))).mode & 0o777,0o600);
  }
  assert.equal(JSON.parse((await read()).content[0].text).documentId,'doc-1');
  assert.equal((await write()).isError,undefined);
  board.documentId='doc-2';
  assert.match((await write()).content[0].text,/reopened/);
  board.uri=pathToFileURL(path.join(other,'wrong.board.json')).href;
  assert.match((await read()).content[0].text,/registered workspace/);
  board.uri=pathToFileURL(path.join(root,'test.board.json')).href;
  const closeSecond = editor();
  await countRecords(2);
  assert.match((await read()).content[0].text,/Multiple VS Code windows/);
  close();
  await countRecords(1);
  assert.match((await write()).content[0].text,/Read the current board/);
  assert.equal(JSON.parse((await read()).content[0].text).documentId,'doc-2');
  assert.equal((await write()).isError,undefined);
  closeSecond();
  await countRecords(0);
});
