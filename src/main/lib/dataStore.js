import fs from "node:fs/promises";
import crypto from "node:crypto";
import path from "node:path";

import {
  mergeProjects,
  normalizeProjects,
  readProjectsText,
  serializeProjects,
} from "../../shared/projects.js";
import { PROJECTS_FILE } from "../../shared/records.js";
import { getActiveLibraryPath } from "../vision/state.js";
import { readTextWithRetry, writeFileAtomic } from "./atomicWrite.js";
import { withLock } from "./lock.js";
import { readSettings } from "./settings.js";
import { resourcePath, userDataPath } from "./paths.js";

const localDataJsonPath = () => userDataPath("data.json");

/**
 * The shared file as this PC last saw it. It is the "base" of the three-way
 * merge: the difference between it and what the renderer sends is exactly
 * what this PC changed, and nothing else gets written.
 */
let baseSnapshot = [];

/** Hash of our own last write, so the watcher can ignore its own echo. */
let lastWrittenHash = "";
let lastWrittenAt = 0;

const hashText = (text) =>
  crypto.createHash("sha256").update(String(text ?? ""), "utf8").digest("hex");

export const isSelfEcho = (text) =>
  hashText(text) === lastWrittenHash && Date.now() - lastWrittenAt < 2500;

const rememberWrite = (text, projects) => {
  lastWrittenHash = hashText(text);
  lastWrittenAt = Date.now();
  baseSnapshot = projects;
};

export const setBaseSnapshot = (projects) => {
  baseSnapshot = normalizeProjects(projects);
};

/**
 * `<library>/records/projects.json`, when the open library keeps its own
 * projects. From then on the old shared file is never written again.
 */
export const activeRecordsFile = async () => {
  const library = getActiveLibraryPath();
  if (!library) return "";
  const filePath = path.join(library, PROJECTS_FILE);
  try {
    await fs.access(filePath);
    return filePath;
  } catch {
    return "";
  }
};

/** Resolves which file is currently authoritative. */
export const resolveTarget = async () => {
  const records = await activeRecordsFile();
  if (records) return { shared: true, library: true, filePath: records };

  const settings = await readSettings();
  const filePath = String(settings.sharedFilePath || "");
  const shared = Boolean(settings.syncEnabled && filePath);

  return shared
    ? { shared: true, filePath }
    : { shared: false, filePath: localDataJsonPath() };
};

/** Local file, seeded from the bundled resources copy the very first time. */
const readLocalText = async () => {
  const filePath = localDataJsonPath();
  try {
    return await fs.readFile(filePath, "utf8");
  } catch {
    let seed = "[]";
    try {
      seed = await fs.readFile(resourcePath("data.json"), "utf8");
    } catch {
      // No bundled seed: start empty.
    }
    await writeFileAtomic(filePath, seed);
    return seed;
  }
};

export const readDataJsonText = async () => {
  const target = await resolveTarget();

  if (!target.shared) return readLocalText();

  const text = await readTextWithRetry(target.filePath, 3);
  baseSnapshot = readProjectsText(text);
  return text;
};

/**
 * Persists the renderer's project list.
 *
 * Local mode is a straight atomic write. Shared mode takes a cross-machine
 * lock, re-reads the file, merges this PC's changes into it and writes the
 * result — so a stale client can no longer wipe other people's projects.
 */
export const saveProjects = async (incoming) => {
  const local = normalizeProjects(incoming);
  const target = await resolveTarget();

  if (!target.shared) {
    const text = serializeProjects(local);
    await writeFileAtomic(target.filePath, text);
    rememberWrite(text, local);
    return { saved: true, projects: local, merged: false };
  }

  return withLock(`${target.filePath}.lock`, async (locked) => {
    let remote = [];
    let remoteReadable = true;
    try {
      remote = readProjectsText(await readTextWithRetry(target.filePath, 3));
    } catch {
      // The shared file is unreadable or missing: fall back to writing ours.
      remoteReadable = false;
    }

    const projects = remoteReadable
      ? mergeProjects({ base: baseSnapshot, local, remote })
      : local;

    const text = serializeProjects(projects);
    await writeFileAtomic(target.filePath, text);
    rememberWrite(text, projects);

    return { saved: true, projects, merged: remoteReadable, locked };
  });
};

/** Import replaces the whole list on purpose — no merge. */
export const replaceProjects = async (incoming) => {
  const projects = normalizeProjects(incoming);
  const target = await resolveTarget();
  const text = serializeProjects(projects);

  if (target.shared) {
    await withLock(`${target.filePath}.lock`, () =>
      writeFileAtomic(target.filePath, text),
    );
  } else {
    await writeFileAtomic(target.filePath, text);
  }

  rememberWrite(text, projects);
  return projects;
};

/**
 * Rewrites the library's project records under the lock: `update` receives
 * what is on disk (null when there is no file yet) and returns the new list.
 */
export const updateRecords = async (filePath, update) =>
  withLock(`${filePath}.lock`, async () => {
    let current = null;
    try {
      current = readProjectsText(await readTextWithRetry(filePath, 3));
    } catch (err) {
      if (err?.code !== "ENOENT") throw err;
    }

    const projects = normalizeProjects(await update(current));
    const text = serializeProjects(projects);
    await writeFileAtomic(filePath, text);
    rememberWrite(text, projects);
    return { projects, text };
  });

export const localDataPath = localDataJsonPath;
