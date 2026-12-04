import fs from "node:fs/promises";
import path from "node:path";

import { dialog, ipcMain, shell } from "electron";

import { normalizeOpenPathInput } from "../lib/paths.js";
import {
  forgetLibrary,
  readSettings,
  rememberLibrary,
} from "../lib/settings.js";
import {
  createLibrary,
  readLibrary,
  readScanConfig,
  writeScanConfig,
} from "../vision/library.js";
import { callService, isServiceRunning, serviceLog } from "../vision/sidecar.js";
import {
  canIndex,
  getActiveLibraryPath,
  setActiveLibraryPath,
  visionCacheDir,
} from "../vision/state.js";
import { broadcastStatus, refreshWatcher } from "../serverSync.js";

const describe = async (settings, error = "") => {
  let library = null;
  let problem = error;

  if (settings.libraryPath && !problem) {
    try {
      library = await readLibrary(settings.libraryPath);
    } catch (err) {
      problem = String(err?.message || err);
    }
  }
  const changed = getActiveLibraryPath() !== (library?.path ?? "");
  setActiveLibraryPath(library?.path ?? "");

  // The projects view keeps its list in the library: follow it when it changes.
  if (changed) {
    await refreshWatcher().catch(() => {});
    await broadcastStatus().catch(() => {});
  }

  return {
    library,
    libraryPath: settings.libraryPath,
    recentLibraries: settings.recentLibraries,
    error: problem,
  };
};

/** Tells a running service about the library; a stopped one learns it on start. */
const syncService = async (libraryPath) => {
  if (isServiceRunning() && libraryPath) {
    await callService("POST", "/library/open", { path: libraryPath });
  }
};

const activate = async (libraryPath) => {
  const library = await readLibrary(libraryPath);
  const status = await describe(await rememberLibrary(library.path));
  await syncService(library.path).catch(() => {});
  return status;
};

const activeLibraryPath = async () => {
  const { libraryPath } = await readSettings();
  if (!libraryPath) throw new Error("No library is open");
  await readLibrary(libraryPath);
  return libraryPath;
};

/** Starts the service if needed and makes sure it has the library open. */
const ensureService = async () => {
  const libraryPath = await activeLibraryPath();
  const running = isServiceRunning();
  if (running) {
    try {
      const status = await callService("GET", "/library/status");
      if (status?.library?.path?.toLowerCase() === path.resolve(libraryPath).toLowerCase()) return status;
    } catch {
      // No library open in the service yet.
    }
  }
  return callService("POST", "/library/open", { path: libraryPath });
};

const indexOnly = (handler) => async (...args) => {
  if (!canIndex()) throw new Error("Indexing is not available in this build");
  return handler(...args);
};

const service = (method, route) => async (_event, body) => {
  await ensureService();
  return callService(method, route, body);
};

export const registerVisionIpc = () => {
  /* ------------------------------------------------------------- library */

  ipcMain.handle("library-get-status", async () => describe(await readSettings()));

  ipcMain.handle("library-open", async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: "Open a library (folder with a .projectexplorer file)",
      properties: ["openDirectory"],
    });
    if (canceled || !filePaths?.length) return { cancelled: true };
    return activate(filePaths[0]);
  });

  /** The picked folder itself becomes the library: no subfolder is created. */
  ipcMain.handle("library-create", async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: "Folder for the library (its files are created inside it)",
      buttonLabel: "Use this folder",
      properties: ["openDirectory", "createDirectory"],
    });
    if (canceled || !filePaths?.length) return { cancelled: true };

    const library = await createLibrary(filePaths[0]);
    return activate(library.path);
  });

  ipcMain.handle("library-use-recent", async (_event, libraryPath) =>
    activate(String(libraryPath ?? "")),
  );

  ipcMain.handle("library-forget-recent", async (_event, libraryPath) =>
    describe(await forgetLibrary(libraryPath)),
  );

  ipcMain.handle("library-close", async () => describe(await rememberLibrary("")));

  ipcMain.handle("library-get-scan-config", async () =>
    readScanConfig(await activeLibraryPath()),
  );

  ipcMain.handle(
    "library-save-scan-config",
    indexOnly(async (_event, config) => {
      const libraryPath = await activeLibraryPath();
      const saved = await writeScanConfig(libraryPath, config);
      if (isServiceRunning()) await callService("POST", "/library/reload").catch(() => {});
      return saved;
    }),
  );

  /** Folder picker for scan roots: only ever read, never written. */
  ipcMain.handle("library-pick-scan-root", indexOnly(async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: "Folder with projects to index (read-only)",
      properties: ["openDirectory"],
    });
    return canceled || !filePaths?.length ? null : filePaths[0];
  }));

  /* ------------------------------------------------------------- service */

  ipcMain.handle("vision-status", async () => ensureService());
  ipcMain.handle("vision-service-log", () => serviceLog());
  ipcMain.on("vision-can-index", (event) => {
    event.returnValue = canIndex();
  });

  ipcMain.handle("vision-index-start", indexOnly(service("POST", "/index/start")));
  ipcMain.handle("vision-index-status", service("GET", "/index/status"));
  ipcMain.handle("vision-index-pause", indexOnly(service("POST", "/index/pause")));
  ipcMain.handle("vision-index-resume", indexOnly(service("POST", "/index/resume")));
  ipcMain.handle("vision-index-cancel", indexOnly(service("POST", "/index/cancel")));

  ipcMain.handle("vision-search", service("POST", "/search"));
  ipcMain.handle("vision-search-image", service("POST", "/search/image"));
  ipcMain.handle("vision-search-similar", service("POST", "/search/similar"));
  ipcMain.handle("vision-facets", service("GET", "/facets"));

  ipcMain.handle("vision-image", async (_event, hash) => {
    await ensureService();
    if (!/^[0-9a-f]{32}$/.test(String(hash))) throw new Error("Bad image id");
    return callService("GET", `/image/${hash}`);
  });

  ipcMain.handle("vision-image-ask", async (_event, hash, question) => {
    await ensureService();
    if (!/^[0-9a-f]{32}$/.test(String(hash))) throw new Error("Bad image id");
    return callService("POST", `/image/${hash}/ask`, { question: String(question ?? "") });
  });

  /**
   * Images pasted from the clipboard or dragged from a browser have no file
   * path: they are written to this PC's cache (never to a project folder) and
   * searched from there.
   */
  ipcMain.handle("vision-search-image-bytes", async (_event, bytes, body) => {
    await ensureService();
    const dir = visionCacheDir("queries");
    await fs.mkdir(dir, { recursive: true });
    const target = path.join(dir, `query-${Date.now()}.png`);
    await fs.writeFile(target, Buffer.from(bytes));
    try {
      return await callService("POST", "/search/image", { ...(body ?? {}), path: target });
    } finally {
      fs.unlink(target).catch(() => {});
    }
  });

  /** Opens Explorer with the file selected. Reading only: nothing is changed. */
  ipcMain.handle("vision-show-in-folder", (_event, targetPath) => {
    const normalized = normalizeOpenPathInput(targetPath);
    if (normalized) shell.showItemInFolder(normalized);
    return true;
  });
};
