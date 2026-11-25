'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {Client} = require('@modelcontextprotocol/sdk/client/index.js');
const {StdioClientTransport} = require('@modelcontextprotocol/sdk/client/stdio.js');
const {register} = require('../agent-tools');

test('the packaged MCP child reads selection and edits exactly the observed board revision', async t => {
  let provider;
  const board = {uri:'file:///test.board.json',revision:5,board:{nodes:[]}};
  const vscode = {
    workspace:{isTrusted:true},
    lm:{registerMcpServerDefinitionProvider(_,value) {provider=value; return {dispose(){}};}},
    McpStdioServerDefinition:class {constructor(label,command,args,env){Object.assign(this,{label,command,args,env});}},
    commands:{async executeCommand(id, args) {
      if (id === 'axonquill.getSelection') return {...board,ids:['A']};
      if (id === 'axonquill.getBoard') return board;
      assert.equal(args.uri, board.uri);
      if (args.expectedRevision !== board.revision) throw new Error('Stale revision');
      return {...board, revision:6};
    }}
  };
  const context = {subscriptions:[],extensionPath:path.resolve(__dirname,'..')};
  register(vscode,context);
  t.after(() => context.subscriptions.forEach(s => s.dispose()));
  const definition = await provider.resolveMcpServerDefinition(provider.provideMcpServerDefinitions()[0]);
  const client = new Client({name:'test',version:'1.0.0'});
  await client.connect(new StdioClientTransport(definition));
  t.after(() => client.close());
  assert.deepEqual((await client.listTools()).tools.map(x=>x.name),['get_board','get_selection','apply_operations']);
  const read = async name => JSON.parse((await client.callTool({name, arguments:{}})).content[0].text);
  assert.equal((await read('get_board')).uri,board.uri);
  assert.deepEqual((await read('get_selection')).ids,['A']);
  const apply = (uri, expectedRevision) => client.callTool({name:'apply_operations',arguments:{
    uri,expectedRevision,operations:[{op:'grid',size:48}]
  }});
  assert.equal(JSON.parse((await apply(board.uri,5)).content[0].text).revision,6);
  assert.equal((await apply('file:///another.board.json',5)).isError,true);
  assert.equal((await apply(board.uri,4)).isError,true);
});
