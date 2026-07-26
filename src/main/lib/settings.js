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
};

const settingsPath = () => userDataPath("settings.json");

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

  settings.recentFiles = (
    Array.isArray(settings.recentFiles) ? settings.recentFiles : []
  )
    .map((entry) => String(entry ?? ""))
    .filter(Boolean)
    .slice(0, MAX_RECENT_FILES);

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
  const recentFiles = [
    target,
    ...settings.recentFiles.filter(
      (entry) => entry.toLowerCase() !== target.toLowerCase(),
    ),
  ].slice(0, MAX_RECENT_FILES);

  return writeSettings({ ...settings, recentFiles });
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
