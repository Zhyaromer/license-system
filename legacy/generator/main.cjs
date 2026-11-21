'use strict';
const { app, dialog, ipcMain, safeStorage } = require('electron');
const path = require('node:path');
const { secureWindow } = require('./runtime/window.cjs');
const { registerIssuer } = require('./controller.cjs');
app.setName('Private License Generator');
if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(async () => {
  const ui = secureWindow({ entry: path.join(__dirname, 'ui/index.html'), preload: path.join(__dirname, 'preload.cjs'), title: 'Private License Generator' });
  registerIssuer({ app, dialog, ipcMain, safeStorage, ui });
  app.on('second-instance', () => { ui.window.show(); ui.window.focus(); });
  await ui.load();
}).catch(e => { dialog.showErrorBox('Private Generator could not start', e.message); app.quit(); });
app.on('window-all-closed', () => app.quit());
