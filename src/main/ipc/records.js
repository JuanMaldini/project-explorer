import fs from "node:fs/promises";
import path from "node:path";

import { dialog, ipcMain } from "electron";

import { activeRecordsFile, setBaseSnapshot, updateRecords } from "../lib/dataStore.js";
import { readSettings } from "../lib/settings.js";
import { comparablePath, isPathInside } from "../../shared/library.js";
import { readProjectsText } from "../../shared/projects.js";
import {
  LAST_IMPORT_FILE,
  PROJECTS_FILE,
  importCopyPath,
  mergeImport,
} from "../../shared/records.js";
import { broadcastStatus, refreshWatcher, syncStatus } from "../serverSync.js";
import { writeInside } from "../vision/library.js";
import { getActiveLibraryPath } from "../vision/state.js";

const openLibrary = () => {
  const libraryPath = getActiveLibraryPath();
  if (!libraryPath) throw new Error("No library is open");
  return libraryPath;
};

const recordsPath = (libraryPath) => {
  const target = path.join(libraryPath, PROJECTS_FILE);
  if (!isPathInside(target, libraryPath)) throw new Error("Refused to write outside the library");
  return target;
};

const readJson = async (filePath) => {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8"));
  } catch {
    return null;
  }
};

/**
 * The source as it was at the previous import of that same file, read back
 * from the library's own copy. Without it every re-import would look like
 * "everything changed" and overwrite edits made in the library.
 */
const previousImportOf = async (libraryPath, sourcePath) => {
  const last = await readJson(path.join(libraryPath, LAST_IMPORT_FILE));
  if (!last?.copy || comparablePath(last.source) !== comparablePath(sourcePath)) return null;

  const copy = path.resolve(libraryPath, last.copy);
  if (!isPathInside(copy, libraryPath)) return null;
  try {
    return readProjectsText(await fs.readFile(copy, "utf8"));
  } catch {
    return null;
  }
};

/** After the records change, the projects view and the watcher follow them. */
const finish = async (projects, text, extra = {}) => {
  setBaseSnapshot(projects);
  await refreshWatcher().catch(() => {});
  await broadcastStatus();
  return { ...(await syncStatus()), text, ...extra };
};

export const registerRecordsIpc = () => {
  /**
   * Brings a project list (vp3d.json or any export) into the open library.
   * The source is only read: it is copied into `imports/` and merged from there.
   */
  ipcMain.handle("records-import", async (_event, sourcePath) => {
    const libraryPath = openLibrary();

    let source = String(sourcePath ?? "").trim();
    if (!source) {
      const settings = await readSettings();
      const { canceled, filePaths } = await dialog.showOpenDialog({
        title: "Project list to import into the library (only read)",
        defaultPath: settings.sharedFilePath || undefined,
        properties: ["openFile"],
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (canceled || !filePaths?.length) return { cancelled: true };
      source = filePaths[0];
    }

    const target = recordsPath(libraryPath);
    if (comparablePath(source) === comparablePath(target)) {
      throw new Error("That is the library's own project file");
    }

    const raw = await fs.readFile(source, "utf8");
    let incoming;
    try {
      incoming = readProjectsText(raw);
    } catch {
      throw new Error("That file is not a valid project list");
    }

    const previous = await previousImportOf(libraryPath, source);
    const copy = importCopyPath(source);
    await writeInside(libraryPath, copy, raw);

    let summary = null;
    const { projects, text } = await updateRecords(target, (current) => {
      const result = mergeImport({ previous, incoming, current });
      summary = result.summary;
      return result.projects;
    });

    await writeInside(
      libraryPath,
      LAST_IMPORT_FILE,
      JSON.stringify(
        { source, copy, importedAt: new Date().toISOString(), count: incoming.length },
        null,
        2,
      ),
    );

    return finish(projects, text, { summary });
  });

  /** Starts the library's own project list empty, leaving any other file alone. */
  ipcMain.handle("records-start-empty", async () => {
    const libraryPath = openLibrary();
    if (await activeRecordsFile()) return syncStatus();

    const { projects, text } = await updateRecords(
      recordsPath(libraryPath),
      (current) => current ?? [],
    );
    return finish(projects, text);
  });
};
