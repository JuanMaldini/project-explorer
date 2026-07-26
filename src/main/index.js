import path from "node:path";

import { app } from "electron";

import { registerDataIpc } from "./ipc/data.js";
import { registerDialogIpc } from "./ipc/dialogs.js";
import { registerMediaIpc } from "./ipc/media.js";
import { registerSyncIpc } from "./ipc/sync.js";
import {
  registerAppImageProtocol,
  registerAppImageScheme,
} from "./protocol/appImage.js";
import { restoreSync, stopWatcher } from "./serverSync.js";
import { pruneThumbnailCache } from "./lib/thumbnails.js";
import { createWindow, getMainWindow } from "./window.js";

// Keep user data in a stable, predictable folder across versions.
// PE_USER_DATA points it somewhere else, which is how a second library can be
// opened side by side without touching the real one.
const userDataDir =
  process.env.PE_USER_DATA || path.join(app.getPath("appData"), "ProjectExplorer");
app.setPath("userData", userDataDir);
app.commandLine.appendSwitch("disk-cache-dir", path.join(userDataDir, "Cache"));
app.commandLine.appendSwitch("disable-gpu-shader-disk-cache");

if (process.platform === "win32") {
  // Makes Windows group the windows under our own taskbar icon.
  app.setAppUserModelId("com.projectexplorer.app");
}

// Two copies writing the same library file would fight each other.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  registerAppImageScheme();

  app.on("second-instance", () => {
    const win = getMainWindow();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(async () => {
    registerAppImageProtocol();
    registerDataIpc();
    registerDialogIpc();
    registerMediaIpc();
    registerSyncIpc();

    createWindow();

    await restoreSync();
    pruneThumbnailCache().catch(() => {});
  });

  app.on("window-all-closed", async () => {
    await stopWatcher();
    app.quit();
  });
}
