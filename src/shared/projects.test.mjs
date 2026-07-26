/**
 * Tests for the shared project model.
 *
 * Run with: npm test
 *
 * The merge cases matter most: they are what stops one PC on the network from
 * erasing projects another PC added to the shared library file.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { parseLabels, toggleLabel } from "./labels.js";
import {
  collectCategories,
  collectTags,
  filterProjects,
  getCategories,
  getCoverImage,
  mergeProjects,
  needsHealing,
  normalizeProjects,
  parseProjectsText,
  pruneSelection,
  removeLabel,
  renameLabel,
} from "./projects.js";

const project = (id, overrides = {}) => ({
  id,
  title: id,
  description: "",
  images: [],
  path: "",
  category: [],
  tag: [],
  ...overrides,
});

/* ------------------------------------------------------------------ labels */

test("parses labels split by commas, semicolons and newlines", () => {
  assert.deepEqual(parseLabels("mesa, madera; marrón\nsilla"), [
    "mesa",
    "madera",
    "marrón",
    "silla",
  ]);
});

test("drops duplicate labels regardless of case", () => {
  assert.deepEqual(parseLabels("Mesa, mesa , MESA"), ["Mesa"]);
});

test("toggling a label adds it and removes it", () => {
  assert.deepEqual(toggleLabel([], "mesa"), ["mesa"]);
  assert.deepEqual(toggleLabel(["mesa"], "MESA"), []);
});

/* ------------------------------------------------------------ normalizing */

test("assigns an id to projects that have none", () => {
  const [normalized] = normalizeProjects([{ title: "x" }]);
  assert.ok(normalized.id);
});

test("keeps existing ids untouched", () => {
  const [normalized] = normalizeProjects([{ id: "keep-me", title: "x" }]);
  assert.equal(normalized.id, "keep-me");
});

test("migrates the legacy img field into images[] and drops it", () => {
  const [normalized] = normalizeProjects([{ title: "x", img: "C:\\a\\b.png" }]);

  assert.deepEqual(normalized.images, ["C:\\a\\b.png"]);
  assert.equal("img" in normalized, false);
  assert.equal(getCoverImage(normalized), "C:\\a\\b.png");
});

test("keeps images[] when both fields are present, without duplicating", () => {
  const [normalized] = normalizeProjects([
    { img: "C:\\a\\1.png", images: ["C:\\a\\1.png", "C:\\a\\2.png"] },
  ]);

  assert.deepEqual(normalized.images, ["C:\\a\\1.png", "C:\\a\\2.png"]);
});

test("drops empty image entries", () => {
  const [normalized] = normalizeProjects([{ images: ["", "  ", "C:\\a\\1.png"] }]);
  assert.deepEqual(normalized.images, ["C:\\a\\1.png"]);
});

test("migrates a single category string into a list", () => {
  assert.deepEqual(getCategories({ category: "patio" }), ["patio"]);
  assert.deepEqual(normalizeProjects([{ category: "patio" }])[0].category, ["patio"]);
});

test("splits a category string written with separators", () => {
  assert.deepEqual(getCategories({ category: "patio, mesas; sillas" }), [
    "patio",
    "mesas",
    "sillas",
  ]);
});

test("keeps several categories and drops duplicates", () => {
  const [normalized] = normalizeProjects([{ category: ["Patio", "mesas", "patio"] }]);
  assert.deepEqual(normalized.category, ["Patio", "mesas"]);
});

test("a category stored as a string is detected as needing a rewrite", () => {
  const original = [{ id: "a", title: "x", images: [], category: "patio", tag: [] }];
  assert.equal(needsHealing(original, normalizeProjects(original)), true);
});

test("normalizes duplicated separators in windows paths", () => {
  const [normalized] = normalizeProjects([{ path: "C:\\\\foo\\\\\\bar" }]);
  assert.equal(normalized.path, "C:\\foo\\bar");
});

test("keeps exactly two leading backslashes on UNC paths", () => {
  const [normalized] = normalizeProjects([{ path: "\\\\\\server\\share" }]);
  assert.equal(normalized.path, "\\\\server\\share");
});

