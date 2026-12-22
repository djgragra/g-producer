// The bridge between the page and the desktop shell. The page runs with no Node and in a sandbox; it can only call what is
// listed here, and the shell checks every call again. A plain browser has no `window.gp`, and the page works without it.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('gp', {
  desktop: true,
  state: () => call('gp:state'),
  setSettings: (changes) => call('gp:set-settings', changes),
  // the shell changed a setting by itself (the "Don't show again" tick of the tray box)
  onSettings: (callback) => {
    const listener = (_event, next) => callback(next);
    ipcRenderer.on('gp:settings', listener);
    return () => ipcRenderer.removeListener('gp:settings', listener);
  },
  pickFile: (options) => call('gp:pick-file', options),
  pickFiles: (options) => call('gp:pick-files', options),
  pickFolder: (options) => call('gp:pick-folder', options),
  pickSave: (options) => call('gp:pick-save', options),
  // the real path of a file dropped on the page (the page itself only gets a name)
  pathForFile: (file) => {
    try {
      return webUtils.pathForFile(file);
    } catch {
      return '';
    }
  },
  saveText: (name, text) => call('gp:save-text', name, text),
  openText: () => call('gp:open-text'),
  openExternal: (url) => call('gp:open-external', url),
  openLogs: () => call('gp:open-logs'),
  supportInfo: () => call('gp:support-info'),
  ackWhatsNew: () => call('gp:ack-whats-new'),
  update: {
    state: () => call('gp:update-state'),
    check: () => call('gp:update-check'),
    download: () => call('gp:update-download'),
    cancel: () => call('gp:update-cancel'),
    remind: () => call('gp:update-remind'),
    skip: () => call('gp:update-skip'),
    install: (confirmed) => call('gp:update-install', confirmed === true),
    onState: (callback) => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on('gp:update', listener);
      return () => ipcRenderer.removeListener('gp:update', listener);
    },
  },
});
