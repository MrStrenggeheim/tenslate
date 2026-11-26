'use strict';

const {runTests} = require('@vscode/test-electron');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'axonquill-test-'));
  const workspace = path.join(root,'workspace');
  await fs.mkdir(workspace);
  try {
    await runTests({
      extensionDevelopmentPath:path.resolve(__dirname,'../..'),
      extensionTestsPath:path.join(__dirname,'suite.cjs'),
      extensionTestsEnv:{
        CLAUDE_CONFIG_DIR:path.join(root,'claude'),
        AXONQUILL_RUNTIME_DIR:path.join(root,'runtime'),
      },
      vscodeExecutablePath:process.env.VSCODE_EXECUTABLE || undefined,
      launchArgs:[workspace,'--disable-gpu','--disable-workspace-trust','--skip-welcome','--skip-release-notes',
        '--user-data-dir=' + path.join(root,'profile'),'--extensions-dir=' + path.join(root,'extensions')],
    });
  } finally {
    await fs.rm(root,{recursive:true, force:true, maxRetries:3, retryDelay:200});
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
