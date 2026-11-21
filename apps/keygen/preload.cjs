'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('keys', Object.freeze({
  generate: input => ipcRenderer.invoke('keys:generate', input),
  history: () => ipcRenderer.invoke('keys:history'),
  get: id => ipcRenderer.invoke('keys:get', id),
  save: (id, which) => ipcRenderer.invoke('keys:save', id, which),
  saveVerifier: () => ipcRenderer.invoke('keys:saveVerifier'),
  // .lr -> .glic workflow (decryption and signing happen in the main process only)
  openRequest: () => ipcRenderer.invoke('keys:openRequest'),
  issueLicense: () => ipcRenderer.invoke('keys:issueLicense'),
  saveGlic: id => ipcRenderer.invoke('keys:saveGlic', id),
  authority: () => ipcRenderer.invoke('keys:authority')
}));
