import { contextBridge, ipcRenderer, webUtils } from "electron";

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
  // Projects kept inside the library (records/projects.json)
  importIntoLibrary: (sourcePath) => ipcRenderer.invoke("records-import", sourcePath),
  startLibraryRecords: () => ipcRenderer.invoke("records-start-empty"),
  onSyncDataChanged: (callback) => subscribe("sync-data-changed", callback),
  onSyncStatus: (callback) => subscribe("sync-status", callback),

  // Vision library (the folder with a .projectexplorer file)
  vision: {
    getLibraryStatus: () => ipcRenderer.invoke("library-get-status"),
    openLibrary: () => ipcRenderer.invoke("library-open"),
    createLibrary: () => ipcRenderer.invoke("library-create"),
    useRecentLibrary: (libraryPath) => ipcRenderer.invoke("library-use-recent", libraryPath),
    forgetRecentLibrary: (libraryPath) =>
      ipcRenderer.invoke("library-forget-recent", libraryPath),
    closeLibrary: () => ipcRenderer.invoke("library-close"),
    getScanConfig: () => ipcRenderer.invoke("library-get-scan-config"),
    saveScanConfig: (config) => ipcRenderer.invoke("library-save-scan-config", config),
    pickScanRoot: () => ipcRenderer.invoke("library-pick-scan-root"),

    // Python vision service. Indexing exists only in dev builds.
    canIndex: ipcRenderer.sendSync("vision-can-index") === true,
    getStatus: () => ipcRenderer.invoke("vision-status"),
    getServiceLog: () => ipcRenderer.invoke("vision-service-log"),
    startIndex: (options) => ipcRenderer.invoke("vision-index-start", options),
    getIndexStatus: () => ipcRenderer.invoke("vision-index-status"),
    pauseIndex: () => ipcRenderer.invoke("vision-index-pause"),
    resumeIndex: () => ipcRenderer.invoke("vision-index-resume"),
    cancelIndex: () => ipcRenderer.invoke("vision-index-cancel"),
    search: (query) => ipcRenderer.invoke("vision-search", query),
    searchByImage: (query) => ipcRenderer.invoke("vision-search-image", query),
    searchByImageBytes: (bytes, query) =>
      ipcRenderer.invoke("vision-search-image-bytes", bytes, query),
    searchSimilar: (query) => ipcRenderer.invoke("vision-search-similar", query),
    getFacets: () => ipcRenderer.invoke("vision-facets"),
    getImage: (hash) => ipcRenderer.invoke("vision-image", hash),
    askImage: (hash, question) => ipcRenderer.invoke("vision-image-ask", hash, question),
    showInFolder: (targetPath) => ipcRenderer.invoke("vision-show-in-folder", targetPath),
    /** Real path of a dropped file (empty for images dragged from a browser). */
    pathForFile: (file) => {
      try {
        return webUtils.getPathForFile(file) || "";
      } catch {
        return "";
      }
    },
  },
});
