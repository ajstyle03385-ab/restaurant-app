// Bridge for the first-time setup window only: it can ask the app to create the owner account, nothing else.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('setup', {
  createOwner: input => ipcRenderer.invoke('setup:create-owner', input),
})
