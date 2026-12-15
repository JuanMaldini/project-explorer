import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { readTextWithRetry, writeFileAtomic } from "../lib/atomicWrite.js";
import { resourcePath } from "../lib/paths.js";
import {
  LIBRARY_DIRS,
  LIBRARY_MARKER,
  NDA_FILE,
  SCAN_CONFIG_FILE,
  TAXONOMY_FILE,
  checkScanRoot,
  createManifest,
  isPathInside,
  normalizeScanConfig,
  parseManifest,
  sanitizeLibraryName,
} from "../../shared/library.js";
import { DEFAULT_NDA_CLIENTS, parseNdaClients } from "../../shared/nda.js";

/**
 * The only door through which the vision section writes from Node. Anything
 * that does not resolve inside the library is refused, whatever the caller
 * thinks it is doing: project folders and the server are read-only.
 */
export const writeInside = async (libraryRoot, relativePath, text) => {
  const target = path.resolve(libraryRoot, relativePath);
  if (!isPathInside(target, libraryRoot)) {
    throw new Error(`Refused to write outside the library: ${target}`);
  }
  await writeFileAtomic(target, text);
  return target;
};

const isDirectory = async (target) => {
  try {
    return (await fs.stat(target)).isDirectory();
  } catch {
    return false;
  }
};

/** Validates a folder as a library and returns `{ path, manifest }`. */
export const readLibrary = async (libraryRoot) => {
  const root = String(libraryRoot ?? "").trim();
  if (!root || !(await isDirectory(root))) throw new Error("The library folder is not reachable");

  let text;
  try {
    text = await readTextWithRetry(path.join(root, LIBRARY_MARKER), 2);
  } catch {
    throw new Error(`That folder is not a library (no ${LIBRARY_MARKER} file)`);
  }

  const manifest = parseManifest(text);
  if (!manifest) throw new Error(`The ${LIBRARY_MARKER} file is damaged or not ours`);
  if (manifest.tooNew) throw new Error("That library was made by a newer version of the app");

  return { path: root, manifest };
};

const exists = async (target) => {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
};

/**
 * Turns the folder the user picked into a library, in place: no subfolder is
 * created. Files already in the folder are left alone, and a config file that
 * is already there is kept rather than overwritten.
 */
export const createLibrary = async (folder) => {
  const root = String(folder ?? "").trim();
  if (!(await isDirectory(root))) throw new Error("That folder is not reachable");
  if (await exists(path.join(root, LIBRARY_MARKER))) return readLibrary(root);

  for (const dir of LIBRARY_DIRS) await fs.mkdir(path.join(root, dir), { recursive: true });

  if (!(await exists(path.join(root, TAXONOMY_FILE)))) {
    const taxonomy = await fs.readFile(resourcePath("vision", "taxonomy.default.json"), "utf8");
    await writeInside(root, TAXONOMY_FILE, taxonomy);
  }
  if (!(await exists(path.join(root, SCAN_CONFIG_FILE)))) {
    await writeInside(root, SCAN_CONFIG_FILE, JSON.stringify(normalizeScanConfig({}), null, 2));
  }

  // The marker goes last: a half-created folder is never mistaken for a library.
  const name = sanitizeLibraryName(path.basename(root)) || "Library";
  const manifest = createManifest({ id: crypto.randomUUID(), name });
  await writeInside(root, LIBRARY_MARKER, JSON.stringify(manifest, null, 2));

  return { path: root, manifest };
};

/**
 * Clients under NDA. The file is created the first time, so the list can be edited
 * in the library; whatever goes wrong with it, the default list still applies.
 */
export const readNdaClients = async (libraryRoot) => {
  try {
    if (!(await exists(path.join(libraryRoot, NDA_FILE)))) {
      await writeInside(libraryRoot, NDA_FILE, JSON.stringify(DEFAULT_NDA_CLIENTS, null, 2));
    }
    return parseNdaClients(await readTextWithRetry(path.join(libraryRoot, NDA_FILE), 2));
  } catch {
    return DEFAULT_NDA_CLIENTS;
  }
};

export const readScanConfig = async (libraryRoot) => {
  try {
    const text = await readTextWithRetry(path.join(libraryRoot, SCAN_CONFIG_FILE), 2);
    return normalizeScanConfig(JSON.parse(text));
  } catch {
    return normalizeScanConfig({});
  }
};

export const writeScanConfig = async (libraryRoot, config) => {
  const next = normalizeScanConfig(config);
  for (const root of next.roots) {
    const problem = checkScanRoot(root, libraryRoot);
    if (problem) throw new Error(`${root}: ${problem}`);
  }
  await writeInside(libraryRoot, SCAN_CONFIG_FILE, JSON.stringify(next, null, 2));
  return next;
};
