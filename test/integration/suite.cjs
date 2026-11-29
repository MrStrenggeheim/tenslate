'use strict';

const assert = require('node:assert/strict');
const vscode = require('vscode');
const {apply,createBoard} = require('../../model');
const fs = require('node:fs/promises');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function eventually(check, message) {
  for (let attempt=0; attempt<100; attempt++) {
    if (await check()) return;
    await sleep(100);
  }
  throw new Error(message);
}

async function checkStandaloneSources(root, run) {
  const uri = vscode.Uri.joinPath(root,'..','standalone.board.json');
  const results = vscode.Uri.joinPath(uri,'..','results.csv');
  const code = vscode.Uri.joinPath(uri,'..','source.txt');
  const board = apply(createBoard(),[
    {op:'add',kind:'plot',id:'plot',path:'results.csv',pathBase:'board',
      xLabel:'Elapsed time',yLabel:'Measurement',xColumn:'time',yColumn:'value',points:[[1,2]]},
    {op:'add',kind:'code',id:'code',path:'source.txt',line:2},
    {op:'add',kind:'plot',id:'external',path:results.fsPath,pathBase:'absolute',points:[[7,8]]},
  ]);
  await fs.writeFile(uri.fsPath,JSON.stringify(board));
  await fs.writeFile(code.fsPath,'first\nsecond\n');
  await fs.writeFile(results.fsPath,'time,value\n3,4');
  assert.equal(vscode.workspace.getWorkspaceFolder(uri),undefined);
  await run('axonquill.openBoard',uri);
  await eventually(async () => (await run('axonquill.getBoard')).uri === uri.toString(),'Standalone board did not open.');
  assert.deepEqual((await run('axonquill.getBoard')).board,board);
  const action = async (tool,args) => {
    const state = await run('axonquill.getBoard');
    return run('axonquill.agentAction',{tool,args:{uri:state.uri,expectedRevision:state.revision,
      expectedDocumentId:state.documentId,...args}});
  };
  await assert.rejects(action('refresh_plot',{id:'external'}),/approve access/);
  await assert.rejects(action('import_plot',{path:results.fsPath,pathBase:'absolute'}),/relative source path/);
  const {board: refreshed} = await action('refresh_plot',{id:'plot'});
  assert.deepEqual(refreshed.nodes[0],{...board.nodes[0],points:[[3,4]]});
  assert.deepEqual(JSON.parse(await fs.readFile(uri.fsPath,'utf8')),refreshed);
  const imported = await action('import_plot',{path:'results.csv'});
  assert.deepEqual(imported.board.nodes.at(-1).points,[[3,4]]);
  assert.equal(imported.board.nodes.at(-1).pathBase,'board');
  await action('open_code_reference',{id:'code'});
  await eventually(() => vscode.window.activeTextEditor?.document.uri.toString() === code.toString(),'Source document did not open.');
  assert.equal(vscode.window.activeTextEditor.selection.start.line,1);
}

async function checkCustomBlockPersistence(root, run) {
  const uri = vscode.Uri.joinPath(root,'catalog.board.json');
  const read = async () => JSON.parse(await fs.readFile(uri.fsPath,'utf8'));
  const edit = async operations => {
    const {revision} = await run('axonquill.getBoard',uri);
    return run('axonquill.applyOperations',{uri:uri.toString(),expectedRevision:revision,operations});
  };
  await fs.writeFile(uri.fsPath,JSON.stringify(createBoard()));
  await run('axonquill.openBoard',uri);
  const notation = {id:'boundary',label:'Boundary map',shape:'diamond'};
  await edit([{op:'defineNotation',notation}]);
  assert.deepEqual((await read()).nodes,[]);
  await edit([{op:'updateNotation',id:'boundary',changes:{label:'Boundary operator',shape:'triangle'}}]);
  await run('workbench.action.closeActiveEditor');
  await run('vscode.openWith',uri,'axonquill.board');
  const reopened = await run('axonquill.getBoard',uri);
  assert.deepEqual(reopened.board.notations,[{...notation,label:'Boundary operator',shape:'triangle'}]);
  await edit([{op:'add',kind:'boundary',id:'b',x:3,y:4}]);
  const inUse = await read();
  const remove = [{op:'deleteNotation',id:'boundary'}];
  await assert.rejects(edit(remove),/Remove instances/i);
  assert.deepEqual(await read(),inUse);
  await edit([{op:'delete',ids:['b']}]);
  await edit(remove);
  assert.deepEqual((await read()).notations,[]);
}

