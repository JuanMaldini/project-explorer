import { clipboard, dialog, ipcMain, shell } from "electron";

import { normalizeOpenPathInput } from "../lib/paths.js";

const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "webp", "gif", "bmp", "avif", "tif", "tiff"];

export const registerDialogIpc = () => {
  ipcMain.handle("show-message-box", async (_event, options) => {
    const safe = options && typeof options === "object" ? options : {};
    const type = ["error", "warning", "info"].includes(safe.type) ? safe.type : "info";

    return dialog.showMessageBox({
      type,
      title: String(safe.title ?? "Project Explorer"),
      message: String(safe.message ?? ""),
      detail: String(safe.detail ?? ""),
    });
  });

  ipcMain.handle("copy-text", (_event, text) => {
    clipboard.writeText(String(text ?? ""));
    return true;
  });

  ipcMain.handle("open-path", async (_event, targetPath) => {
    const normalized = normalizeOpenPathInput(targetPath);
    if (!normalized) return false;

    const error = await shell.openPath(normalized);
    if (error) throw new Error(error);
    return true;
  });

  /** Multi-selection: a project usually has several views to add at once. */
  ipcMain.handle("select-images", async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: "Select images",
      properties: ["openFile", "multiSelections"],
      filters: [
        { name: "Images", extensions: IMAGE_EXTENSIONS },
        { name: "All Files", extensions: ["*"] },
      ],
    });

    return canceled ? [] : (filePaths ?? []);
  });

  /** The project's own folder, the one the "Open folder" action uses. */
  ipcMain.handle("select-folder", async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      properties: ["openDirectory"],
    });

    return canceled || !filePaths?.length ? null : filePaths[0];
  });
};
