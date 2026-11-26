'use strict';

const vscode = require('vscode');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {apply, createBoard, validate, extractSelection} = require('./model');
const {sourceFile, pickedSource, readPlotTable, plotSeries, refreshPlot} = require('./host-data');
const {exportSvg} = require('./export-svg');
const {registerClaude, installServer} = require('./claude-setup');

const viewType = 'axonquill.board';
const encode = board => JSON.stringify(board, null, 2) + '\n';

function readBoard(doc) {
  const board = JSON.parse(doc.getText());
  validate(board);
  return board;
}

function sourceRoots(doc) {
  if (!(doc.uri.scheme === 'file' || doc.uri.scheme === 'vscode-remote' && vscode.env.remoteName)) {
    throw new Error('Open the board from disk to use file sources.');
  }
  const directory = vscode.Uri.joinPath(doc.uri, '..');
  const workspace = vscode.workspace.getWorkspaceFolder(doc.uri)?.uri;
  return {directory, workspace};
}

async function pickFile(doc, label, filters) {
  const {directory, workspace} = sourceRoots(doc);
  const [selected] = await vscode.window.showOpenDialog({
    defaultUri:workspace ?? directory, openLabel:label, filters, canSelectMany:false,
  }) ?? [];
  if (!selected) return;
  if (selected.scheme !== directory.scheme || selected.authority !== directory.authority) {
    throw new Error('Choose a source file on the same filesystem as the board.');
  }
  return pickedSource({workspace:workspace?.fsPath,boardDirectory:directory.fsPath}, selected.fsPath);
}

async function pickPlot(doc, plot) {
  const file = await pickFile(doc, 'Import plot data', {'Plot data':['csv','json']});
  if (!file) return;
  const table = await readPlotTable(file.filename);
  const {columns} = table;
  let [x, y] = columns;
  const previousX = columns.find(column => column.name === plot?.xColumn);
  const previousY = columns.find(column => column.name === plot?.yColumn);
  if (previousX && previousY && previousX !== previousY) {
    [x, y] = [previousX, previousY];
  } else if (columns.length > 2) {
    const items = columns.map(column => ({label:column.name, column}));
    x = (await vscode.window.showQuickPick(items, {title:'Choose the horizontal axis', ignoreFocusOut:true}))?.column;
    if (!x) return;
    y = (await vscode.window.showQuickPick(items.filter(item => item.column !== x), {title:'Choose the vertical axis', ignoreFocusOut:true}))?.column;
    if (!y) return;
  }
  return {...file.source, xLabel:plot?.xLabel ?? x.name, yLabel:plot?.yLabel ?? y.name,
    ...plotSeries(table,x.name,y.name)};
}

async function pickCode(doc) {
  const file = await pickFile(doc, 'Link source file');
  if (!file) return;
  const symbol = await vscode.window.showInputBox({title:'Link source file', prompt:'Symbol name (optional)', ignoreFocusOut:true});
  if (symbol === undefined) return;
  return {...file.source, label:symbol.trim() || path.basename(file.source.path), symbol:symbol.trim()};
}

