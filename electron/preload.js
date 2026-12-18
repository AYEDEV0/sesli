const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  isElectron: true,
  getDesktopSources: () => ipcRenderer.invoke("get-desktop-sources"),
  selectDesktopSource: (sourceId) => ipcRenderer.invoke("select-desktop-source", sourceId),
  startDesktopAudio: (sourceId) => ipcRenderer.invoke("start-desktop-audio", sourceId),
  stopDesktopAudio: () => ipcRenderer.invoke("stop-desktop-audio"),
  onDesktopAudioPcm: (callback) => {
    const listener = (_event, chunk) => callback(chunk);
    ipcRenderer.on("desktop-audio-pcm", listener);
    return () => ipcRenderer.removeListener("desktop-audio-pcm", listener);
  },
  toggleFullscreen: () => ipcRenderer.invoke("toggle-fullscreen"),
  openExternal: (url) => ipcRenderer.invoke("open-external", url),
  checkForUpdates: () => ipcRenderer.invoke("check-for-updates"),
  clipboardWriteText: (text) => ipcRenderer.invoke("clipboard-write-text", text),
  saveFile: (data) => ipcRenderer.invoke("save-file", data),
});
