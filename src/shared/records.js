/**
 * Projects stored inside the library (phase 7): the list that used to live in
 * a loose shared `.json` (vp3d.json) becomes `records/projects.json` inside the
 * library folder. The old file is only ever read: importing copies it into
 * `imports/` first and works from that copy.
 *
 * Pure functions only, shared by the main process and the tests.
 */

import { mergeProjects, normalizeProjects } from "./projects.js";

export const PROJECTS_FILE = "records/projects.json";
export const IMPORTS_DIR = "imports";
export const LAST_IMPORT_FILE = "imports/last-import.json";

const pad = (value) => String(value).padStart(2, "0");

/** `imports/20261023-143005-vp3d.json`: sortable, and never overwrites an earlier copy. */
export const importCopyPath = (sourcePath, date = new Date()) => {
  const base =
    String(sourcePath ?? "")
      .split(/[\\/]/)
      .pop()
      .replace(/[<>:"|?*\u0000-\u001f]/g, "_") || "projects.json";
  const stamp =
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `${IMPORTS_DIR}/${stamp}-${base}`;
};

const byId = (projects) => new Map(projects.map((project) => [project.id, project]));

/**
 * Brings an external project list into the library.
 *
 *   previous — that same source as it was at the last import (null on the first)
 *   incoming — the source now
 *   current  — the library's records now (null when the library has none yet)
 *
 * Only what changed in the source since the last import is applied, so edits
 * made in the library are kept and people still on the old file are not lost.
 */
export const mergeImport = ({ previous, incoming, current }) => {
  const next = normalizeProjects(incoming);
  if (!current) {
    return { projects: next, summary: { added: next.length, updated: 0, removed: 0 } };
  }

  const before = normalizeProjects(current);
  const projects = mergeProjects({
    base: normalizeProjects(previous ?? []),
    local: next,
    remote: before,
  });

  const old = byId(before);
  const now = byId(projects);
  let added = 0;
  let updated = 0;
  for (const project of projects) {
    const was = old.get(project.id);
    if (!was) added += 1;
    else if (JSON.stringify(was) !== JSON.stringify(project)) updated += 1;
  }
  const removed = before.filter((project) => !now.has(project.id)).length;

  return { projects, summary: { added, updated, removed } };
};
