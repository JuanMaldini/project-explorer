import { contextBridge, ipcRenderer } from "electron";

const subscribe = (channel, callback) => {
  if (typeof callback !== "function") return () => {};
  const handler = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld("electronAPI", {
  // Library data
  readDataJson: () => ipcRenderer.invoke("read-data-json"),
  saveProjects: (projects) => ipcRenderer.invoke("save-projects", projects),
  exportProjects: (projects) => ipcRenderer.invoke("export-projects", projects),
  importProjects: () => ipcRenderer.invoke("import-projects"),

  // System
  copyText: (text) => ipcRenderer.invoke("copy-text", text),
  openPath: (targetPath) => ipcRenderer.invoke("open-path", targetPath),
  selectImages: () => ipcRenderer.invoke("select-images"),
  selectFolder: () => ipcRenderer.invoke("select-folder"),
  showMessageBox: (options) => ipcRenderer.invoke("show-message-box", options),

  // Images on disk
  checkPaths: (paths) => ipcRenderer.invoke("check-paths", paths),
  recheckPaths: (paths) => ipcRenderer.invoke("recheck-paths", paths),
  warmThumbnails: (paths) => ipcRenderer.invoke("warm-thumbnails", paths),

  // Shared library file
  getSyncStatus: () => ipcRenderer.invoke("sync-get-status"),
  chooseLibraryFile: (projects) => ipcRenderer.invoke("sync-choose-file", projects),
  useRecentLibrary: (filePath, projects) =>
    ipcRenderer.invoke("sync-use-recent", filePath, projects),
  forgetRecentLibrary: (filePath) => ipcRenderer.invoke("sync-forget-recent", filePath),
  disconnectLibrary: (options) => ipcRenderer.invoke("sync-disconnect", options),
  onSyncDataChanged: (callback) => subscribe("sync-data-changed", callback),
  onSyncStatus: (callback) => subscribe("sync-status", callback),
});
