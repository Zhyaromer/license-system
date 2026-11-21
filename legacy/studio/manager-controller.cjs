'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { Manager } = require('./service.cjs');
const { windowsProtector, sharedWindowsProtector, readLimited, atomicWrite } = require('./runtime/storage.cjs');
const { currentFingerprint } = require('./runtime/hardware.cjs');
const { LicenseError, MAX_TEXT } = require('./runtime/protocol.cjs');

function registerManager({ app, ipcMain, dialog, safeStorage, ui, onLogout = () => {} }) {
  let manager;
  const ready = (async () => {
    manager = new Manager({ userData: app.getPath('userData'), appData: app.getPath('appData'), protector: windowsProtector(safeStorage), activationProtector: sharedWindowsProtector, hardware: await currentFingerprint().catch(e => e) });
    return manager;
  })();
  const handle = (name, action, authenticated = true) => ipcMain.handle('manager:' + name, async (event, ...args) => {
    try {
      if (!ui.trusted(event)) throw new LicenseError('FORBIDDEN', 'Untrusted application window.');
      await ready;
      if (authenticated) manager.authorize(event.sender.id);
      return { ok: true, value: await action(event.sender.id, ...args) };
    } catch (e) { return { ok: false, error: { code: e.code || 'OPERATION_FAILED', message: e instanceof LicenseError ? e.message : 'Operation failed. Check the selected file and Windows folder permissions.' } }; }
  });
  handle('login', (owner, username, password) => manager.login(owner, username, password), false);
  handle('logout', owner => { manager.logout(owner); onLogout(); }, false);
  handle('list', owner => manager.list(owner));
  handle('entry', (owner, appId) => manager.entry(owner, appId));
  handle('save', (owner, input) => manager.save(owner, input));
  handle('password', async (owner, current, next) => { const result = await manager.changePassword(owner, current, next); onLogout(); return result; });
  handle('browse', async (_owner, kind) => {
    if (!['folder', 'exe', 'storage'].includes(kind)) throw new LicenseError('PATH_INVALID', 'Choose folder, EXE, or storage.');
    const result = await dialog.showOpenDialog(ui.window, { title: kind === 'storage' ? 'Select a dedicated persistent license storage folder' : 'Select the target application', properties: kind === 'exe' ? ['openFile'] : ['openDirectory', 'createDirectory'], ...(kind === 'exe' ? { filters: [{ name: 'Electron application', extensions: ['exe'] }] } : {}) });
    return result.canceled ? null : result.filePaths[0];
  });
  handle('keys', async owner => {
    const result = await dialog.showOpenDialog(ui.window, { title: 'Import issuer public keys', properties: ['openFile'], filters: [{ name: 'Public keys', extensions: ['json'] }] });
    if (result.canceled) return null;
    return manager.importKeys(owner, JSON.parse(readLimited(result.filePaths[0], MAX_TEXT).toString('utf8')));
  });
  handle('download', async (owner, appId) => {
    manager.entry(owner, appId);
    const result = await dialog.showSaveDialog(ui.window, { title: 'Download encrypted request', defaultPath: 'license-request.txt', filters: [{ name: 'Encrypted request', extensions: ['txt'] }] });
    if (result.canceled) return null;
    atomicWrite(result.filePath, manager.download(owner, appId)); return { message: 'Encrypted request downloaded.' };
  });
  handle('upload', async (owner, appId) => {
    manager.entry(owner, appId);
    const result = await dialog.showOpenDialog(ui.window, { title: 'Upload License', properties: ['openFile'], filters: [{ name: 'License', extensions: ['txt'] }] });
    if (result.canceled) return null;
    if (path.extname(result.filePaths[0]).toLowerCase() !== '.txt') throw new LicenseError('FORMAT_INVALID', 'Choose a .txt license file.');
    return manager.install(owner, appId, readLimited(result.filePaths[0], MAX_TEXT).toString('utf8'));
  });
  handle('integration', async (owner, appId) => {
    const config = manager.integrationConfig(owner, appId);
    const result = await dialog.showOpenDialog(ui.window, { title: 'Choose where to export the integration kit', properties: ['openDirectory', 'createDirectory'] });
    if (result.canceled) return null;
    manager.authorize(owner);
    const target = path.join(result.filePaths[0], 'license-integration-' + appId + '-' + Date.now());
    fs.mkdirSync(target, { recursive: false });
    atomicWrite(path.join(target, 'licensing.config.json'), JSON.stringify(config, null, 2));
    atomicWrite(path.join(target, 'INTEGRATION.md'), fs.readFileSync(path.join(__dirname, 'runtime/INTEGRATION.md')));
    // fs.cpSync does not traverse Electron ASAR virtual directories reliably.
    // Read each public SDK file through Electron's ASAR-aware readFileSync.
    const sdkRoot = path.join(__dirname, 'runtime/sdk');
    const manifest = JSON.parse(fs.readFileSync(path.join(sdkRoot, 'package.json'), 'utf8'));
    for (const filename of ['package.json', ...manifest.files]) {
      atomicWrite(path.join(target, 'sdk', filename), fs.readFileSync(path.join(sdkRoot, filename)));
    }
    return { path: target };
  });
  handle('guide', () => fs.readFileSync(path.join(__dirname, 'runtime/INTEGRATION.md'), 'utf8'));
  ui.window.webContents.on('did-start-navigation', (_e, _url, _inPlace, isMain) => { if (isMain) manager?.sessions.clear(); });

  ready.catch(() => {});
  return { ready };
}
module.exports = { registerManager };
