'use strict';
const { app, ipcMain, dialog, safeStorage } = require('electron');
const path = require('node:path');
const { secureWindow } = require('./runtime/window.cjs');
const { registerManager } = require('./manager-controller.cjs');
const { registerIssuer } = require('./issuer-controller.cjs');
// Preserve existing manager registrations/passwords. Test profiles remain isolated.
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), 'Offline License Manager'));
app.setName('Offline License Studio');
if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(async () => {
  const ui = secureWindow({ entry: path.join(__dirname, 'ui/index.html'), preload: path.join(__dirname, 'preload.cjs'), title: 'Offline License Studio — Manager & Generator' });
  let issuer, manager;
  const { ready } = registerManager({ app, ipcMain, dialog, safeStorage, ui, onLogout: () => issuer?.clear() });
  const initialized = ready.then(value => { manager = value; });
  issuer = registerIssuer({ app, ipcMain, dialog, safeStorage, ui, ready: initialized,
    authorize: owner => manager.authorize(owner),
    connectKeys: (owner, keys) => manager.importKeys(owner, keys),
    selectedRequest: (owner, appId) => manager.download(owner, appId),
    installGenerated: (owner, appId, text) => manager.install(owner, appId, text)
  });
  initialized.catch(() => {});
  app.on('second-instance', () => { ui.window.show(); ui.window.focus(); });
  await ui.load();
}).catch(e => { dialog.showErrorBox('License Studio could not start', e.message); app.quit(); });
app.on('window-all-closed', () => app.quit());
