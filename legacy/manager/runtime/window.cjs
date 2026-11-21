'use strict';
const { BrowserWindow, session } = require('electron');
const { pathToFileURL } = require('node:url');
function secureWindow({ entry, preload, title }) {
  const url = pathToFileURL(entry).href;
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !['file:', 'data:', 'devtools:'].includes(new URL(details.url).protocol) }));
  const window = new BrowserWindow({ width: 1320, height: 920, minWidth: 980, minHeight: 720, title, show: false, backgroundColor: '#f3f5f9', autoHideMenuBar: true, webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, webSecurity: true } });
  window.removeMenu();
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.on('will-attach-webview', event => event.preventDefault());
  const trusted = event => event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame && event.senderFrame.url === url;
  window.once('ready-to-show', () => window.show());
  return { window, trusted, load: () => window.loadURL(url) };
}
module.exports = { secureWindow };
