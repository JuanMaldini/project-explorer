import { ipcMain } from "electron";

import { checkPaths, clearStatusCache } from "../lib/pathStatus.js";
import { warmThumbnails } from "../lib/thumbnails.js";

export const registerMediaIpc = () => {
  /** `{ "<path>": "ok" | "missing" | "unreachable" }` */
  ipcMain.handle("check-paths", async (_event, paths) => {
    if (!Array.isArray(paths)) return {};
    return checkPaths(paths, { priority: true });
  });

  /** Forces a fresh look at the disk, behind the "recheck library" action. */
  ipcMain.handle("recheck-paths", async (_event, paths) => {
    clearStatusCache();
    if (!Array.isArray(paths)) return {};
    return checkPaths(paths, { priority: true });
  });

  /** The renderer reports what is on screen so previews are ready in advance. */
  ipcMain.handle("warm-thumbnails", (_event, paths) =>
    warmThumbnails(Array.isArray(paths) ? paths : []),
  );
};
