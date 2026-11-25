'use strict';
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {randomUUID} = require('node:crypto');

function runtimeDir() {
  if (process.env.AXONQUILL_RUNTIME_DIR) return path.resolve(process.env.AXONQUILL_RUNTIME_DIR);
  if (process.platform === 'win32') {
    return path.join(process.env.LOCALAPPDATA || os.homedir(), 'Axonquill', 'run');
  }
  // Short paths also fit macOS's filesystem socket path limit.
  return path.join('/tmp', 'axonquill-' + process.getuid());
}

async function privateDir(dir) {
  await fs.mkdir(dir, {mode:0o700, recursive:true});
  const st = await fs.lstat(dir);
  if (!st.isDirectory() || (process.platform !== 'win32' && (st.uid !== process.getuid() || (st.mode & 0o077)))) {
    throw new Error('Axonquill needs a private runtime directory owned by the current user.');
  }
}

function endpoint(id) {
  return process.platform === 'win32' ? '\\\\.\\pipe\\axonquill-' + id : path.join(runtimeDir(), id.slice(0, 16) + '.sock');
}

async function advertise(id, token, roots) {
  await privateDir(runtimeDir());
  const file = path.join(runtimeDir(), id + '.json');
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    await fs.writeFile(temp, JSON.stringify({pid:process.pid, id, token, roots}), {mode:0o600,flag:'wx'});
    await fs.rename(temp, file);
  } finally {
    await fs.rm(temp, {force:true});
  }
}

function unadvertise(id) {
  return fs.rm(path.join(runtimeDir(), id + '.json'), {force:true});
}

function call(record, message) {
  return new Promise((resolve, reject) => {
    const req = http.request({socketPath:endpoint(record.id),path:'/',method:'POST',
      headers:{'Content-Type':'application/json',Authorization:'Bearer ' + record.token}}, res => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { raw += chunk; });
      res.on('error', reject);
      res.on('end', () => {
        try { resolve(JSON.parse(raw)); } catch { reject(new Error('Invalid Axonquill editor response.')); }
      });
    });
    req.on('error', reject);
    req.setTimeout(15000, () => req.destroy(new Error('Axonquill editor response timed out.')));
    req.end(JSON.stringify(message));
  });
}

function encloses(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

async function discover(workspace) {
  const dir = runtimeDir();
  await privateDir(dir);
  const cwd = await fs.realpath(workspace);
  const candidates = [];
  for (const file of await fs.readdir(dir)) {
    if (!/^[a-f0-9-]{36}\.json$/.test(file)) continue;
    const filename = path.join(dir,file);
    let record;
    try {
      record = JSON.parse(await fs.readFile(filename,'utf8'));
      if (file !== record.id + '.json' || !Number.isInteger(record.pid) || record.pid < 1 || !Array.isArray(record.roots)) continue;
      const scope = record.roots.filter(root => encloses(root, cwd)).sort((a,b) => b.length-a.length)[0];
      if (!scope) continue;
      // Check the endpoint as well as the PID. A crashed extension host can leave a record.
      process.kill(record.pid,0);
      const ping = await call(record, {tool:'ping'});
      if (ping.result === record.id) candidates.push({...record,scope});
    } catch (e) {
      if (['ECONNREFUSED','ENOENT','ESRCH'].includes(e.code)) {
        // The window ID is generated once and is never reused.
        await fs.rm(filename,{force:true});
        if (record && process.platform !== 'win32') await fs.rm(endpoint(record.id),{force:true});
        continue;
      }
      throw e;
    }
  }
  candidates.sort((a,b) => b.scope.length - a.scope.length);
  if (!candidates.length) throw new Error('Open a board in a trusted VS Code workspace containing ' + cwd + ' on the same machine and account, then retry.');
  if (candidates[1]?.scope === candidates[0].scope) throw new Error('Multiple VS Code windows have this workspace open. Close the additional window and retry.');
  return candidates[0];
}

module.exports = {runtimeDir,privateDir,endpoint,advertise,unadvertise,call,discover};
