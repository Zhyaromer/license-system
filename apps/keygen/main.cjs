'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { app, dialog, ipcMain, safeStorage } = require('electron');
const { secureWindow } = require('./window.cjs');
const { generate, fileBase, InputError } = require('./keys.cjs');
const { History, safeStorageProtector } = require('./history.cjs');
const fmt = require('./license-format.cjs');
const { findAuthority } = require('./authority.cjs');

app.setName('License Key Generator');
// Isolated profile for automated tests (keeps the real history on this computer untouched).
if (process.env.LICENSE_GENERATOR_USER_DATA) app.setPath('userData', path.resolve(process.env.LICENSE_GENERATOR_USER_DATA));
if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(async () => {
  const history = new History({ file: path.join(app.getPath('userData'), 'history.bin'), protector: safeStorageProtector(safeStorage) });
  history.read(); // fail early if the history cannot be opened
  const ui = secureWindow({ entry: path.join(__dirname, 'ui/index.html'), preload: path.join(__dirname, 'preload.cjs'), title: 'License Key Generator' });

  const handle = (name, action) => ipcMain.handle('keys:' + name, async (event, ...args) => {
    try {
      if (!ui.trusted(event)) throw new Error('Untrusted window.');
      return { ok: true, value: await action(...args) };
    } catch (e) {
      return { ok: false, error: e instanceof InputError ? e.message : (e.message || 'Unexpected error.') };
    }
  });
  const find = id => { const entry = history.get(id); if (!entry) throw new Error('Key not found in history.'); return entry; };
  const saveFile = async (defaultName, content) => {
    const { canceled, filePath } = await dialog.showSaveDialog(ui.window, { defaultPath: defaultName, filters: [{ name: 'Text', extensions: ['txt'] }] });
    if (canceled || !filePath) return null;
    fs.writeFileSync(filePath, content); return filePath;
  };

  handle('generate', input => history.add(generate(input)));
  handle('history', () => history.list());
  handle('get', id => find(id));
  handle('save', async (id, which) => {
    const entry = find(id); const base = fileBase(entry);
    if (which === 'public') return saveFile(base + '-public-key.txt', entry.publicText);
    if (which === 'private') return saveFile(base + '-private-key.txt', entry.privateText);
    if (which !== 'both') throw new Error('Unknown file.');
    const { canceled, filePaths } = await dialog.showOpenDialog(ui.window, { title: 'Choose a folder for both key files', properties: ['openDirectory', 'createDirectory'] });
    if (canceled || !filePaths[0]) return null;
    const files = [[path.join(filePaths[0], 'public-key.txt'), entry.publicText], [path.join(filePaths[0], 'private-key.txt'), entry.privateText]];
    const existing = files.filter(([file]) => fs.existsSync(file));
    if (existing.length) {
      const { response } = await dialog.showMessageBox(ui.window, { type: 'warning', buttons: ['Replace', 'Cancel'], defaultId: 1, cancelId: 1, message: 'This folder already has key files. Replace them?', detail: existing.map(([file]) => file).join('\n') });
      if (response !== 0) return null;
    }
    for (const [file, content] of files) fs.writeFileSync(file, content);
    return filePaths[0];
  });
  handle('saveVerifier', () => saveFile('verify-license.cjs', fs.readFileSync(path.join(__dirname, 'verifier/verify-license.cjs'))));

  // ---------------------------------------------------------------- .lr requests -> signed .glic licenses
  // The authority keys (Ed25519 signing, X25519 decryption) never leave this main process.
  let authority = null;
  const getAuthority = () => { if (!authority) authority = findAuthority({ packaged: app.isPackaged, resourcesPath: process.resourcesPath }); return authority; };
  let pendingRequest = null; // decrypted request waiting for "Generate License"
  handle('openRequest', async () => {
    const auth = getAuthority();
    const { canceled, filePaths } = await dialog.showOpenDialog(ui.window, { title: 'Upload License Request (.lr)', properties: ['openFile'], filters: [{ name: 'License request', extensions: ['lr'] }, { name: 'All files', extensions: ['*'] }] });
    if (canceled || !filePaths || !filePaths[0]) return null;
    pendingRequest = null;
    const stat = fs.statSync(filePaths[0]);
    if (!stat.isFile() || stat.size === 0 || stat.size > 16 * 1024) throw new InputError('This file is not a license request (empty or too large).');
    try {
      pendingRequest = fmt.decryptRequest(fs.readFileSync(filePaths[0], 'utf8'), auth.encryptionPrivateKey);
    } catch (e) {
      throw new InputError('Rejected: this license request cannot be decrypted or authenticated. It is damaged, was modified, or was not created for this License Generator.');
    }
    return { fileName: path.basename(filePaths[0]), request: pendingRequest };
  });
  handle('issueLicense', () => {
    const auth = getAuthority();
    if (!pendingRequest) throw new InputError('Upload a license request (.lr) first.');
    const request = pendingRequest;
    const { text, license } = fmt.issueLicense(request, auth.signingPrivateKey);
    // Self-check exactly as the customer's application will verify it.
    fmt.openLicense(text, { verificationKey: auth.signingPublicKey, appType: request.appType, appId: request.appId, serials: [request.motherboardSerial] });
    pendingRequest = null;
    return history.add({
      kind: 'glic', format: 'offline-license-glic-v1', id: license.licenseId, name: license.appId, appType: license.appType, phone: license.phone,
      date: license.dateCreated.slice(0, 10), createdAt: license.issuedAt, motherboardSerial: license.motherboardSerial,
      appId: license.appId, clientName: license.clientName, clinicName: license.clinicName || null, dateCreated: license.dateCreated,
      fileName: `license-${license.appType}.glic`, glicText: text,
    });
  });
  handle('saveGlic', async (id) => {
    const entry = find(id);
    if (entry.kind !== 'glic') throw new Error('This history entry is not a .glic license.');
    const { canceled, filePath } = await dialog.showSaveDialog(ui.window, { title: 'Save license', defaultPath: entry.fileName, filters: [{ name: 'License', extensions: ['glic'] }] });
    if (canceled || !filePath) return null;
    fs.writeFileSync(filePath, entry.glicText + '\n', 'utf8');
    return filePath;
  });
  handle('authority', () => { const a = getAuthority(); return { signingPublicKey: a.signingPublicKey, encryptionPublicKey: a.encryptionPublicKey, createdAt: a.createdAt }; });

  app.on('second-instance', () => { ui.window.show(); ui.window.focus(); });
  await ui.load();
}).catch(e => { dialog.showErrorBox('License Key Generator could not start', e.message); app.quit(); });
app.on('window-all-closed', () => app.quit());
