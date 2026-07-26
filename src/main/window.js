import path from "node:path";
import fsSync from "node:fs";

import { BrowserWindow, Menu, app, shell } from "electron";

let mainWindow = null;

const resolveWindowIcon = () => {
  const candidates = [
    path.join(process.resourcesPath ?? "", "app.png"),
    path.join(app.getAppPath(), "electron", "assets", "app.png"),
    path.join(app.getAppPath(), "out", "renderer", "icons", "Logo.png"),
  ];

  return candidates.find((candidate) => {
    try {
      return Boolean(candidate) && fsSync.existsSync(candidate);
    } catch {
      return false;
    }
  });
};

export const createWindow = () => {
  Menu.setApplicationMenu(null);

  const icon = resolveWindowIcon();

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: "#0a0f14",
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      devTools: !app.isPackaged,
      // Local images travel through the app-img:// protocol, so web security
      // stays on in development as well.
      webSecurity: true,
    },
  });

  // Avoids the white flash before React paints the dark UI.
  mainWindow.once("ready-to-show", () => mainWindow.show());

  if (!app.isPackaged) {
    // Surface renderer problems in the terminal instead of only in DevTools.
    mainWindow.webContents.on("console-message", (_event, level, message) => {
      if (level >= 2) console.log(`[renderer] ${message}`);
    });
    mainWindow.webContents.on("did-fail-load", (_event, code, description) => {
      console.error(`[renderer] failed to load: ${description} (${code})`);
    });
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });

  const devServerUrl = process.env.ELECTRON_RENDERER_URL;
  if (!app.isPackaged && devServerUrl) {
    mainWindow.loadURL(devServerUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
  }

  return mainWindow;
};

export const getMainWindow = () => mainWindow;
