'use strict';
const { app, ipcMain, dialog, safeStorage } = require('electron');
const path = require('node:path');
const { secureWindow } = require('./runtime/window.cjs');
const { registerManager } = require('./controller.cjs');
app.setName('Offline License Manager');
if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(async () => {
  const ui = secureWindow({ entry: path.join(__dirname, 'ui/index.html'), preload: path.join(__dirname, 'preload.cjs'), title: 'Offline License Manager' });
  registerManager({ app, ipcMain, dialog, safeStorage, ui });
  app.on('second-instance', () => { ui.window.show(); ui.window.focus(); });
  await ui.load();
}).catch(e => { dialog.showErrorBox('License Manager could not start', e.message); app.quit(); });
app.on('window-all-closed', () => app.quit());
