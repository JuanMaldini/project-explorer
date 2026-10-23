import fs from "node:fs/promises";
import path from "node:path";

import { BrowserWindow } from "electron";
import chokidar from "chokidar";

import { readTextWithRetry } from "./lib/atomicWrite.js";
import { activeRecordsFile, isSelfEcho, resolveTarget, setBaseSnapshot } from "./lib/dataStore.js";
import { readProjectsText } from "../shared/projects.js";
import { LAST_IMPORT_FILE } from "../shared/records.js";
import { patchSettings, readSettings } from "./lib/settings.js";
import { getActiveLibraryPath } from "./vision/state.js";

let watcher = null;
let watchedPath = "";

const broadcast = (channel, payload) => {
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      win.webContents.send(channel, payload);
    } catch {
      // Window went away mid-broadcast.
    }
  }
};

export const stopWatcher = async () => {
  if (watcher) {
    try {
      await watcher.close();
    } catch {
      // Ignore close failures.
    }
  }
  watcher = null;
  watchedPath = "";
};

const readLastImport = async (libraryPath) => {
  try {
    return JSON.parse(await fs.readFile(path.join(libraryPath, LAST_IMPORT_FILE), "utf8"));
  } catch {
    return null;
  }
};

/**
 * Where the projects view reads and writes:
 *   mode "library" — `records/projects.json` inside the open library
 *   mode "shared"  — a loose shared .json (the pre-library way, e.g. vp3d.json)
 *   mode "local"   — this PC only
 * `importSource` is the shared file a library can import from.
 */
export const syncStatus = async (extra = {}) => {
  const settings = await readSettings();
  const libraryPath = getActiveLibraryPath();
  const records = await activeRecordsFile();
  const sharedFile = String(settings.sharedFilePath || "");

  const base = {
    libraryPath,
    importSource: sharedFile,
    recentFiles: settings.recentFiles ?? [],
  };

  if (records) {
    return {
      ...base,
      mode: "library",
      enabled: true,
      filePath: records,
      fileName: path.basename(records),
      lastImport: await readLastImport(libraryPath),
      ...extra,
    };
  }

  return {
    ...base,
    mode: settings.syncEnabled && sharedFile ? "shared" : "local",
    enabled: Boolean(settings.syncEnabled),
    filePath: sharedFile,
    fileName: path.basename(sharedFile),
    lastImport: null,
    ...extra,
  };
};

export const broadcastStatus = async (extra = {}) => {
  broadcast("sync-status", await syncStatus(extra));
};

export const disableSync = async ({ reason } = {}) => {
  await stopWatcher();
  const settings = await patchSettings({ syncEnabled: false });

  await broadcastStatus({ type: reason ? "error" : "disabled", message: reason || "" });

  return settings;
};

/** Watches the exact file the user picked, whatever it is called. */
export const startWatcher = async (filePath) => {
  const target = String(filePath ?? "");
  if (!target) throw new Error("Missing library file path");

  await stopWatcher();
  watchedPath = target;

  // The library's own records are not "sync": losing them must not flip the
  // old shared-file setting, it only stops listening until the next refresh.
  const lost = async (reason) => {
    if (await activeRecordsFile().catch(() => "")) {
      await stopWatcher();
      await broadcastStatus({
        type: "error",
        message: "Lost connection to the library's project records.",
      });
      return;
    }
    await disableSync({ reason });
  };

  const name = path.basename(target).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  watcher = chokidar.watch(target, {
    ignoreInitial: true,
    // Network shares do not deliver reliable change events; poll instead.
    usePolling: true,
    interval: 500,
    awaitWriteFinish: { stabilityThreshold: 1500, pollInterval: 100 },
    ignored: new RegExp(`${name}\\.(tmp|lock)`),
  });

  watcher.on("change", async () => {
    try {
      const text = await readTextWithRetry(target, 3);
      if (isSelfEcho(text)) return;

      // Someone else changed the shared file: it becomes our new merge base.
      setBaseSnapshot(readProjectsText(text));

      broadcast("sync-data-changed", { filePath: target, text });
    } catch {
      await lost("Lost connection to the shared library file. Switched back to local mode.");
    }
  });

  watcher.on("unlink", async () => {
    await lost(
      "The shared library file was removed or became unavailable. Switched back to local mode.",
    );
  });

  watcher.on("error", async () => {
    await lost("Sync watcher error. Switched back to local mode.");
  });
};

let refreshChain = Promise.resolve();

/**
 * Points the watcher at whichever file is authoritative right now. Runs one at
 * a time: start-up and opening a library can race, and the last word must be
 * the current target, not whichever finished last.
 */
export const refreshWatcher = () => {
  const run = refreshChain.then(async () => {
    const target = await resolveTarget();
    if (!target.shared) {
      await stopWatcher();
      return;
    }
    if (watcher && watchedPath === target.filePath) return;
    await fs.access(target.filePath);
    await startWatcher(target.filePath);
  });
  refreshChain = run.catch(() => {});
  return run;
};

/** Reconnects the watcher on launch if sync was left enabled. */
export const restoreSync = async () => {
  try {
    await refreshWatcher();
  } catch {
    await disableSync({
      reason: "Could not reconnect to the shared library on startup. Working locally.",
    });
  }
};