test("a legacy file is detected as needing a rewrite", () => {
  const original = [{ title: "x", img: "C:\\a\\b.png" }];
  assert.equal(needsHealing(original, normalizeProjects(original)), true);
});

test("an already-normalized file is left alone", () => {
  const normalized = normalizeProjects([{ id: "a", title: "x", images: [] }]);
  assert.equal(needsHealing(normalized, normalizeProjects(normalized)), false);
});

test("parses JSON containing unescaped windows paths", () => {
  const parsed = parseProjectsText('[{"path":"C:\\New folder\\x"}]');
  assert.equal(parsed[0].path, "C:\\New folder\\x");
});

test("parses an images array containing unescaped windows paths", () => {
  const parsed = parseProjectsText('[{"images":["C:\\New folder\\a.png"]}]');
  assert.deepEqual(parsed[0].images, ["C:\\New folder\\a.png"]);
});

/* --------------------------------------------------------------- grouping */

test("groups labels that differ only in case or spacing", () => {
  const projects = normalizeProjects([
    { category: "Patio", tag: ["Mesa"] },
    { category: "patio ", tag: ["mesa", "silla"] },
  ]);

  assert.deepEqual(collectCategories(projects), ["Patio"]);
  assert.deepEqual(collectTags(projects), ["Mesa", "silla"]);
});

test("renaming a tag onto an existing one merges them", () => {
  const projects = normalizeProjects([
    { title: "a", tag: ["marron", "mesa"] },
    { title: "b", tag: ["marrón"] },
  ]);

  const renamed = renameLabel(projects, { field: "tag", from: "marron", to: "marrón" });

  assert.deepEqual(renamed[0].tag, ["marrón", "mesa"]);
  assert.deepEqual(renamed[1].tag, ["marrón"]);
});

test("renaming a category updates every project that used it", () => {
  const projects = normalizeProjects([
    { title: "a", category: "patio" },
    { title: "b", category: "desks" },
  ]);

  const renamed = renameLabel(projects, { field: "category", from: "PATIO", to: "Patio" });

  assert.deepEqual(renamed[0].category, ["Patio"]);
  assert.deepEqual(renamed[1].category, ["desks"]);
});

test("renaming a category onto an existing one merges them", () => {
  const projects = normalizeProjects([{ title: "a", category: ["patio", "mesas"] }]);

  const renamed = renameLabel(projects, { field: "category", from: "mesas", to: "patio" });
  assert.deepEqual(renamed[0].category, ["patio"]);
});

test("removing a label clears it everywhere", () => {
  const projects = normalizeProjects([
    { title: "a", category: "patio", tag: ["mesa", "silla"] },
  ]);

  assert.deepEqual(
    removeLabel(projects, { field: "category", value: "Patio" })[0].category,
    [],
  );
  assert.deepEqual(removeLabel(projects, { field: "tag", value: "MESA" })[0].tag, ["silla"]);
});

/* -------------------------------------------------------------- filtering */

test("several categories act as OR", () => {
  const projects = normalizeProjects([
    { title: "a", category: "patio" },
    { title: "b", category: "desks" },
    { title: "c", category: "chairs" },
  ]);

  const result = filterProjects(projects, {
    query: "",
    categories: ["Patio", "desks"],
    tags: [],
  });

  assert.deepEqual(result.map((p) => p.title), ["a", "b"]);
});

test("a project matches through any of its own categories", () => {
  const projects = normalizeProjects([
    { title: "a", category: ["patio", "mesas"] },
    { title: "b", category: ["desks"] },
  ]);

  const result = filterProjects(projects, {
    query: "",
    categories: ["mesas"],
    tags: [],
  });

  assert.deepEqual(result.map((p) => p.title), ["a"]);
});

test("categories and tags combine as AND", () => {
  const projects = normalizeProjects([
    { title: "a", category: "patio", tag: ["mesa"] },
    { title: "b", category: "patio", tag: ["silla"] },
    { title: "c", category: "desks", tag: ["mesa"] },
  ]);

  const result = filterProjects(projects, {
    query: "",
    categories: ["patio"],
    tags: ["mesa"],
  });

  assert.deepEqual(result.map((p) => p.title), ["a"]);
});

