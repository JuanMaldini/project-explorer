import fs from "node:fs/promises";

import { dialog, ipcMain } from "electron";

import { writeFileAtomic } from "../lib/atomicWrite.js";
import {
  readDataJsonText,
  replaceProjects,
  saveProjects,
} from "../lib/dataStore.js";
import { normalizeProjects, parseProjectsText, serializeProjects } from "../../shared/projects.js";

export const registerDataIpc = () => {
  ipcMain.handle("read-data-json", () => readDataJsonText());

  /**
   * Returns the list that was actually written. In shared mode that may differ
   * from what was sent (other people's changes were merged in), and the
   * renderer adopts the result so both stay in step.
   */
  ipcMain.handle("save-projects", async (_event, projects) => {
    if (!Array.isArray(projects)) throw new Error("save-projects expects an array");
    return saveProjects(projects);
  });

  ipcMain.handle("export-projects", async (_event, projects) => {
    if (!Array.isArray(projects)) throw new Error("export-projects expects an array");

    const { canceled, filePath } = await dialog.showSaveDialog({
      title: "Export projects",
      defaultPath: "project-explorer-export.json",
      filters: [{ name: "JSON", extensions: ["json"] }],
    });

    if (canceled || !filePath) return false;

    await writeFileAtomic(filePath, serializeProjects(normalizeProjects(projects)));
    return true;
  });

  ipcMain.handle("import-projects", async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: "Import projects",
      properties: ["openFile"],
      filters: [{ name: "JSON", extensions: ["json"] }],
    });

    if (canceled || !filePaths?.length) return null;

    let parsed;
    try {
      parsed = parseProjectsText(await fs.readFile(filePaths[0], "utf8"));
    } catch {
      throw new Error("Selected file is not valid JSON");
    }

    if (!Array.isArray(parsed)) {
      throw new Error("Imported JSON must be an array of projects");
    }

    // Import deliberately replaces the active data source instead of merging.
    return replaceProjects(parsed);
  });
};
