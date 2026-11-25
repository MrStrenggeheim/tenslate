'use strict';

const vscode = require('vscode');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {apply, createBoard, validate, extractSelection} = require('./model');
const {workspaceFile, plotTable} = require('./host-data');
const {exportSvg} = require('./export-svg');
const {connectClaude, installServer} = require('./claude-setup');

const viewType = 'axonquill.board';
const encode = board => JSON.stringify(board, null, 2) + '\n';

function readBoard(doc) {
  const board = JSON.parse(doc.getText());
  validate(board);
  return board;
}

function rootFor(doc) {
  const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
  if (!folder || !(folder.uri.scheme === 'file' || folder.uri.scheme === 'vscode-remote' && vscode.env.remoteName)) {
    throw new Error('Open the project folder in VS Code to use local file references.');
  }
  return folder.uri;
}

async function pickFile(doc, label, filters) {
  const root = rootFor(doc);
  const files = await vscode.window.showOpenDialog({
    defaultUri:root, openLabel:label, filters, canSelectMany:false,
  });
  if (!files?.length) return;
  if (files[0].scheme !== root.scheme || files[0].authority !== root.authority) throw new Error('Choose a file in the same workspace.');
  const relative = path.relative(root.fsPath, files[0].fsPath).split(path.sep).join('/');
  const filename = await workspaceFile(root.fsPath, relative);
  return {relative, filename};
}

async function pickPlot(doc) {
  const file = await pickFile(doc, 'Import plot data', {'Plot data':['csv','json']});
  if (!file) return;
  if ((await fs.stat(file.filename)).size > 4 * 1024 * 1024) throw new Error('Choose a data file smaller than 4 MiB.');
  const {rows, columns} = plotTable(file.filename, await fs.readFile(file.filename, 'utf8'));
  let [x, y] = columns;
  if (columns.length > 2) {
    const items = columns.map(column => ({label:column.name, column}));
    x = (await vscode.window.showQuickPick(items, {title:'Choose the horizontal axis', ignoreFocusOut:true}))?.column;
    if (!x) return;
    y = (await vscode.window.showQuickPick(items.filter(item => item.column !== x), {title:'Choose the vertical axis', ignoreFocusOut:true}))?.column;
    if (!y) return;
  }
  return {kind:'plot', path:file.relative, label:path.basename(file.relative), xLabel:x.name, yLabel:y.name,
    points:rows.map(row => [Number(row[x.index]), Number(row[y.index])])};
}

async function pickCode(doc) {
  const file = await pickFile(doc, 'Link source file');
  if (!file) return;
  const symbol = await vscode.window.showInputBox({title:'Link source file', prompt:'Symbol name (optional)', ignoreFocusOut:true});
  if (symbol === undefined) return;
  return {kind:'code', label:symbol.trim() || path.basename(file.relative), path:file.relative, symbol:symbol.trim()};
}

async function openCode(doc, id) {
  const node = readBoard(doc).nodes.find(n => n.id === id && n.kind === 'code');
  if (!node) throw new Error('Select a code reference first.');
  const root = rootFor(doc);
  const relative = node.path.replace(/\\/g,'/');
  await workspaceFile(root.fsPath, relative);
  const target = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(root,...relative.split('/')));
  let selection;
  if (node.symbol) {
    const symbols = await vscode.commands.executeCommand('vscode.executeDocumentSymbolProvider', target.uri) || [];
    const matches = [];
    function visit(items) {
      for (const symbol of items) {
        if (symbol.name === node.symbol) matches.push(symbol.selectionRange || symbol.location.range);
        if (symbol.children) visit(symbol.children);
      }
    }
    visit(symbols);
    if (matches.length > 1) {
      selection = (await vscode.window.showQuickPick(matches.map(range => ({range,label:node.symbol,description:'Line ' + (range.start.line + 1)})),
        {title:'Choose symbol location'}))?.range;
      if (!selection) return;
    } else if (matches.length) selection = matches[0];
    else vscode.window.showInformationMessage('Opened ' + node.path + '. VS Code could not resolve the symbol ' + node.symbol + '.');
  }
  if (!selection && node.line) selection = target.lineAt(Math.min(target.lineCount, node.line) - 1).range;
  await vscode.window.showTextDocument(target, {viewColumn:vscode.ViewColumn.Beside, selection, preview:true});
}

