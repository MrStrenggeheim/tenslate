'use strict';
const http = require('node:http');
const fs = require('node:fs/promises');
const {randomUUID,randomBytes} = require('node:crypto');
const path = require('node:path');
const registry = require('./bridge-discovery');

function register(vscode, context) {
  const id = randomUUID();
  const token = randomBytes(32).toString('hex');
  let bridge, starting, disposed = false, updates = Promise.resolve();
  const commands = new Map([
    ['get_board', 'axonquill.getBoard'],
    ['get_selection', 'axonquill.getSelection'],
    ['apply_operations', 'axonquill.applyOperations']
  ]);
  const actions = new Set(['export_svg','get_sequences','get_view','set_view','copy_selection','set_selection','save_board','undo','redo','import_plot','refresh_plot','open_code_reference','create_board','open_board']);
  const guarded = new Set(['apply_operations','set_selection','set_view','save_board','undo','redo','import_plot','refresh_plot','open_code_reference']);
  function folderPath(folder) {
    return ['file','vscode-remote'].includes(folder?.uri.scheme) ? folder.uri.fsPath : undefined;
  }
  async function checkScope(scope, uri) {
    if (!scope) return;
    const root = folderPath(vscode.workspace.getWorkspaceFolder(vscode.Uri.parse(uri)));
    if (!root || await fs.realpath(root) !== scope) {
      throw new Error('Select a board in the registered workspace in VS Code, then retry.');
    }
  }
  async function handle(request, response) {
    const reply = (status, body) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (disposed || request.method !== 'POST' || request.url !== '/' || request.headers.origin ||
        request.headers.authorization !== 'Bearer ' + token || !vscode.workspace.isTrusted) {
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
      const {tool, args, scope} = JSON.parse(Buffer.concat(chunks).toString());
      if (tool === 'ping') return reply(200,{result:id});
      if (!commands.has(tool) && !actions.has(tool)) return reply(400, {error: 'Unknown board tool.'});
      let input = [];
      if (guarded.has(tool)) {
        const current = await vscode.commands.executeCommand('axonquill.getBoard');
        await checkScope(scope, current.uri);
        if (current.uri !== args.uri) throw new Error('The active board changed. Read it again before applying edits.');
        if (args.expectedDocumentId !== current.documentId) throw new Error('The document was reopened. Read the board again before applying edits.');
        input = [{...args,uri:current.uri,expectedDocumentId:current.documentId}];
      }
      const result = actions.has(tool)
        ? await vscode.commands.executeCommand('axonquill.agentAction',{tool,args,scope})
        : await vscode.commands.executeCommand(commands.get(tool), ...input);
      if (tool !== 'apply_operations') await checkScope(scope,result.uri);
      reply(200, {result});
    } catch (error) {
      reply(400, {error: error.message});
    }
  }
  async function listen() {
    await registry.privateDir(registry.runtimeDir());
    if (disposed) throw new Error('Axonquill is closing.');
    bridge = http.createServer(handle);
    await new Promise((resolve, reject) => {
      bridge.once('error',reject);
      bridge.listen(registry.endpoint(id),resolve);
    });
  }
  function start() {
    if (!starting) starting = listen().catch(error => { starting = undefined; throw error; });
    return starting;
  }
  function refresh() {
    updates = updates.then(async () => {
      const folders = (vscode.workspace.workspaceFolders || []).map(folderPath).filter(Boolean);
      if (disposed || !vscode.workspace.isTrusted || !folders.length) return registry.unadvertise(id);
      const roots = await Promise.all(folders.map(folder => fs.realpath(folder)));
      await start();
      if (!disposed) await registry.advertise(id,token,roots);
    }).catch(error => { if (!disposed) console.warn('Axonquill MCP discovery:', error.message); });
  }
  context.subscriptions.push({dispose() {
    disposed = true;
    bridge?.closeAllConnections();
    bridge?.close();
    updates = updates.then(() => registry.unadvertise(id)).catch(error => console.warn('Axonquill MCP cleanup:',error.message));
  }});
  for (const event of ['onDidChangeWorkspaceFolders','onDidGrantWorkspaceTrust']) {
    if (vscode.workspace[event]) context.subscriptions.push(vscode.workspace[event](refresh));
  }
  refresh();
  context.subscriptions.push(vscode.lm.registerMcpServerDefinitionProvider('axonquill.tools', {
    provideMcpServerDefinitions() {
      if (!vscode.workspace.isTrusted) return [];
      return [new vscode.McpStdioServerDefinition('Axonquill', process.execPath,
        [path.join(context.extensionPath, 'vendor', 'mcp.cjs')], {ELECTRON_RUN_AS_NODE: '1'}, '2')];
    },
    async resolveMcpServerDefinition(definition) {
      if (!vscode.workspace.isTrusted) return undefined;
      await start();
      definition.env = {...definition.env, AXONQUILL_WINDOW:id, AXONQUILL_SESSION:token, AXONQUILL_RUNTIME_DIR:registry.runtimeDir()};
      return definition;
    }
  }));
}
module.exports = {register};
