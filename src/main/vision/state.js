import os from "node:os";
import path from "node:path";

import { app } from "electron";

/** The open library, kept in memory so the image protocol can check paths without disk reads. */
let activeLibraryPath = "";

export const setActiveLibraryPath = (value) => {
  activeLibraryPath = String(value ?? "");
};

export const getActiveLibraryPath = () => activeLibraryPath;

/** This PC's cache for the vision section. Must match `local_root()` in vision-service. */
export const visionLocalRoot = () =>
  process.env.PE_VISION_LOCAL ||
  path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "ProjectExplorer");

export const visionCacheDir = (...segments) => path.join(visionLocalRoot(), "vision", ...segments);

/**
 * Indexing only exists in development builds (`npm run dev` on the indexing
 * PC). The installed app only searches what that PC published.
 */
export const canIndex = () => !app.isPackaged;
