const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('desktop', {
  open: () => ipcRenderer.invoke('project:open'),
  save: (content, path, saveAs) => ipcRenderer.invoke('project:save', content, path, saveAs),
  confirmChanges: () => ipcRenderer.invoke('project:confirm-changes'),
  close: () => ipcRenderer.send('window:close'),
  onCloseRequest: (callback) => {
    ipcRenderer.on('window:request-close', () => callback())
    ipcRenderer.send('window:ready')
  },
})
