/**
 * Prepares vision-service/runtime/ for the installer (run by `npm run dist:win`).
 *
 *   node scripts/prepare-vision-runtime.mjs                 copies uv.exe (from PATH) next to setup.ps1
 *   node scripts/prepare-vision-runtime.mjs --requirements  also regenerates requirements-search.txt
 *
 * requirements-search.txt pins the search-only libraries to the same versions as
 * the dev venv (uv.lock), without the indexing-only ones (accelerate, bitsandbytes).
 * The torch build (CPU or CUDA) is chosen on each PC by setup.ps1.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const service = path.join(root, "vision-service");
const runtime = path.join(service, "runtime");

const run = (args, options = {}) => execFileSync("uv", args, { cwd: service, encoding: "utf8", ...options });

const findUv = () => {
  const found = execFileSync("where", ["uv"], { encoding: "utf8" }).split(/\r?\n/).find(Boolean);
  if (!found) throw new Error("uv was not found on PATH");
  return found.trim();
};

if (process.argv.includes("--requirements")) {
  const constraints = path.join(os.tmpdir(), "pe-vision-constraints.txt");
  const exported = run(["export", "--no-dev", "--no-hashes", "--no-emit-project", "--format", "requirements-txt"])
    .split(/\r?\n/)
    .filter((line) => line && !line.trimStart().startsWith("#"))
    .map((line) => line.replace(/\+cu\d+/, ""))
    .join("\n");
  fs.writeFileSync(constraints, `${exported}\n`);
  run(
    [
      "pip", "compile", "runtime/search.in",
      "-c", constraints,
      "--python-version", "3.11",
      "--python-platform", "x86_64-pc-windows-msvc",
      "--no-header", "--no-annotate",
      "-o", "runtime/requirements-search.txt",
    ],
    { stdio: "inherit" },
  );
}

const uv = findUv();
fs.copyFileSync(uv, path.join(runtime, "uv.exe"));
console.log(`uv ${run(["--version"]).trim()} copied to vision-service/runtime/uv.exe`);

for (const file of ["setup.ps1", "requirements-search.txt"]) {
  if (!fs.existsSync(path.join(runtime, file))) throw new Error(`Missing vision-service/runtime/${file}`);
}
