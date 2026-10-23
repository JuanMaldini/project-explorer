/**
 * Tests for importing a shared project file into the library.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { getProjectCode, normalizeProject } from "./projects.js";
import { importCopyPath, mergeImport } from "./records.js";

const p = (id, title, extra = {}) => ({ id, title, path: "", images: [], category: [], tag: [], ...extra });

test("getProjectCode reads the code from title, folder or images", () => {
  assert.equal(getProjectCode({ title: "ARC029- Sala de Espera" }), "ARC029");
  assert.equal(getProjectCode({ title: "Lobby", path: "\\\\server\\Jobs3\\GLO004-TED" }), "GLO004");
  assert.equal(getProjectCode({ title: "x", images: ["C:\\r\\Preview SNC024-View 1.jpg"] }), "SNC024");
  assert.equal(getProjectCode({ title: "no code" }), "");
  assert.equal(normalizeProject({ title: "MAN005-Liminal" }).code, "MAN005");
});

test("importCopyPath is timestamped and keeps the source name", () => {
  const at = new Date(2026, 9, 23, 14, 30, 5);
  assert.equal(importCopyPath("\\\\server\\E\\vp3d.json", at), "imports/20261023-143005-vp3d.json");
});

test("first import takes the source as is", () => {
  const { projects, summary } = mergeImport({ previous: null, incoming: [p("a", "A")], current: null });
  assert.deepEqual(projects.map((x) => x.id), ["a"]);
  assert.deepEqual(summary, { added: 1, updated: 0, removed: 0 });
});

test("re-import applies only what changed in the source and keeps library edits", () => {
  const previous = [p("a", "A"), p("b", "B"), p("c", "C")];
  const incoming = [p("a", "A2"), p("b", "B"), p("d", "D")]; // a edited, c deleted, d added
  const current = [p("a", "A"), p("b", "B edited in library"), p("c", "C"), p("e", "E")];

  const { projects, summary } = mergeImport({ previous, incoming, current });
  const titles = Object.fromEntries(projects.map((x) => [x.id, x.title]));

  assert.deepEqual(titles, { a: "A2", b: "B edited in library", e: "E", d: "D" });
  assert.deepEqual(summary, { added: 1, updated: 1, removed: 1 });
});