async function webviewHtml(context, view) {
  const media = vscode.Uri.joinPath(context.extensionUri, 'media');
  const asset = name => view.asWebviewUri(vscode.Uri.joinPath(media, ...name.split('/'))).toString();
  const nonce = crypto.randomBytes(24).toString('base64');
  const fragment = await fs.readFile(path.join(context.extensionPath, 'media/editor.html'), 'utf8');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${view.cspSource} data:; font-src ${view.cspSource}; style-src ${view.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'">
    <link rel="stylesheet" href="${asset('vendor/katex/katex.min.css')}"><link rel="stylesheet" href="${asset('editor.css')}"><title>Axonquill</title></head>
    <body>${fragment}<script nonce="${nonce}" src="${asset('vendor/notes.js')}"></script><script nonce="${nonce}" src="${asset('vendor/icons.js')}"></script><script nonce="${nonce}" src="${asset('notation.js')}"></script><script nonce="${nonce}" src="${asset('geometry.js')}"></script><script nonce="${nonce}" src="${asset('editor.js')}"></script></body></html>`;
}

function activate(context) {
  const documentIds = new WeakMap();
  function documentId(doc) {
    if (!documentIds.has(doc)) documentIds.set(doc, crypto.randomUUID());
    return documentIds.get(doc);
  }
  const sessions = new Set();
  const pending = new Map();
  let last;

  function sessionFor(uri) {
    if (!uri) return [...sessions].find(s => s.panel.active) || last;
    return [...sessions].find(s => s.doc.uri.toString() === uri.toString());
  }

  async function documentFor(uri) {
    const active = sessionFor(uri);
    if (active) return active.doc;
    if (!uri) throw new Error('Open an Axonquill board first.');
    const target = typeof uri === 'string' ? vscode.Uri.parse(uri, true) : uri;
    if (!target.path.endsWith('.board.json')) throw new Error('Choose a .board.json document.');
    return vscode.workspace.openTextDocument(target);
  }

  function applyOperations(doc, revision, operations, expectedDocumentId) {
    const key = doc.uri.toString();
    const next = (pending.get(key) || Promise.resolve()).then(async () => {
      if (doc.isClosed || doc.version !== revision || (expectedDocumentId !== undefined && expectedDocumentId !== documentId(doc))) {
        throw new Error('The board changed. Review its current state and retry.');
      }
      const board = apply(readBoard(doc), operations);
      const edit = new vscode.WorkspaceEdit();
      edit.replace(doc.uri, new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length)), encode(board));
      if (!await vscode.workspace.applyEdit(edit)) throw new Error('VS Code could not apply the edit. Reopen the board and retry.');
      return {uri:key, documentId:documentId(doc), revision:doc.version, board};
    });
    const settled = next.catch(() => {});
    pending.set(key, settled);
    settled.then(() => { if (pending.get(key) === settled) pending.delete(key); });
    return next;
  }

  function pushState(session) {
    const {doc, panel} = session;
    try {
      const board = readBoard(doc);
      session.ids = session.ids.filter(id => board.nodes.some(node => node.id === id));
      return panel.webview.postMessage({type:'state', board, revision:doc.version, filename:path.basename(doc.uri.path)});
    } catch (error) {
      session.ids = [];
      return panel.webview.postMessage({type:'error', invalid:true, message:'Fix the board JSON to resume editing. ' + error.message});
    }
  }

  async function openJson(doc) {
    await vscode.commands.executeCommand('vscode.openWith', doc.uri, 'default', vscode.ViewColumn.Beside);
  }

  async function saveSvg(doc) {
    const board=readBoard(doc);
    const suggested=doc.uri.with({path:doc.uri.path.replace(/\.board\.json$/i,'.svg')});
    const target=await vscode.window.showSaveDialog({title:'Export board as SVG',defaultUri:suggested,filters:{'SVG image':['svg']}});
    if (!target) return;
    if (!target.path.toLowerCase().endsWith('.svg')) throw new Error('Use the .svg extension for the exported image.');
    await vscode.workspace.fs.writeFile(target,Buffer.from(exportSvg(board,path.basename(doc.uri.path))));
    return target;
  }

  const provider = {
    async resolveCustomTextEditor(doc, panel) {
      let clipboardQueue = Promise.resolve();
      async function editClipboard(msg) {
        if (!panel.active || doc.isClosed || doc.version !== msg.revision) {
          throw new Error('The board changed. Select the objects and retry.');
        }
        const board = readBoard(doc);
        if (msg.type === 'paste') {
          let payload;
          const contents = await vscode.env.clipboard.readText();
          try { payload = JSON.parse(contents); } catch { /* Ordinary text can stay on the clipboard. */ }
          if (payload?.type !== 'axonquill.selection' || payload.version !== 1) {
            throw new Error('Copy one or more Axonquill objects before pasting onto the canvas.');
          }
          const next = await applyOperations(doc,msg.revision,[{op:'paste',fragment:payload.board}]);
          const existing = new Set(board.nodes.map(n => n.id));
          const ids = next.board.nodes.filter(n => !existing.has(n.id)).map(n => n.id);
          await pushState(session);
          await panel.webview.postMessage({type:'pasted',ids});
          return;
        }
        const fragment = extractSelection(board,msg.ids);
        const payload = JSON.stringify({type:'axonquill.selection',version:1,board:fragment});
        await vscode.env.clipboard.writeText(payload);
        if (msg.type === 'cut') await applyOperations(doc,msg.revision,[{op:'delete',ids:msg.ids}]);
        const count = fragment.nodes.length;
        await panel.webview.postMessage({type:'notice',message:(msg.type==='cut'?'Cut ':'Copied ')+count+
          (count===1?' object.':' objects.')});
      }
      const session = {doc,panel,ids:[]};
      sessions.add(session);
      last = session;
      panel.webview.options = {enableScripts:true, localResourceRoots:[vscode.Uri.joinPath(context.extensionUri,'media')]};
      const listeners = [
        vscode.workspace.onDidChangeTextDocument(event => { if (event.document === doc) pushState(session); }),
        panel.onDidChangeViewState(() => { if (panel.active) last = session; }),
        panel.webview.onDidReceiveMessage(async msg => {
          try {
            if (!msg || typeof msg !== 'object') return;
            switch (msg.type) {
              case 'ready': await pushState(session); break;
              case 'selection': {
                const ids = new Set(Array.isArray(msg.ids) ? msg.ids : []);
                session.ids = readBoard(doc).nodes.filter(node => ids.has(node.id)).map(node => node.id);
                break;
              }
              case 'apply': await applyOperations(doc,msg.revision,msg.operations); break;
              case 'copy': case 'cut': case 'paste': {
                const task = clipboardQueue.then(() => editClipboard(msg));
                clipboardQueue = task.catch(() => {});
                await task;
                break;
              }
              case 'save': await doc.save(); break;
              case 'undo': case 'redo':
                if (panel.active) await vscode.commands.executeCommand(msg.type);
                break;
              case 'openCode': await openCode(doc,msg.id); break;
              case 'editJson': await openJson(doc); break;
              case 'exportSvg': {
                const target=await saveSvg(doc);
                if(target) await panel.webview.postMessage({type:'notice',message:'Exported '+path.basename(target.path)+'.'});
                break;
              }
              case 'importPlot': case 'addCode': {
                const revision = msg.revision ?? doc.version;
                const fields = msg.type === 'importPlot' ? await pickPlot(doc) : await pickCode(doc);
                if (fields) await applyOperations(doc,revision,[{op:'add',x:msg.x ?? 2,y:msg.y ?? 2,...fields}]);
                break;
              }
            }
          } catch (error) {
            await pushState(session);
            await panel.webview.postMessage({type:'error',message:error.message});
          }
        }),
      ];
      panel.onDidDispose(() => {
        sessions.delete(session);
        if (last === session) last = [...sessions].at(-1);
        listeners.forEach(d => d.dispose());
      });
      panel.webview.html = await webviewHtml(context,panel.webview);
    }
  };

  async function createFile(board, filename) {
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
    const target = await vscode.window.showSaveDialog({title:'Create a scientific board',
      defaultUri:folder && vscode.Uri.joinPath(folder,filename), filters:{'Axonquill board':['board.json']}});
    if (!target) return;
    const uri = target.path.endsWith('.board.json') ? target : target.with({path:target.path.replace(/\.json$/i,'') + '.board.json'});
    const edit = new vscode.WorkspaceEdit();
    edit.createFile(uri,{overwrite:false,contents:Buffer.from(encode(board))});
    if (!await vscode.workspace.applyEdit(edit)) throw new Error('Choose an unused filename for the new board.');
    await vscode.commands.executeCommand('vscode.openWith',uri,viewType);
    return uri;
  }
  async function getBoard(uri) {
    const doc = await documentFor(uri);
    return {uri:doc.uri.toString(),documentId:documentId(doc),revision:doc.version,board:readBoard(doc)};
  }
  async function getSelection(uri) {
    const state = await getBoard(uri);
    const ids = sessionFor(uri)?.ids || [];
    return {uri:state.uri,documentId:state.documentId,revision:state.revision,ids:[...ids],nodes:state.board.nodes.filter(n => ids.includes(n.id))};
  }
  const commands = {newBoard:() => createFile(createBoard(),'Untitled.board.json'),getBoard,getSelection,
    connectClaude:() => connectClaude(vscode, context),
    openExample:async () => {
      const board = JSON.parse(await fs.readFile(path.join(context.extensionPath,'examples','contraction.board.json'),'utf8'));
      validate(board);
      return createFile(board,'Contraction.board.json');
    },
    applyOperations:async args => {
      if (!args || !Array.isArray(args.operations) || !Number.isInteger(args.expectedRevision)) {
        throw new Error('Supply {uri, expectedRevision, operations}. Read the current revision with axonquill.getBoard.');
      }
      return applyOperations(await documentFor(args.uri), args.expectedRevision, args.operations, args.expectedDocumentId);
    },
    openJson:async uri => openJson(await documentFor(uri)),
    exportSvg:async uri => saveSvg(await documentFor(uri))};
  context.subscriptions.push(vscode.window.registerCustomEditorProvider(viewType,provider,{supportsMultipleEditorsPerDocument:true}));
  for (const [id, command] of Object.entries(commands)) {
    context.subscriptions.push(vscode.commands.registerCommand('axonquill.' + id,command));
  }
  require('./agent-tools').register(vscode, context);
  if (context.globalState.get('nativeServerInstalled')) {
    installServer(context).catch(error => vscode.window.showWarningMessage('Could not update the native MCP server: ' + error.message));
  }
  return commands;
}

module.exports = {activate};
