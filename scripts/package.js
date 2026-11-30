'use strict';

const {createVSIX} = require('@vscode/vsce');
const {version} = require('../package.json');

createVSIX({
  packagePath: `artifacts/TenSlate-${version}.vsix`,
  dependencies: false,
  allowMissingRepository: true
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
