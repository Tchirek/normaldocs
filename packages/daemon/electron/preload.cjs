const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('normalDocsDaemon', {
  start: () => ipcRenderer.invoke('daemon:start'),
  stop: () => ipcRenderer.invoke('daemon:stop'),
  status: () => ipcRenderer.invoke('daemon:status'),
  openHealth: () => ipcRenderer.invoke('daemon:open-health'),
  onLog: (callback) => ipcRenderer.on('daemon:log', (_event, payload) => callback(payload)),
  onStatus: (callback) => ipcRenderer.on('daemon:status', (_event, payload) => callback(payload))
});
