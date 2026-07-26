import fs from "node:fs/promises";
import crypto from "node:crypto";

import {
  mergeProjects,
  normalizeProjects,
  readProjectsText,
  serializeProjects,
} from "../../shared/projects.js";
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

/** Resolves which file is currently authoritative. */
export const resolveTarget = async () => {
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

export const localDataPath = localDataJsonPath;
