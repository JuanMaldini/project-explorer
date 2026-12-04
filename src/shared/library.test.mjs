/**
 * Tests for the vision library model.
 *
 * `isPathInside` and `checkScanRoot` are the Node half of the read-only
 * guarantee: the library is the only place anything gets written, so it must
 * never overlap a folder of finished projects.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  LIBRARY_FORMAT,
  checkScanRoot,
  comparablePath,
  createManifest,
  extractProjectCode,
  isPathInside,
  normalizeScanConfig,
  parseManifest,
  sanitizeLibraryName,
} from "./library.js";

test("extractProjectCode finds the 6-char code in names and paths", () => {
  assert.equal(extractProjectCode("Preview ARC029-Sala de Espera-View 2.jpg"), "ARC029");
  assert.equal(extractProjectCode("GLO004-TED MOUDIS RENDERINGS-Offices"), "GLO004");
  assert.equal(extractProjectCode("CCN150_final.tif"), "CCN150");
  assert.equal(extractProjectCode("XARC029 render"), "");
  assert.equal(extractProjectCode("ARC0291 render"), "");
  assert.equal(extractProjectCode("arc029 lowercase"), "");
  assert.equal(extractProjectCode(""), "");
});

test("manifest round-trips and rejects foreign files", () => {
  const manifest = createManifest({ id: "abc", name: "  Team  ", createdAt: "2026-01-01" });
  assert.equal(manifest.format, LIBRARY_FORMAT);
  assert.equal(manifest.name, "Team");
  assert.deepEqual(parseManifest(JSON.stringify(manifest)), manifest);

  assert.equal(parseManifest("not json"), null);
  assert.equal(parseManifest(JSON.stringify({ format: "other", version: 1 })), null);
  assert.equal(parseManifest(JSON.stringify({ format: LIBRARY_FORMAT })), null);
  assert.equal(parseManifest(JSON.stringify({ ...manifest, version: 99 })).tooNew, true);
});

test("sanitizeLibraryName strips characters Windows rejects", () => {
  assert.equal(sanitizeLibraryName('Vision: "renders"?'), "Vision renders");
  assert.equal(sanitizeLibraryName("name. . "), "name");
  assert.equal(sanitizeLibraryName("   "), "");
});

test("comparablePath folds separators, case and trailing slashes", () => {
  assert.equal(comparablePath("D:/Libs//Vision/"), "d:\\libs\\vision");
  assert.equal(comparablePath("\\\\Server\\E\\x\\"), "\\\\server\\e\\x");
  assert.equal(comparablePath("//server/E"), "\\\\server\\e");
});

test("isPathInside respects folder boundaries", () => {
  assert.ok(isPathInside("D:\\lib\\thumbs\\a.webp", "D:\\lib"));
  assert.ok(isPathInside("d:/LIB", "D:\\lib\\"));
  assert.ok(!isPathInside("D:\\library2\\x", "D:\\lib"));
  assert.ok(isPathInside("\\\\server\\Jobs3\\A\\b.jpg", "\\\\SERVER\\jobs3"));
  assert.ok(!isPathInside("", "D:\\lib"));
});

test("checkScanRoot refuses any overlap with the library", () => {
  assert.equal(checkScanRoot("\\\\server\\Jobs3", "D:\\lib"), "");
  assert.ok(checkScanRoot("D:\\lib\\sub", "D:\\lib"));
  assert.ok(checkScanRoot("D:\\", "D:\\lib"));
  assert.ok(checkScanRoot("  ", "D:\\lib"));
});

test("normalizeScanConfig fills defaults and cleans values", () => {
  const config = normalizeScanConfig({
    roots: [" \\\\server\\Jobs3 ", "", "\\\\server\\Jobs3 "],
    includeFolders: ["Preview", "FINALS"],
    extensions: ["JPG", ".tif"],
  });
  assert.deepEqual(config.roots, ["\\\\server\\Jobs3"]);
  assert.deepEqual(config.includeFolders, ["preview", "finals"]);
  assert.deepEqual(config.extensions, [".jpg", ".tif"]);
  assert.ok(config.excludeFolders.includes("textures"));
  assert.deepEqual(normalizeScanConfig(null).roots, []);
  assert.equal(normalizeScanConfig(null).includeMatch, "contains");
  const kept = normalizeScanConfig({ includeMatch: "exact", sequenceMinFrames: "48", sequenceSamples: 0 });
  assert.equal(kept.includeMatch, "exact");
  assert.equal(kept.sequenceMinFrames, 48);
  assert.equal(kept.sequenceSamples, 3);
});
