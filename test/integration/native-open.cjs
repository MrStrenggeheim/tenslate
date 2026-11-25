'use strict';
const vscode = require('vscode');

// The external Playwright process owns the window and closes it after testing.
exports.run = async function () {
  const folder = vscode.workspace.workspaceFolders[0].uri;
  await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
  await vscode.commands.executeCommand('vscode.open', vscode.Uri.joinPath(folder, 'sample.board.json'));
  await vscode.commands.executeCommand('axonquill.connectClaude');
  await new Promise(() => {});
};
