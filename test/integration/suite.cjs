'use strict';

const assert = require('node:assert/strict');
const vscode = require('vscode');
const {createBoard} = require('../../model');
const fs = require('node:fs/promises');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function eventually(check, message) {
  for (let attempt=0; attempt<100; attempt++) {
    if (await check()) return;
    await sleep(100);
  }
  throw new Error(message);
}

exports.run = async function () {
  const run = vscode.commands.executeCommand;
  const root = vscode.workspace.workspaceFolders[0].uri;
  const uri = vscode.Uri.joinPath(root, 'session.board.json');
  await fs.writeFile(uri.fsPath, JSON.stringify(createBoard()));
  const doc = await vscode.workspace.openTextDocument(uri);
  await run('vscode.open', uri);
  await eventually(async () => {
    try { return (await run('axonquill.getBoard')).uri === uri.toString(); }
    catch { return false; }
  }, 'Custom editor did not open.');
  const initial = await run('axonquill.getBoard', uri);
  const transaction = operations => ({uri:uri.toString(),expectedRevision:doc.version,operations});
  const batch = transaction([{op:'template',template:'mps',x:1,y:1},{op:'add',kind:'equation',text:'H\\psi=E\\psi',x:3,y:8}]);
  const [first, competing] = await Promise.allSettled([run('axonquill.applyOperations', batch),run('axonquill.applyOperations', batch)]);
  assert.equal(first.status,'fulfilled');
  assert.equal(competing.status,'rejected');
  const board = first.value.board;
  assert(board.nodes.some(n => n.kind === 'equation'));
  assert(doc.isDirty);
  const revision = doc.version;
  await assert.rejects(run('axonquill.applyOperations',transaction([{op:'grid',size:48},{op:'delete',ids:['missing']}])));
  assert.equal(doc.version,revision);
  await run('undo');
  await eventually(() => JSON.parse(doc.getText()).nodes.length === initial.board.nodes.length,'Undo did not restore the document.');
  await run('redo');
  await eventually(() => JSON.parse(doc.getText()).nodes.length === board.nodes.length,'Redo did not restore the transaction.');
  assert(await doc.save());
  const saved = JSON.parse(await fs.readFile(uri.fsPath,'utf8'));
  assert.deepEqual(saved, board);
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
  console.log('Axonquill extension host passed: custom editor, transactions, concurrency, undo/redo, external edits, save/reopen, selection.');
};
