'use strict';
const fs = require('node:fs');
const path = require('node:path');
const issuer = require('./issuer.cjs');
const { windowsProtector, atomicWrite, readLimited } = require('./runtime/storage.cjs');
const { LicenseError, requireThat, MAX_TEXT } = require('./runtime/protocol.cjs');
function registerIssuer({ app, ipcMain, dialog, safeStorage, ui, ready = Promise.resolve(), authorize = () => {}, connectKeys = () => {}, selectedRequest, installGenerated }) {
  const protector = windowsProtector(safeStorage);
  const vaultPath = path.join(app.getPath('userData'), 'issuer-keys.vault');
  const readVault = () => {
    requireThat(fs.existsSync(vaultPath), 'KEYS_MISSING', 'Create private keys or restore an encrypted key backup first.');
    return issuer.validateKeys(protector.open(readLimited(vaultPath)));
  };
  let request = null, generated = null;
  const clear = () => { request = null; generated = null; };
  const handle = (name, action) => ipcMain.handle('issuer:' + name, async (event, ...args) => {
    try {
      if (!ui.trusted(event)) throw new LicenseError('FORBIDDEN', 'Untrusted issuer window.');
      await ready; authorize(event.sender.id);
      return { ok: true, value: await action(event.sender.id, ...args) };
    } catch (e) {
      if (e.code === 'AUTH_REQUIRED') clear();
      return { ok: false, error: { code: e.code || 'OPERATION_FAILED', message: e instanceof LicenseError ? e.message : 'Operation failed. Check the file, key vault and Windows account permissions.' } };
    }
  });
  const status = owner => {
    const hasKeys = fs.existsSync(vaultPath);
    const vault = hasKeys ? readVault() : null;
    if (vault) connectKeys(owner, vault.publicKeys);
    return { hasKeys, keyId: vault?.publicKeys.keyId || null };
  };
  handle('status', status);
  handle('create', owner => {
    requireThat(!fs.existsSync(vaultPath), 'KEYS_EXIST', 'Private keys already exist. They will not be overwritten.');
    const vault = issuer.createKeys();
    connectKeys(owner, vault.publicKeys);
    atomicWrite(vaultPath, protector.seal(vault)); return status(owner);
  });
  handle('public', async owner => {
    const publicKeys = readVault().publicKeys;
    const result = await dialog.showSaveDialog(ui.window, { title: 'Export public keys', defaultPath: 'issuer-public-keys.json', filters: [{ name: 'Public key bundle', extensions: ['json'] }] });
    if (result.canceled) return null;
    authorize(owner); atomicWrite(result.filePath, JSON.stringify(publicKeys, null, 2)); return { message: 'Public keys exported.' };
  });
  handle('request', async owner => {
    const result = await dialog.showOpenDialog(ui.window, { title: 'Upload encrypted request', properties: ['openFile'], filters: [{ name: 'Encrypted request', extensions: ['txt'] }] });
    if (result.canceled) return null;
    authorize(owner); clear();
    request = issuer.decryptRequest(readLimited(result.filePaths[0], MAX_TEXT).toString('utf8'), readVault()); return request;
  });
  handle('generate', (_owner, expiresOn) => {
    requireThat(request, 'REQUEST_MISSING', 'Upload or select a valid request first.');
    generated = issuer.issueLicense(request, expiresOn, readVault()); return generated.payload;
  });
  handle('download', async owner => {
    requireThat(generated, 'LICENSE_MISSING', 'Generate a license first.');
    const current = generated;
    const result = await dialog.showSaveDialog(ui.window, { title: 'Download signed license', defaultPath: 'license.txt', filters: [{ name: 'License', extensions: ['txt'] }] });
    if (result.canceled) return null;
    authorize(owner); requireThat(current === generated, 'LICENSE_CHANGED', 'License changed while choosing a file. Download again.');
    atomicWrite(result.filePath, current.text); return { message: 'Signed license downloaded.' };
  });
  handle('backup', async (owner, passphrase) => {
    const result = await dialog.showSaveDialog(ui.window, { title: 'Save encrypted private-key backup', defaultPath: 'issuer-keys-backup.txt', filters: [{ name: 'Encrypted key backup', extensions: ['txt'] }] });
    if (result.canceled) return null;
    authorize(owner); atomicWrite(result.filePath, issuer.backupVault(readVault(), passphrase)); return { message: 'Encrypted key backup saved. Store its passphrase separately.' };
  });
  handle('restore', async (owner, passphrase) => {
    requireThat(!fs.existsSync(vaultPath), 'KEYS_EXIST', 'Restore is only allowed in an empty issuer profile. Existing keys will not be overwritten.');
    const result = await dialog.showOpenDialog(ui.window, { title: 'Restore encrypted private-key backup', properties: ['openFile'], filters: [{ name: 'Encrypted key backup', extensions: ['txt'] }] });
    if (result.canceled) return null;
    authorize(owner); requireThat(!fs.existsSync(vaultPath), 'KEYS_EXIST', 'Private keys already exist.');
    const vault = issuer.restoreVault(readLimited(result.filePaths[0], MAX_TEXT).toString('utf8'), passphrase);
    connectKeys(owner, vault.publicKeys); atomicWrite(vaultPath, protector.seal(vault)); return status(owner);
  });
  if (selectedRequest) handle('selected', (owner, appId) => {
    clear(); request = issuer.decryptRequest(selectedRequest(owner, appId), readVault()); return request;
  });
  if (installGenerated) handle('install', owner => {
    requireThat(generated, 'LICENSE_MISSING', 'Generate a license first.');
    return installGenerated(owner, generated.payload.appId, generated.text);
  });
  ui.window.webContents.on('did-start-navigation', clear);
  return { clear };
}
module.exports = { registerIssuer };