async function showSource(doc, node, filename) {
  const uri = vscode.Uri.file(filename);
  const target = await vscode.workspace.openTextDocument(doc.uri.scheme === 'file' ? uri :
    doc.uri.with({path:uri.path,query:'',fragment:''}));
  let selection;
  if (node.kind === 'code' && node.symbol) {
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
  if (!selection && node.kind === 'code' && node.line) selection = target.lineAt(Math.min(target.lineCount, node.line) - 1).range;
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
    <body>${fragment}<script nonce="${nonce}" src="${asset('vendor/notes.js')}"></script><script nonce="${nonce}" src="${asset('vendor/icons.js')}"></script><script nonce="${nonce}" src="${asset('notation.js')}"></script><script nonce="${nonce}" src="${asset('geometry.js')}"></script><script nonce="${nonce}" src="${asset('circuit.js')}"></script><script nonce="${nonce}" src="${asset('circuit-editor.js')}"></script><script nonce="${nonce}" src="${asset('editor.js')}"></script></body></html>`;
}

function activate(context) {
  const claude = registerClaude(vscode,context);
  function sourceGrant(doc, filename) {
    const key = JSON.stringify([doc.uri.toString(),filename]);
    return 'sourceGrant:' + crypto.createHash('sha256').update(key).digest('hex');
  }
  function resolveSource(doc, node) {
    const {directory, workspace} = sourceRoots(doc);
    return sourceFile({workspace:workspace?.fsPath,boardDirectory:directory.fsPath,
      isApproved:filename => context.globalState.get(sourceGrant(doc,filename)) === true}, node);
  }
  async function openSource(doc, id, kind) {
    const node = readBoard(doc).nodes.find(node => node.id === id && node.kind === kind);
    if (!node) throw new Error(kind === 'code' ? 'Select a code reference first.' : 'Select a plot first.');
    await showSource(doc,node,await resolveSource(doc,node));
  }
  async function reloadPlot(doc, plot, xColumn, yColumn) {
    return refreshPlot(await resolveSource(doc,plot),plot,xColumn,yColumn);
  }
  const documentIds = new WeakMap();
  function documentId(doc) {
    if (!documentIds.has(doc)) documentIds.set(doc, crypto.randomUUID());
    return documentIds.get(doc);
  }
  const sessions = new Set();
  const pending = new Map();
  const jsonDrafts = new WeakSet();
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

  async function saveBoard(doc, verifyClean = false) {
    if (doc.isClosed) return false;
    let message = 'Could not save ' + path.basename(doc.uri.path) + '. Changes are still in the editor.';
    try {
      if (doc.isDirty) {
        if (await doc.save()) return true;
      } else if (!verifyClean) {
        return true;
      } else {
        const version = doc.version;
        const text = doc.getText();
        const readSaved = async () => Buffer.from(await vscode.workspace.fs.readFile(doc.uri)).toString('utf8').replace(/^\uFEFF/,'');
        if (await readSaved() === text) return true;
        if (doc.version !== version) return false;
        const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
        // Native Save forces an actual save even when undo/redo leaves the model marked clean.
        if (input instanceof vscode.TabInputCustom && input.viewType === viewType &&
            input.uri.toString() === doc.uri.toString()) {
          await vscode.commands.executeCommand('workbench.action.files.save');
          if (await readSaved() === doc.getText()) return true;
        }
      }
    } catch (error) {
      message += ' ' + error.message;
    }
    void vscode.window.showWarningMessage(message, 'Retry save').then(choice => {
      if (choice === 'Retry save' && !jsonDrafts.has(doc)) return saveBoard(doc,verifyClean);
    });
    return false;
  }

  function requireCanvasEdit(doc) {
    if (doc.isDirty && jsonDrafts.has(doc)) {
      throw new Error('Save or discard the edits in the board’s JSON tab before changing the canvas.');
    }
  }

  function requireRevision(doc, revision, expectedDocumentId) {
    if (doc.isClosed || doc.version !== revision || (expectedDocumentId !== undefined && expectedDocumentId !== documentId(doc))) {
      throw new Error('The board changed. Review its current state and retry.');
    }
    requireCanvasEdit(doc);
  }

  function applyOperations(doc, revision, operations, expectedDocumentId, pickedFile) {
    const key = doc.uri.toString();
    const next = (pending.get(key) || Promise.resolve()).then(async () => {
      requireRevision(doc,revision,expectedDocumentId);
      const board = apply(readBoard(doc), operations);
      if (pickedFile?.pathBase === 'absolute') {
        await context.globalState.update(sourceGrant(doc,pickedFile.path),true);
        requireRevision(doc,revision,expectedDocumentId);
      }
      const edit = new vscode.WorkspaceEdit();
      edit.replace(doc.uri, new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length)), encode(board));
      if (!await vscode.workspace.applyEdit(edit)) throw new Error('VS Code could not apply the edit. Reopen the board and retry.');
      const result = {uri:key, documentId:documentId(doc), revision:doc.version, board};
      const saved = await saveBoard(doc);
      return {...result,saved};
    });
    const settled = next.catch(() => {});
    pending.set(key, settled);
    settled.then(() => { if (pending.get(key) === settled) pending.delete(key); });
    return next;
  }

  context.subscriptions.push(vscode.workspace.onDidChangeTextDocument(event => {
    const doc = event.document;
    if (!event.contentChanges.length || !doc.uri.path.endsWith('.board.json')) return;
    if (vscode.window.activeTextEditor?.document === doc && !pending.has(doc.uri.toString())) {
      jsonDrafts.add(doc);
      return;
    }
    if (![...sessions].some(session => session.doc === doc && (session.panel.active || event.reason !== undefined))) return;
    // Undoing a WorkspaceEdit can arrive without a reason, so track changes to the active board.
    const version = doc.version;
    setTimeout(() => {
      if (doc.version !== version || jsonDrafts.has(doc) || pending.has(doc.uri.toString())) return;
      try { readBoard(doc); } catch { return; }
      void saveBoard(doc,true);
    }, 120);
  }));
  context.subscriptions.push(vscode.workspace.onDidSaveTextDocument(doc => { jsonDrafts.delete(doc); }));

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
    const key = doc.uri.toString();
    while (pending.has(key)) await pending.get(key);
    const existing = vscode.window.tabGroups.all.find(group => group.tabs.some(tab =>
      tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === key
    ));
    if (existing) {
      await vscode.window.showTextDocument(doc, existing.viewColumn);
      return;
    }
    await saveBoard(doc);
    if (doc.isClosed || doc.isDirty) {
      throw new Error('The board could not be saved. Your changes are still in the editor. Save the board before opening JSON.');
    }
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
      const session = {doc,panel,ids:[],viewRequests:new Map()};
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
              case 'agentViewResult': session.viewRequests.get(msg.requestId)?.(msg.view); break;
              case 'selection': {
                const ids = new Set(Array.isArray(msg.ids) ? msg.ids : []);
                session.ids = readBoard(doc).nodes.filter(node => ids.has(node.id)).map(node => node.id);
                session.index = msg.index;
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
                requireCanvasEdit(doc);
                if (panel.active) await vscode.commands.executeCommand(msg.type);
                break;
              case 'openCode': await openSource(doc,msg.id,'code'); break;
              case 'openPlotSource': await openSource(doc,msg.id,'plot'); break;
              case 'editJson': await openJson(doc); break;
              case 'exportSvg': {
                const target=await saveSvg(doc);
                if(target) await panel.webview.postMessage({type:'notice',message:'Exported '+path.basename(target.path)+'.'});
                break;
              }
              case 'importPlot': case 'addCode': {
                const revision = msg.revision ?? doc.version;
                requireRevision(doc,revision);
                const kind = msg.type === 'importPlot' ? 'plot' : 'code';
                const fields = kind === 'plot' ? await pickPlot(doc) : await pickCode(doc);
                if (fields) {
                  const label = fields.label ?? path.basename(fields.path);
                  await applyOperations(doc,revision,[{op:'add',kind,x:msg.x ?? 2,y:msg.y ?? 2,...fields,label}],undefined,fields);
                }
                break;
              }
              case 'pickSource': {
                requireRevision(doc,msg.revision);
                const node = readBoard(doc).nodes.find(node => node.id === msg.id);
                if (!node || !['code','plot'].includes(node.kind)) throw new Error('Select a code reference or plot first.');
                const fields = node.kind === 'plot' ? await pickPlot(doc,node) : (await pickFile(doc,'Link source file'))?.source;
                const result = fields && await applyOperations(doc,msg.revision,
                  [{op:'update',id:node.id,changes:fields}],undefined,fields);
                if (!result || result.revision === msg.revision) await pushState(session);
                break;
              }
              case 'refreshPlot': {
                requireRevision(doc,msg.revision);
                const plot = readBoard(doc).nodes.find(node => node.id === msg.id && node.kind === 'plot');
                if (!plot) throw new Error('Select a plot to refresh.');
                const changes = await reloadPlot(doc,plot);
                const result = await applyOperations(doc,msg.revision,[{op:'update',id:plot.id,changes}]);
                if (result.revision === msg.revision) await pushState(session);
                await panel.webview.postMessage({type:'notice',message:'Plot refreshed from ' + plot.path + '.'});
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

  async function boardFolder() {
    const current = sessionFor()?.doc.uri ?? vscode.window.activeTextEditor?.document.uri;
    const folder = (current && vscode.workspace.getWorkspaceFolder(current)?.uri) ?? vscode.workspace.workspaceFolders?.[0]?.uri;
    let destination = folder;
    if (folder) {
      const boards = vscode.Uri.joinPath(folder,'boards');
      try {
        if ((await vscode.workspace.fs.stat(boards)).type & vscode.FileType.Directory) destination = boards;
      } catch (error) {
        if (!(error instanceof vscode.FileSystemError) || error.code !== 'FileNotFound') throw error;
      }
    }
    return destination;
  }
  async function openBoard(uri) {
    if (!uri) {
      [uri] = await vscode.window.showOpenDialog({
        title:'Open a scientific board',
        defaultUri:await boardFolder(),
        filters:{'Axonquill board':['board.json']},
        canSelectMany:false,
        openLabel:'Open board',
      }) ?? [];
    }
    if (!uri) return;
    if (!(uri instanceof vscode.Uri) || !uri.path.endsWith('.board.json')) {
      throw new Error('Choose an existing .board.json file.');
    }
    await vscode.commands.executeCommand('vscode.openWith',uri,viewType);
    return uri;
  }
  async function createFile(board, filename) {
    const destination = await boardFolder();
    const target = await vscode.window.showSaveDialog({title:'Create a scientific board',
      defaultUri:destination && vscode.Uri.joinPath(destination,filename), filters:{'JSON file':['json']}});
    if (!target) return;
    const uri = target.path.endsWith('.board.json') ? target : target.with({path:target.path.replace(/\.json$/i,'') + '.board.json'});
    let overwrite = uri === target;
    if (!overwrite) {
      let exists;
      try {
        await vscode.workspace.fs.stat(uri);
        exists = true;
      } catch (error) {
        if (error.code !== 'FileNotFound') throw error;
      }
      if (exists) {
        const confirmed = await vscode.window.showWarningMessage(
          `Replace "${path.posix.basename(uri.path)}"?`, {modal:true}, 'Replace',
        );
        if (confirmed !== 'Replace') return;
        overwrite = true;
      }
    }
    const key = uri.toString();
    while (pending.has(key)) await pending.get(key);
    if (vscode.workspace.textDocuments.some(doc => doc.uri.toString() === key && doc.isDirty)) {
      throw new Error('Save or discard the open board’s edits before replacing it.');
    }
    const edit = new vscode.WorkspaceEdit();
    edit.createFile(uri,{overwrite,contents:Buffer.from(encode(board))});
    if (!await vscode.workspace.applyEdit(edit)) {
      throw new Error('VS Code could not write the board. Check the destination and try again.');
    }
    return openBoard(uri);
  }
  async function getBoard(uri) {
    const doc = await documentFor(uri);
    return {uri:doc.uri.toString(),documentId:documentId(doc),revision:doc.version,board:readBoard(doc)};
  }
  async function getSelection(uri) {
    const state = await getBoard(uri);
    const ids = sessionFor(uri)?.ids || [];
    const index = state.board.indices.find(i=>i.id===sessionFor(uri)?.index);
    const occurrences = index ? state.board.nodes.flatMap(n=>(n.axes||[]).filter(a=>a.index===index.id).map(a=>({node:n.id,axis:a.id,side:a.side}))) : [];
    return {uri:state.uri,documentId:state.documentId,revision:state.revision,ids:[...ids],nodes:state.board.nodes.filter(n => ids.includes(n.id)),index:index??null,occurrences};
  }
  const commands = {newBoard:() => createFile(createBoard(),'Untitled.board.json'),openBoard,getBoard,getSelection,
    agentAction:require('./agent-host').agentActions(vscode,{getBoard,getSelection,sessionFor,applyOperations,requireCanvasEdit,
      resolveSource,reloadPlot,openCode:(doc,id) => openSource(doc,id,'code'),viewType,encode}),
    connectClaude:claude.connect,
    openExample:async () => {
      const board = JSON.parse(await fs.readFile(path.join(context.extensionPath,'examples','contraction.board.json'),'utf8'));
      validate(board);
      for (const node of board.nodes) if (node.kind === 'plot') node.path = '';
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
