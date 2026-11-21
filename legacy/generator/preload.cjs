const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('issuer', Object.freeze({
  status: () => ipcRenderer.invoke('issuer:status'),
  createKeys: () => ipcRenderer.invoke('issuer:create'),
  exportPublic: () => ipcRenderer.invoke('issuer:public'),
  uploadRequest: () => ipcRenderer.invoke('issuer:request'),
  generate: expiresOn => ipcRenderer.invoke('issuer:generate', expiresOn),
  download: () => ipcRenderer.invoke('issuer:download'),
  backup: passphrase => ipcRenderer.invoke('issuer:backup', passphrase),
  restore: passphrase => ipcRenderer.invoke('issuer:restore', passphrase)
}));
