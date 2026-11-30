'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

// VS Code runs this part in its extension host.
async function checkJson() {
  const vscode = require('vscode');
  const folder = vscode.workspace.workspaceFolders[0].uri;
  const board = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(folder, 'sample.board.json'));
  assert.equal(board.languageId, 'json');
  await vscode.window.showTextDocument(board);
  await vscode.extensions.getExtension('vscode.json-language-features').activate();
  const completions = await vscode.commands.executeCommand(
    'vscode.executeCompletionItemProvider', board.uri, new vscode.Position(0, 1)
  );
  const labels = completions.items.map(item => typeof item.label === 'string' ? item.label : item.label.label);
  assert.ok(labels.includes('schemaVersion'), 'Expected board schema completion, received ' + labels.join(', '));
  await vscode.commands.executeCommand('workbench.view.explorer');
}

exports.run = async function () {
  await checkJson().then(
    () => fs.writeFile(process.env.AXONQUILL_ICON_READY, 'ready'),
    error => fs.writeFile(process.env.AXONQUILL_ICON_READY, String(error.stack || error))
  );
  await new Promise(() => {});
};

async function main() {
  const { _electron } = require('playwright');
  const { expect } = require('@playwright/test');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'axonquill-file-icons-'));
  const project = path.resolve(__dirname, '../..');
  const workspace = path.join(root, 'boards');
  try {
    const extensions = path.join(root, 'extensions');
    const harness = path.join(root, 'harness');
    await fs.mkdir(extensions);
    await fs.symlink(project, path.join(extensions, 'florianhunecke.axonquill'));
    await fs.mkdir(harness);
    await fs.writeFile(path.join(harness, 'package.json'), JSON.stringify({
      name: 'icon-test-harness', publisher: 'local', version: '0.0.0', engines: { vscode: '^1.102.0' }
    }));
    await fs.mkdir(workspace);
    await fs.writeFile(path.join(workspace, 'sample.board.json'), '{}');
    await fs.writeFile(path.join(workspace, 'sample.json'), '{}');
    const stockIcons = new Map();
    await fs.writeFile(path.join(workspace, 'example.js'), '');
    for (const theme of ['vs-seti', 'axonquill-boards', null]) {
      const profile = path.join(root, String(theme));
      const user = path.join(profile, 'User');
      const ready = path.join(profile, 'ready');
      await fs.mkdir(user, { recursive: true });
      await fs.writeFile(path.join(user, 'settings.json'), JSON.stringify({
        'workbench.iconTheme': theme,
        'workbench.startupEditor': 'none',
        'axonquill.claude.autoConnect': false
      }));
      const app = await _electron.launch({
        executablePath: process.env.VSCODE_EXECUTABLE,
        env: { ...process.env, AXONQUILL_ICON_READY: ready, AXONQUILL_RUNTIME_DIR: path.join(profile, 'runtime') },
        args: ['--extensionDevelopmentPath=' + harness, '--extensionTestsPath=' + __filename,
          '--user-data-dir=' + profile, '--extensions-dir=' + extensions,
          '--disable-gpu', '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', workspace]
      });
      try {
        const page = await app.firstWindow();
        await expect.poll(() => fs.readFile(ready, 'utf8').catch(() => ''), { timeout: 45000 }).not.toBe('');
        assert.equal(await fs.readFile(ready, 'utf8'), 'ready');
        for (const file of ['sample.board.json', 'sample.json', 'example.js']) {
          const icon = page.locator('.explorer-folders-view .monaco-icon-label.file-icon').filter({ hasText: file });
          await expect(icon).toBeVisible();
          const style = await icon.evaluate(el => {
            const before = getComputedStyle(el, '::before');
            return { image: before.backgroundImage, content: before.content, font: before.fontFamily, color: before.color };
          });
          assert.equal(style.image.includes('/assets/mark.svg'), theme === 'axonquill-boards' && file === 'sample.board.json');
          if (style.image.includes('/assets/mark.svg')) {
            assert.ok(await icon.evaluate(async el => {
              const image = new Image();
              image.src = getComputedStyle(el, '::before').backgroundImage.slice(5, -2);
              await image.decode();
              return image.naturalWidth > 0;
            }));
          }
          if (theme === 'vs-seti') {
            assert.match(style.font, /seti/i);
            stockIcons.set(file, style);
          } else if (theme && file !== 'sample.board.json') {
            assert.deepEqual(style, stockIcons.get(file));
          } else if (!theme) {
            assert.ok(['none', 'normal', '""'].includes(style.content), JSON.stringify(style));
          }
        }
        console.log('Verified Explorer icons and JSON language mode with', theme);
      } finally {
        await app.close();
      }
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}

if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
