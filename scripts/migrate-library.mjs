/* eslint-disable no-console */

/**
 * Converts a library file written by an older version into the current shape:
 * stable `id`s, `images: []` instead of a single `img`, and normalized paths.
 *
 *   node scripts/migrate-library.mjs <file.json> [output.json]
 *
 * With no output path the file is rewritten in place and the original is kept
 * next to it as `<name>.bak.json`.
 *
 * The app performs the same migration automatically when it opens an old file;
 * this script exists for converting one up front — to seed a shared library,
 * or just to see the result before using it.
 */

import fs from "node:fs/promises";
import path from "node:path";

import {
  needsHealing,
  normalizeProjects,
  parseProjectsText,
  serializeProjects,
} from "../src/shared/projects.js";

const [, , inputArg, outputArg] = process.argv;

const main = async () => {
  if (!inputArg) {
    throw new Error("Usage: node scripts/migrate-library.mjs <file.json> [output.json]");
  }

  const inputPath = path.resolve(inputArg);
  const text = await fs.readFile(inputPath, "utf8");

  const parsed = parseProjectsText(text);
  if (!Array.isArray(parsed)) {
    throw new Error("That file is not a JSON array of projects");
  }

  const projects = normalizeProjects(parsed);
  const changed = needsHealing(parsed, projects);

  const withImages = projects.filter((project) => project.images.length).length;
  const fromLegacy = parsed.filter((project) => project?.img !== undefined).length;

  const outputPath = outputArg ? path.resolve(outputArg) : inputPath;

  if (!outputArg) {
    const backupPath = inputPath.replace(/\.json$/i, "") + ".bak.json";

    // Never clobber an existing backup: running this twice must not replace the
    // untouched original with an already-migrated copy.
    let hasBackup = true;
    try {
      await fs.access(backupPath);
    } catch {
      hasBackup = false;
    }

    if (hasBackup) {
      console.log(`[migrate] ${path.basename(backupPath)} already exists, left as is`);
    } else {
      await fs.writeFile(backupPath, text, "utf8");
      console.log(`[migrate] original kept at ${path.basename(backupPath)}`);
    }
  }

  await fs.writeFile(outputPath, serializeProjects(projects), "utf8");

  console.log(
    `[migrate] ${projects.length} projects -> ${path.basename(outputPath)}\n` +
      `          ${fromLegacy} converted from "img" to "images"\n` +
      `          ${withImages} have at least one image\n` +
      `          ${changed ? "rewritten" : "already up to date"}`,
  );
};

main().catch((err) => {
  console.error("[migrate] failed:", err.message || err);
  process.exitCode = 1;
});
