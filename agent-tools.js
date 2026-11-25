'use strict';
const http = require('node:http');
const { randomBytes } = require('node:crypto');
const path = require('node:path');

// Only the child launched by the MCP provider receives this session's capability.
function register(vscode, context) {
  const secret = randomBytes(32).toString('hex');
  let bridge;
  let starting;
  const commands = new Map([
    ['get_board', 'axonquill.getBoard'],
    ['get_selection', 'axonquill.getSelection'],
    ['apply_operations', 'axonquill.applyOperations']
  ]);
  async function handle(request, response) {
    const reply = (status, body) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (request.method !== 'POST' || request.url !== '/' || request.headers.origin ||
        request.headers.authorization !== 'Bearer ' + secret || !vscode.workspace.isTrusted) {
      return reply(403, {error: 'Access denied.'});
    }
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 1024 * 1024) return reply(413, {error: 'Use a smaller operation batch.'});
        chunks.push(chunk);
      }
      const {tool, args} = JSON.parse(Buffer.concat(chunks).toString());
      if (!commands.has(tool)) return reply(400, {error: 'Unknown board tool.'});
      let input = [];
      if (tool === 'apply_operations') {
        const current = await vscode.commands.executeCommand('axonquill.getBoard');
        if (current.uri !== args.uri) throw new Error('The active board changed. Read it again before applying edits.');
        input = [{uri: current.uri, expectedRevision: args.expectedRevision, operations: args.operations}];
      }
      const result = await vscode.commands.executeCommand(commands.get(tool), ...input);
      reply(200, {result});
    } catch (error) {
      reply(400, {error: error.message});
    }
  }
  context.subscriptions.push({dispose() { bridge?.closeAllConnections(); bridge?.close(); }});
  context.subscriptions.push(vscode.lm.registerMcpServerDefinitionProvider('axonquill.tools', {
    provideMcpServerDefinitions() {
      if (!vscode.workspace.isTrusted) return [];
      return [new vscode.McpStdioServerDefinition('Axonquill', process.execPath,
        [path.join(context.extensionPath, 'vendor', 'mcp.cjs')], {ELECTRON_RUN_AS_NODE: '1'}, '1')];
    },
    async resolveMcpServerDefinition(definition) {
      if (!vscode.workspace.isTrusted) return undefined;
      if (!starting) {
        bridge = http.createServer(handle);
        starting = new Promise((resolve, reject) => {
          bridge.once('error', reject);
          bridge.listen(0, '127.0.0.1', resolve);
        }).catch(error => { starting = undefined; throw error; });
      }
      await starting;
      definition.env = {...definition.env, AXONQUILL_PORT: String(bridge.address().port), AXONQUILL_SESSION: secret};
      return definition;
    }
  }));
}
module.exports = {register};
