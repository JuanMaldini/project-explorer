import fs from "node:fs/promises";
import path from "node:path";

import { writeFileAtomic } from "./atomicWrite.js";
import { userDataPath } from "./paths.js";

const MAX_RECENT_FILES = 8;

const DEFAULTS = {
  syncEnabled: false,
  /** Full path to the shared library file — any .json, not a fixed name. */
  sharedFilePath: "",
  /** Recently used library files, most recent first. */
  recentFiles: [],
  /** Folder of the vision library (has a `.projectexplorer` at its root). */
  libraryPath: "",
  /** Recently opened vision libraries, most recent first. */
  recentLibraries: [],
};

const settingsPath = () => userDataPath("settings.json");

const cleanList = (value) =>
  (Array.isArray(value) ? value : [])
    .map((entry) => String(entry ?? ""))
    .filter(Boolean)
    .slice(0, MAX_RECENT_FILES);

const withRecent = (list, target) => [
  target,
  ...list.filter((entry) => entry.toLowerCase() !== target.toLowerCase()),
];

/**
 * Older versions stored a *folder* and assumed the file inside was called
 * `data.json`. Convert that to a file path once, so nobody has to reconfigure
 * anything after updating.
 */
const migrate = (raw) => {
  const settings = { ...DEFAULTS, ...(raw && typeof raw === "object" ? raw : {}) };

  if (raw?.serverSyncFolderPath && !settings.sharedFilePath) {
    settings.sharedFilePath = path.join(String(raw.serverSyncFolderPath), "data.json");
  }
  if (typeof raw?.serverSyncEnabled === "boolean" && raw?.syncEnabled === undefined) {
    settings.syncEnabled = raw.serverSyncEnabled;
  }

  delete settings.serverSyncFolderPath;
  delete settings.serverSyncEnabled;

  settings.recentFiles = cleanList(settings.recentFiles);
  settings.recentLibraries = cleanList(settings.recentLibraries);
  settings.libraryPath = String(settings.libraryPath ?? "");

  return settings;
};

export const readSettings = async () => {
  try {
    return migrate(JSON.parse(await fs.readFile(settingsPath(), "utf8")));
  } catch {
    return { ...DEFAULTS };
  }
};

export const writeSettings = async (next) => {
  const safe = migrate(next);
  await writeFileAtomic(settingsPath(), JSON.stringify(safe, null, 2));
  return safe;
};

export const patchSettings = async (patch) =>
  writeSettings({ ...(await readSettings()), ...patch });

/** Keeps the most recent libraries at hand so switching is two clicks. */
export const rememberRecentFile = async (filePath) => {
  const target = String(filePath ?? "").trim();
  if (!target) return readSettings();

  const settings = await readSettings();
  return writeSettings({ ...settings, recentFiles: withRecent(settings.recentFiles, target) });
};

export const forgetRecentFile = async (filePath) => {
  const target = String(filePath ?? "").trim().toLowerCase();
  const settings = await readSettings();

  return writeSettings({
    ...settings,
    recentFiles: settings.recentFiles.filter(
      (entry) => entry.toLowerCase() !== target,
    ),
  });
};

/** Makes `libraryPath` the active vision library and puts it first in the recents. */
export const rememberLibrary = async (libraryPath) => {
  const target = String(libraryPath ?? "").trim();
  const settings = await readSettings();
  if (!target) return writeSettings({ ...settings, libraryPath: "" });

  return writeSettings({
    ...settings,
    libraryPath: target,
    recentLibraries: withRecent(settings.recentLibraries, target),
  });
};

export const forgetLibrary = async (libraryPath) => {
  const target = String(libraryPath ?? "").trim().toLowerCase();
  const settings = await readSettings();

  return writeSettings({
    ...settings,
    libraryPath: settings.libraryPath.toLowerCase() === target ? "" : settings.libraryPath,
    recentLibraries: settings.recentLibraries.filter(
      (entry) => entry.toLowerCase() !== target,
    ),
  });
};