test("search covers tags, category and path, and ignores accents", () => {
  const projects = normalizeProjects([
    { title: "a", tag: ["diseño"] },
    { title: "b", category: "desks" },
    { title: "c", path: "C:\\Projects\\001" },
  ]);

  const byTag = filterProjects(projects, { query: "diseno", categories: [], tags: [] });
  const byCategory = filterProjects(projects, { query: "desk", categories: [], tags: [] });
  const byPath = filterProjects(projects, { query: "001", categories: [], tags: [] });

  assert.deepEqual(byTag.map((p) => p.title), ["a"]);
  assert.deepEqual(byCategory.map((p) => p.title), ["b"]);
  assert.deepEqual(byPath.map((p) => p.title), ["c"]);
});

test("every search term must match", () => {
  const projects = normalizeProjects([
    { title: "brown table", tag: ["wood"] },
    { title: "brown chair", tag: ["metal"] },
  ]);

  const result = filterProjects(projects, {
    query: "brown wood",
    categories: [],
    tags: [],
  });

  assert.deepEqual(result.map((p) => p.title), ["brown table"]);
});

test("drops selections whose tag or category no longer exists", () => {
  const projects = normalizeProjects([{ title: "a", category: "desks", tag: ["wood"] }]);

  assert.deepEqual(
    pruneSelection({ projects, categories: ["patio", "desks"], tags: ["gone", "wood"] }),
    { categories: ["desks"], tags: ["wood"] },
  );
});

/* ----------------------------------------------------------------- merging */

test("a stale client no longer erases a project added elsewhere", () => {
  // Both PCs started from [a, b]. Ana added c. Beto still holds [a, b] and
  // saves an edit to a.
  const base = [project("a"), project("b")];
  const remote = [project("a"), project("b"), project("c")];
  const local = [project("a", { title: "a edited" }), project("b")];

  const merged = mergeProjects({ base, local, remote });

  assert.deepEqual(merged.map((p) => p.id), ["a", "b", "c"]);
  assert.equal(merged[0].title, "a edited");
});

test("editing only the images still counts as a local change", () => {
  const base = [project("a", { images: ["C:\\1.png"] })];
  const remote = [project("a", { images: ["C:\\1.png"] })];
  const local = [project("a", { images: ["C:\\1.png", "C:\\2.png"] })];

  const merged = mergeProjects({ base, local, remote });
  assert.deepEqual(merged[0].images, ["C:\\1.png", "C:\\2.png"]);
});

test("a local delete still removes the project", () => {
  const base = [project("a"), project("b")];
  const remote = [project("a"), project("b")];
  const local = [project("a")];

  assert.deepEqual(mergeProjects({ base, local, remote }).map((p) => p.id), ["a"]);
});

test("a remote delete is respected", () => {
  const base = [project("a"), project("b")];
  const remote = [project("a")];
  const local = [project("a"), project("b")];

  assert.deepEqual(mergeProjects({ base, local, remote }).map((p) => p.id), ["a"]);
});

test("a locally added project is appended", () => {
  const base = [project("a")];
  const remote = [project("a")];
  const local = [project("a"), project("new")];

  assert.deepEqual(mergeProjects({ base, local, remote }).map((p) => p.id), ["a", "new"]);
});

test("simultaneous edits to the same project: last write wins", () => {
  const base = [project("a")];
  const remote = [project("a", { title: "theirs" })];
  const local = [project("a", { title: "ours" })];

  assert.equal(mergeProjects({ base, local, remote })[0].title, "ours");
});

test("an untouched project keeps someone else's edit", () => {
  const base = [project("a")];
  const remote = [project("a", { title: "theirs" })];
  const local = [project("a")];

  assert.equal(mergeProjects({ base, local, remote })[0].title, "theirs");
});

test("remote order is preserved", () => {
  const base = [project("a"), project("b")];
  const remote = [project("b"), project("a")];
  const local = [project("a"), project("b")];

  assert.deepEqual(mergeProjects({ base, local, remote }).map((p) => p.id), ["b", "a"]);
});
