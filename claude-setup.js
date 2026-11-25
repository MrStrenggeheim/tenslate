'use strict';

const {execFile} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {promisify} = require('node:util');

const run = promisify(execFile);

// Claude's local registration outlives an extension's versioned installation path.
async function installServer(context) {
  const dir = context.globalStorageUri.fsPath;
  const destination = path.join(dir, 'mcp.cjs');
  const contents = await fs.readFile(path.join(context.extensionPath, 'vendor', 'mcp.cjs'));
  await fs.mkdir(dir, {recursive: true});
  try {
    if ((await fs.readFile(destination)).equals(contents)) return destination;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const temporary = path.join(dir, randomUUID() + '.tmp');
  try {
    await fs.writeFile(temporary, contents, {flag: 'wx', mode: 0o600});
    await fs.rename(temporary, destination);
  } finally {
    await fs.rm(temporary, {force: true});
  }
  return destination;
}

function commandLine(args) {
  const quote = process.platform === 'win32'
    ? value => "'" + value.replaceAll("'", "''") + "'"
    : value => "'" + value.replaceAll("'", "'\\''") + "'";
  return 'claude ' + args.map(quote).join(' ');
}

async function connectClaude(vscode, context) {
  if (!vscode.workspace.isTrusted) throw new Error('Trust this workspace before connecting Claude Code.');
  const folders = (vscode.workspace.workspaceFolders || []).filter(({uri}) =>
    uri.scheme === 'file' || (uri.scheme === 'vscode-remote' && vscode.env.remoteName));
  if (!folders.length) throw new Error('Open the research project folder in VS Code first.');
  const folder = folders.length === 1 ? folders[0] : (await vscode.window.showQuickPick(
    folders.map(f => ({label: f.name, description: f.uri.fsPath, folder: f})),
    {title: 'Choose the folder where you run Claude Code'}
  ))?.folder;
  if (!folder) return;
  const cwd = folder.uri.fsPath;
  const entry = await installServer(context);
  await context.globalState.update('nativeServerInstalled', true);
  const args = ['mcp', 'add', '--scope', 'local', 'axonquill', '--', 'node', entry, '--workspace', cwd];
  try {
    await run('claude', args, {cwd, timeout: 30000, windowsHide: true});
  } catch (error) {
    if (error.stderr?.includes('already exists in local config')) {
      vscode.window.showInformationMessage('Claude Code already has an axonquill entry for this project. Check /mcp in a new session. To replace an older registration, run “claude mcp remove --scope local axonquill” in this folder and connect again.');
      return;
    }
    const message = error.code === 'ENOENT'
      ? 'VS Code could not find the Claude Code CLI. Run the setup command in your project terminal.'
      : 'Claude Code could not register Axonquill. ' + (error.stderr?.trim() || error.message);
    if (await vscode.window.showWarningMessage(message, 'Copy setup command') === 'Copy setup command') {
      await vscode.env.clipboard.writeText(commandLine(args));
    }
    return;
  }
  vscode.window.showInformationMessage('Axonquill connected for ' + folder.name +
    '. Start a new Claude Code session in that folder and check /mcp.');
  return entry;
}

module.exports = {connectClaude, installServer};
