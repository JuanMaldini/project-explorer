import fs from "node:fs/promises";
import path from "node:path";

import { dialog, ipcMain } from "electron";

import { readTextWithRetry, writeFileAtomic } from "../lib/atomicWrite.js";
import { activeRecordsFile, localDataPath, setBaseSnapshot } from "../lib/dataStore.js";
import {
  forgetRecentFile,
  patchSettings,
  readSettings,
  rememberRecentFile,
} from "../lib/settings.js";
import {
  normalizeProjects,
  readProjectsText,
  serializeProjects,
} from "../../shared/projects.js";
import { broadcastStatus, disableSync, startWatcher, syncStatus } from "../serverSync.js";

/** Once the library keeps the projects, a loose shared file is never written again. */
const assertNoLibraryRecords = async () => {
  if (await activeRecordsFile()) {
    throw new Error("This library keeps its own projects. Use Import to bring in another file.");
  }
};

/** Refuses a file we cannot write to before committing to it. */
const assertWritable = async (filePath) => {
  const folder = path.dirname(filePath);

  try {
    const stat = await fs.stat(folder);
    if (!stat.isDirectory()) throw new Error("Not a folder");
  } catch {
    throw new Error("That folder is not accessible");
  }

  const probePath = path.join(folder, `.pe-probe.${process.pid}.${Date.now()}`);
  try {
    await writeFileAtomic(probePath, "ok");
    await fs.unlink(probePath);
  } catch {
    throw new Error("No write permission in that folder");
  }
};

/**
 * Connects to a library file, creating it from the current projects if it does
 * not exist yet. Shared by the "choose a file" and "recent file" paths.
 */
const connectTo = async (filePath, initialProjects) => {
  await assertNoLibraryRecords();
  await assertWritable(filePath);

  try {
    await fs.access(filePath);
  } catch {
    await writeFileAtomic(filePath, serializeProjects(normalizeProjects(initialProjects)));
  }

  await patchSettings({ syncEnabled: true, sharedFilePath: filePath });
  await rememberRecentFile(filePath);
  await startWatcher(filePath);

  const text = await readTextWithRetry(filePath, 3);
  setBaseSnapshot(readProjectsText(text));

  await broadcastStatus({ type: "enabled" });

  return { ...(await syncStatus()), text };
};

export const registerSyncIpc = () => {
  ipcMain.handle("sync-get-status", () => syncStatus());

  /**
   * One dialog for both cases: pick an existing .json in the shared folder, or
   * type a new name and have it created. A save dialog does both; an open
   * dialog could only do the first.
   */
  ipcMain.handle("sync-choose-file", async (_event, initialProjects) => {
    await assertNoLibraryRecords();
    const settings = await readSettings();

    const { canceled, filePath } = await dialog.showSaveDialog({
      title: "Choose or create a shared library file",
      buttonLabel: "Use this file",
      defaultPath: settings.sharedFilePath || "projects.json",
      filters: [{ name: "JSON", extensions: ["json"] }],
      properties: ["showOverwriteConfirmation", "createDirectory"],
    });

    if (canceled || !filePath) return { cancelled: true };

    return connectTo(filePath, initialProjects);
  });

  ipcMain.handle("sync-use-recent", async (_event, filePath, initialProjects) => {
    const target = String(filePath ?? "");
    if (!target) return { cancelled: true };

    try {
      await fs.access(target);
    } catch {
      await forgetRecentFile(target);
      throw new Error("That library file is no longer reachable");
    }

    return connectTo(target, initialProjects);
  });

  ipcMain.handle("sync-forget-recent", async (_event, filePath) => {
    await forgetRecentFile(filePath);
    await broadcastStatus();
    return syncStatus();
  });

  ipcMain.handle("sync-disconnect", async (_event, options) => {
    await assertNoLibraryRecords();
    const copyToLocal = options?.copyToLocal !== false;
    const settings = await readSettings();

    let copiedText = "";
    if (copyToLocal && settings.sharedFilePath) {
      try {
        copiedText = await readTextWithRetry(settings.sharedFilePath, 3);
        await writeFileAtomic(localDataPath(), copiedText);
      } catch {
        // Share unreachable: still disconnect, the renderer keeps its state.
      }
    }

    await disableSync();
    setBaseSnapshot([]);

    return { ...(await syncStatus()), text: copiedText };
  });
};
