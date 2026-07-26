import fs from "node:fs/promises";
import path from "node:path";

import { BrowserWindow } from "electron";
import chokidar from "chokidar";

import { readTextWithRetry } from "./lib/atomicWrite.js";
import { isSelfEcho, setBaseSnapshot } from "./lib/dataStore.js";
import { readProjectsText } from "../shared/projects.js";
import { patchSettings, readSettings } from "./lib/settings.js";

let watcher = null;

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
};

const statusPayload = (settings, extra = {}) => ({
  enabled: Boolean(settings.syncEnabled),
  filePath: String(settings.sharedFilePath || ""),
  fileName: path.basename(String(settings.sharedFilePath || "")),
  recentFiles: settings.recentFiles ?? [],
  ...extra,
});

export const broadcastStatus = async (extra = {}) => {
  broadcast("sync-status", statusPayload(await readSettings(), extra));
};

export const disableSync = async ({ reason } = {}) => {
  await stopWatcher();
  const settings = await patchSettings({ syncEnabled: false });

  broadcast(
    "sync-status",
    statusPayload(settings, {
      type: reason ? "error" : "disabled",
      message: reason || "",
    }),
  );

  return settings;
};

/** Watches the exact file the user picked, whatever it is called. */
export const startWatcher = async (filePath) => {
  const target = String(filePath ?? "");
  if (!target) throw new Error("Missing library file path");

  await stopWatcher();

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
      await disableSync({
        reason:
          "Lost connection to the shared library file. Switched back to local mode.",
      });
    }
  });

  watcher.on("unlink", async () => {
    await disableSync({
      reason:
        "The shared library file was removed or became unavailable. Switched back to local mode.",
    });
  });

  watcher.on("error", async () => {
    await disableSync({ reason: "Sync watcher error. Switched back to local mode." });
  });
};

/** Reconnects the watcher on launch if sync was left enabled. */
export const restoreSync = async () => {
  try {
    const settings = await readSettings();
    if (!settings.syncEnabled || !settings.sharedFilePath) return;

    await fs.access(settings.sharedFilePath);
    await startWatcher(settings.sharedFilePath);
  } catch {
    await disableSync({
      reason: "Could not reconnect to the shared library on startup. Working locally.",
    });
  }
};
