'use strict';

const {execFile} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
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

// Read only the configuration keys needed to avoid shadowing an existing server.
// Using `claude mcp get` here would launch the user's configured server on startup.
async function config(filename) {
  let text;
  try { text = await fs.readFile(filename, 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
  try { return JSON.parse(text); }
  catch { throw new Error('Invalid Claude configuration in ' + filename); }
}

async function alreadyRegistered(cwd, configFile) {
  const user = await config(configFile);
  if (user?.mcpServers?.axonquill) return true;
  let project = cwd, rootFound = false;
  for (let dir = cwd; ; dir = path.dirname(dir)) {
    if ((await config(path.join(dir,'.mcp.json')))?.mcpServers?.axonquill) return true;
    if (!rootFound) {
      try { await fs.stat(path.join(dir,'.git')); project = dir; rootFound = true; }
      catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
    if (path.dirname(dir) === dir) break;
  }
  const key = project.split(path.sep).join('/');
  return Boolean(user?.projects?.[key]?.mcpServers?.axonquill);
}

async function ensureRegistration(vscode, context, cwd, allowed = () => true) {
  const entry = await installServer(context);
  const userConfig = path.join(process.env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json');
  if (await alreadyRegistered(await fs.realpath(cwd), userConfig)) return {entry, existing:true};
  // Claude scopes these entries to a project. Let the stdio child inherit Claude's
  // working directory so subfolders and nested VS Code roots resolve independently.
  const args = ['mcp','add','axonquill','--scope','local'];
  let node;
  try {
    const {stdout} = await run('node',['-p','process.versions.node + "\\n" + process.execPath'],
      {cwd,timeout:5000,windowsHide:true});
    const [version,executable] = stdout.trim().split(/\r?\n/);
    if (parseInt(version,10)>=22 && executable && path.isAbsolute(executable)) node=executable;
  } catch (e) { if(e.code!=='ENOENT') throw e; }
  if (!node) {
    // Desktop VS Code ships Electron; a remote extension host supplies Node.
    node = process.execPath;
    args.push('--env','ELECTRON_RUN_AS_NODE=1');
  }
  args.push('--',node,entry);
  const name = process.platform === 'win32' ? 'claude.exe' : 'claude';
  const extension = vscode.extensions.getExtension('anthropic.claude-code');
  const candidates = [name, path.join(os.homedir(),'.local','bin',name)];
  if (extension) candidates.push(path.join(extension.extensionPath,'resources','native-binary',name));
  for (const executable of candidates) {
    if (!vscode.workspace.isTrusted || !allowed()) return {};
    try {
      await run(executable,args,{cwd,timeout:15000,windowsHide:true});
      return {entry,existing:false};
    } catch (e) {
      if (e.code === 'ENOENT') continue;
      if (/already exists in local config/i.test(e.stderr || e.stdout)) return {entry,existing:true};
      throw e;
    }
  }
  const error = new Error('VS Code could not find the Claude Code CLI or the Claude Code extension.');
  error.setupArgs = args;
  throw error;
}

function registerClaude(vscode, context, {ensure = ensureRegistration, delays = [15000,60000,300000]} = {}) {
  const done = new Set(), running = new Map();
  const log = vscode.window.createOutputChannel('Axonquill · Claude Code');
  let queue = Promise.resolve(), timer, attempts = 0, disposed = false;
  function folders() {
    return (vscode.workspace.workspaceFolders || []).filter(({uri}) => uri.scheme === 'file' ||
      (uri.scheme === 'vscode-remote' && vscode.env.remoteName));
  }
  function enabled(folder) {
    return !disposed && vscode.workspace.isTrusted && folders().some(f=>f.uri.fsPath===folder.uri.fsPath) &&
      vscode.workspace.getConfiguration('axonquill.claude',folder.uri).get('autoConnect',true);
  }
  function setup(folder, allowed) {
    const cwd = folder.uri.fsPath;
    if (!running.has(cwd)) {
      running.set(cwd,ensure(vscode,context,cwd,allowed).finally(()=>running.delete(cwd)));
    }
    return running.get(cwd);
  }
  async function pass() {
    if (disposed) return;
    const active = folders().filter(enabled);
    for (const cwd of done) if (!active.some(f=>f.uri.fsPath===cwd)) done.delete(cwd);
    let failed = false;
    for (const folder of active) {
      if (done.has(folder.uri.fsPath) || !enabled(folder)) continue;
      try {
        const {entry,existing} = await setup(folder,()=>enabled(folder));
        if (!entry || disposed) continue;
        done.add(folder.uri.fsPath);
        log.appendLine((existing ? 'Existing registration preserved for ' : 'Registered Axonquill for ') + folder.uri.fsPath);
      } catch (e) {
        failed = true;
        if (!disposed) log.appendLine('Setup pending for ' + folder.uri.fsPath + ': ' + e.message);
      }
    }
    if (!disposed && failed) {
      clearTimeout(timer);
      timer = setTimeout(refresh,delays[Math.min(attempts++,delays.length-1)]);
      timer.unref?.();
    } else attempts = 0;
  }
  function refresh() {
    clearTimeout(timer);
    queue = queue.then(pass).catch(e=>{if(!disposed) log.appendLine(e.message);});
    return queue;
  }
  context.subscriptions.push(log,{dispose(){disposed=true;clearTimeout(timer);}},
    vscode.workspace.onDidChangeWorkspaceFolders(refresh),vscode.workspace.onDidGrantWorkspaceTrust(refresh),
    vscode.extensions.onDidChange(refresh),vscode.workspace.onDidChangeConfiguration(e=>{
      if(e.affectsConfiguration('axonquill.claude.autoConnect')) refresh();
    }));
  refresh();
  async function connect() {
    if (!vscode.workspace.isTrusted) throw new Error('Trust this workspace before connecting Claude Code.');
    const available = folders();
    if (!available.length) throw new Error('Open the research project folder in VS Code first.');
    const folder = available.length===1 ? available[0] : (await vscode.window.showQuickPick(
      available.map(f=>({label:f.name,description:f.uri.fsPath,folder:f})),
      {title:'Choose the folder where you run Claude Code'}))?.folder;
    if (!folder) return;
    try {
      const result = await setup(folder,()=>!disposed && vscode.workspace.isTrusted);
      if (!result.entry) return;
      await context.globalState.update('nativeServerInstalled',true);
      vscode.window.showInformationMessage((result.existing ? 'Claude Code already has an Axonquill registration for ' : 'Axonquill connected for ') + folder.name + '. Check /mcp in a new Claude Code session.');
      return result.entry;
    } catch (e) {
      if (!e.setupArgs) throw e;
      if (await vscode.window.showWarningMessage(e.message,'Copy setup command')==='Copy setup command') {
        await vscode.env.clipboard.writeText(commandLine(e.setupArgs));
      }
    }
  }
  return {connect,refresh};
}

module.exports = {registerClaude, installServer, alreadyRegistered};
