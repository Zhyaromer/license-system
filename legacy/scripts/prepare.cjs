const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
for (const app of ['manager', 'generator']) {
  const runtime = path.join(root, 'apps', app, 'runtime');
  fs.mkdirSync(runtime, { recursive: true });
  const files = app === 'manager' ? ['protocol.cjs', 'hardware.cjs', 'storage.cjs', 'activation.cjs'] : ['protocol.cjs', 'storage.cjs'];
  for (const file of files) fs.copyFileSync(path.join(root, 'packages/sdk/lib', file), path.join(runtime, file));
  if (app === 'manager') fs.copyFileSync(path.join(root, 'apps/manager/auth.cjs'), path.join(runtime, 'auth.cjs'));
  fs.copyFileSync(path.join(root, 'docs/INTEGRATION.md'), path.join(runtime, 'INTEGRATION.md'));
  fs.copyFileSync(path.join(root, 'apps/window.cjs'), path.join(runtime, 'window.cjs'));
  if (app === 'manager') {
    const sdk = path.join(runtime, 'sdk');
    fs.mkdirSync(path.join(sdk, 'lib'), { recursive: true });
    for (const file of ['index.cjs', 'package.json', 'README.md']) fs.copyFileSync(path.join(root, 'packages/sdk', file), path.join(sdk, file));
    for (const file of files) fs.copyFileSync(path.join(root, 'packages/sdk/lib', file), path.join(sdk, 'lib', file));
  }
}
fs.mkdirSync(path.join(root, 'release'), { recursive: true });
fs.mkdirSync(path.join(root, 'test-results'), { recursive: true });
fs.writeFileSync(path.join(root, 'apps/generator/ui/style.css'), fs.readFileSync(path.join(root, 'apps/manager/ui/style.css'), 'utf8') + '\n' + fs.readFileSync(path.join(root, 'apps/generator/ui/extra.css'), 'utf8'));
console.log('Prepared isolated application runtimes. No private keys are bundled.');
require('./prepare-studio.cjs');
