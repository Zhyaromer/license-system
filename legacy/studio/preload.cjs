const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('manager', Object.freeze({
  login: (username, password) => ipcRenderer.invoke('manager:login', username, password),
  logout: () => ipcRenderer.invoke('manager:logout'),
  list: () => ipcRenderer.invoke('manager:list'),
  entry: appId => ipcRenderer.invoke('manager:entry', appId),
  save: input => ipcRenderer.invoke('manager:save', input),
  changePassword: (current, next) => ipcRenderer.invoke('manager:password', current, next),
  browse: kind => ipcRenderer.invoke('manager:browse', kind),
  importKeys: () => ipcRenderer.invoke('manager:keys'),
  download: appId => ipcRenderer.invoke('manager:download', appId),
  upload: appId => ipcRenderer.invoke('manager:upload', appId),
  exportIntegration: appId => ipcRenderer.invoke('manager:integration', appId),
  guide: () => ipcRenderer.invoke('manager:guide')
}));


contextBridge.exposeInMainWorld('issuer', Object.freeze({
  useSelected: appId => ipcRenderer.invoke('issuer:selected', appId),
  installGenerated: () => ipcRenderer.invoke('issuer:install'),
  status: () => ipcRenderer.invoke('issuer:status'),
  createKeys: () => ipcRenderer.invoke('issuer:create'),
  exportPublic: () => ipcRenderer.invoke('issuer:public'),
  uploadRequest: () => ipcRenderer.invoke('issuer:request'),
  generate: expiresOn => ipcRenderer.invoke('issuer:generate', expiresOn),
  download: () => ipcRenderer.invoke('issuer:download'),
  backup: passphrase => ipcRenderer.invoke('issuer:backup', passphrase),
  restore: passphrase => ipcRenderer.invoke('issuer:restore', passphrase)
}));

contextBridge.exposeInMainWorld('studio', true);