exports.run = async function () {
  const run = vscode.commands.executeCommand;
  const root = vscode.workspace.workspaceFolders[0].uri;
  const uri = vscode.Uri.joinPath(root, 'session.board.json');
  const original = JSON.stringify(createBoard());
  await fs.writeFile(uri.fsPath, original);
  const doc = await vscode.workspace.openTextDocument(uri);
  assert.equal((await run('axonquill.openBoard',uri)).toString(),uri.toString());
  await eventually(async () => {
    try { return (await run('axonquill.getBoard')).uri === uri.toString(); }
    catch { return false; }
  }, 'Custom editor did not open.');
  assert.equal(await fs.readFile(uri.fsPath,'utf8'),original);
  const initial = await run('axonquill.getBoard', uri);
  const transaction = operations => ({uri:uri.toString(),expectedRevision:doc.version,operations});
  const batch = transaction([{op:'template',template:'mps',x:1,y:1},{op:'add',kind:'equation',text:'H\\psi=E\\psi',x:3,y:8}]);
  const [first, competing] = await Promise.allSettled([run('axonquill.applyOperations', batch),run('axonquill.applyOperations', batch)]);
  assert.equal(first.status,'fulfilled');
  assert.equal(competing.status,'rejected');
  const board = first.value.board;
  assert(board.nodes.some(n => n.kind === 'equation'));
  assert.equal(doc.isDirty,false);
  assert.deepEqual(JSON.parse(await fs.readFile(uri.fsPath,'utf8')),board);
  const revision = doc.version;
  await assert.rejects(run('axonquill.applyOperations',transaction([{op:'grid',size:48},{op:'delete',ids:['missing']}])));
  assert.equal(doc.version,revision);
  await run('undo');
  await eventually(() => JSON.parse(doc.getText()).nodes.length === initial.board.nodes.length,'Undo did not restore the document.');
  await eventually(async () => JSON.parse(await fs.readFile(uri.fsPath,'utf8')).nodes.length === initial.board.nodes.length,
    'Undo did not autosave.');
  await run('redo');
  await eventually(() => JSON.parse(doc.getText()).nodes.length === board.nodes.length,'Redo did not restore the transaction.');
  await eventually(async () => JSON.parse(await fs.readFile(uri.fsPath,'utf8')).nodes.length === board.nodes.length,
    'Redo did not autosave.');
  const saved = JSON.parse(await fs.readFile(uri.fsPath,'utf8'));
  assert.deepEqual(saved, board);
  const canvasEdit = run('axonquill.applyOperations',transaction([{op:'grid',size:40}]));
  await run('axonquill.openJson',uri);
  await canvasEdit;
  await eventually(() => vscode.window.activeTextEditor?.document === doc,'JSON editor did not open.');
  assert.equal(JSON.parse(await fs.readFile(uri.fsPath,'utf8')).grid,40);
  const editor = vscode.window.activeTextEditor;
  assert(await editor.edit(edit => edit.replace(
    new vscode.Range(doc.positionAt(0),doc.positionAt(doc.getText().length)),
    JSON.stringify({...board,grid:42}),
  )));
  assert(doc.isDirty);
  await run('axonquill.openJson',uri);
  assert.equal(JSON.parse(await fs.readFile(uri.fsPath,'utf8')).grid,40);
  assert.equal(JSON.parse(doc.getText()).grid,42);
  await assert.rejects(run('axonquill.applyOperations',transaction([{op:'grid',size:44}])),/Save or discard/);
  assert.equal(JSON.parse(doc.getText()).grid,42);
  assert.equal(JSON.parse(await fs.readFile(uri.fsPath,'utf8')).grid,40);
  await run('workbench.action.revertAndCloseActiveEditor');
  await eventually(() => JSON.parse(doc.getText()).grid === 40,'Discarding JSON edits also reverted the canvas edit.');
  saved.grid = 48;
  await fs.writeFile(uri.fsPath,JSON.stringify(saved));
  await eventually(() => JSON.parse(doc.getText()).grid === 48,'External edits did not reach the active document.');
  const selection = await run('axonquill.getSelection');
  assert.equal(selection.revision,doc.version);
  await assert.rejects(run('axonquill.applyOperations',batch));
  await run('workbench.action.closeActiveEditor');
  await run('vscode.openWith',uri,'axonquill.board');
  const reopened = await run('axonquill.getBoard',uri);
  assert.deepEqual(reopened.board,saved);
  const ids = reopened.board.nodes.map(node => node.id);
  const arranged = await run('axonquill.applyOperations',{
    uri:uri.toString(), expectedRevision:reopened.revision,
    operations:[{op:'align',ids,axis:'y',anchor:'start'}],
  });
  assert.equal(new Set(arranged.board.nodes.map(node => node.y)).size,1);
  assert.notDeepEqual(arranged.board.nodes,reopened.board.nodes);
  await run('undo');
  await eventually(async () => JSON.stringify(JSON.parse(await fs.readFile(uri.fsPath,'utf8'))) === JSON.stringify(saved),
    'One undo did not restore and save every aligned object.');
  await checkStandaloneSources(root,run);
  await checkCustomBlockPersistence(root,run);
  console.log('Axonquill extension host passed: transactions, undo/redo, save/reopen, selection and standalone sources.');
};
