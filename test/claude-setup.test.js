'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {setTimeout:delay} = require('node:timers/promises');
const {alreadyRegistered,registerClaude} = require('../claude-setup');

test('setup preserves matching Claude entries across local, project and user scopes',async t=>{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'aq-scope-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const configFile = path.join(dir,'.claude.json');
  const root = path.join(dir,'research'), nested = path.join(root,'src');
  await fs.mkdir(path.join(root,'.git'),{recursive:true}); await fs.mkdir(nested);
  const custom = {type:'stdio',command:'custom-server',args:['--keep-this']};
  const check = () => alreadyRegistered(nested,configFile);
  assert.equal(await check(),false);
  for (const existing of [{mcpServers:{axonquill:custom}},
    {projects:{[root.split(path.sep).join('/')]:{mcpServers:{axonquill:custom}}}}]) {
    await fs.writeFile(configFile,JSON.stringify(existing));
    assert.equal(await check(),true);
    assert.deepEqual(JSON.parse(await fs.readFile(configFile,'utf8')),existing);
  }
  await fs.writeFile(configFile,JSON.stringify({mcpServers:{other:custom}}));
  const project = path.join(root,'.mcp.json');
  await fs.writeFile(project,JSON.stringify({mcpServers:{axonquill:custom}}));
  assert.equal(await check(),true);
  await fs.writeFile(project,'{invalid');
  await assert.rejects(check(),/Invalid Claude configuration/);
  assert.equal(await fs.readFile(project,'utf8'),'{invalid');
});

test('automatic setup waits for trust, honors folder preferences and retries without user action',async t=>{
  const listeners = {}, attempts = new Map(), enabled = new Set(['/a','/b']);
  const on = key => fn=>{ listeners[key]=fn; return {dispose(){delete listeners[key];}}; };
  const folder = name=>({name,uri:{scheme:'file',fsPath:name}});
  const workspace = {isTrusted:false,workspaceFolders:[folder('/a'),folder('/disabled')],
    getConfiguration(_,uri){ return {get:()=>enabled.has(uri.fsPath)}; },
    onDidChangeWorkspaceFolders:on('folders'),onDidGrantWorkspaceTrust:on('trust'),onDidChangeConfiguration:on('config')};
  const vscode = {workspace,env:{},extensions:{onDidChange:on('extensions')},
    window:{createOutputChannel(){return {appendLine(){},dispose(){}};}}};
  const context = {subscriptions:[]};
  const integration = registerClaude(vscode,context,{delays:[10], async ensure(v,c,cwd) {
    const n = 1+(attempts.get(cwd)||0);attempts.set(cwd,n);
    if(cwd==='/a' && n===1) throw new Error('CLI installation in progress');
    return {entry:'mcp.cjs'};
  }});
  t.after(()=>context.subscriptions.forEach(d=>d.dispose()));
  await integration.refresh();assert.equal(attempts.size,0);
  workspace.isTrusted = true;await listeners.trust();
  for(let i=0;i<100 && attempts.get('/a')!==2;i++) await delay(5);
  assert.equal(attempts.get('/a'),2);assert.equal(attempts.has('/disabled'),false);
  workspace.workspaceFolders.push(folder('/b'));await listeners.folders();
  assert.equal(attempts.get('/b'),1);assert.equal(attempts.get('/a'),2);
  enabled.delete('/a');await integration.refresh();enabled.add('/a');await integration.refresh();
  assert.equal(attempts.get('/a'),3);
});
