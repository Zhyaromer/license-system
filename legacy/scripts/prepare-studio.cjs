'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const studio = path.join(root, 'apps/studio');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const write = (name, text) => { fs.mkdirSync(path.dirname(path.join(studio, name)), { recursive: true }); fs.writeFileSync(path.join(studio, name), text); };
for (const [source, dest] of [
  ['apps/manager/controller.cjs','manager-controller.cjs'], ['apps/generator/controller.cjs','issuer-controller.cjs'],
  ['apps/manager/service.cjs','service.cjs'], ['apps/generator/issuer.cjs','issuer.cjs'],
  ['apps/manager/ui/app.js','ui/manager.js'], ['apps/generator/ui/app.js','ui/generator.js'], ['apps/studio/shell.js','ui/shell.js']
]) write(dest, read(source));
fs.cpSync(path.join(root, 'apps/manager/runtime'), path.join(studio, 'runtime'), { recursive: true });
const managerBridge = read('apps/manager/preload.cjs');
const issuerBridge = read('apps/generator/preload.cjs').replace("const { contextBridge, ipcRenderer } = require('electron');", '').replace("  status:", "  useSelected: appId => ipcRenderer.invoke('issuer:selected', appId),\n  installGenerated: () => ipcRenderer.invoke('issuer:install'),\n  status:");
write('preload.cjs', managerBridge + '\n' + issuerBridge + "\ncontextBridge.exposeInMainWorld('studio', true);\n");
const generator = read('apps/generator/ui/index.html');
let panel = generator.slice(generator.indexOf('<main>'), generator.indexOf('</main>') + 7);
let dialogs = generator.slice(generator.indexOf('<dialog'), generator.indexOf('<script'));
const prefixIds = value => value.replace(/id="([^"]+)"/g, 'id="issuer-$1"');
panel = prefixIds(panel).replace('<main>', '<main id="issuer-page" hidden>')
  .replace('<button id="issuer-upload-request"', '<button id="issuer-selected-request" class="secondary" disabled>Use selected application</button><button id="issuer-upload-request"')
  .replace('</section></div></div><footer>', '<button id="issuer-install-license" class="primary full" disabled>Activate on this computer</button></section></div></div><footer>');
dialogs = prefixIds(dialogs);
let html = read('apps/manager/ui/index.html')
  .replace('<title>Offline License Manager</title>', '<title>Offline License Studio</title>')
  .replace('License Manager<small>OFFLINE WORKSPACE', 'License Studio<small>MANAGE &amp; GENERATE')
  .replace('<button id="new-app"', '<div class="studio-tabs"><button id="manager-tab" class="active" aria-current="page">Applications</button><button id="generator-tab">Generate licenses</button></div><button id="new-app"')
  .replace('<main>', '<main id="manager-page">')
  .replace('Create keys in Private License Generator, export its public key bundle, then import it here.', 'Open Generate licenses to create or restore your issuer keys. Applications connects to them automatically.')
  .replace('Private keys never enter this application', 'Private administration workspace · Keep on your own computer')
  .replace('</main>', '</main>' + panel)
  .replace('<script src="app.js"></script>', dialogs + '<script src="shell.js"></script><script src="manager.js"></script><script src="generator.js"></script>');
write('ui/index.html', html);
// Reuse styles while isolating the generator's ID selectors in the shared document.
let css = read('apps/manager/ui/style.css') + '\n' + read('apps/generator/ui/extra.css').replace(/#([A-Za-z][\w-]*)/g, (match, id) => ['key-id','backup-dialog','result-info'].includes(id) ? '#issuer-' + id : match);
css += '\n.studio-tabs{display:grid;gap:5px;margin-top:30px}.studio-tabs button{background:transparent;color:#b6c5dd;text-align:left;font-size:12px}.studio-tabs button.active{background:#31445f;color:white}.new-app{margin-top:18px}.workspace>main{grid-column:2;grid-row:1}.workspace>.sidebar{grid-column:1;grid-row:1}#issuer-install-license{margin-top:10px}#issuer-page .card-heading{flex-wrap:wrap;gap:12px}#issuer-result-info{white-space:pre-line}\n';
write('ui/style.css', css);
console.log('Prepared combined License Studio with one window and one administrator session.');
