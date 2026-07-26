/**
 * Prints the next numbered release output directory (release/01, release/02, ...)
 * so each build lands in its own folder instead of overwriting the previous one.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const releaseRoot = path.join(projectRoot, "release");

let maxNum = 0;
if (fs.existsSync(releaseRoot)) {
  for (const entry of fs.readdirSync(releaseRoot, { withFileTypes: true })) {
    if (entry.isDirectory() && /^\d+$/.test(entry.name)) {
      maxNum = Math.max(maxNum, Number.parseInt(entry.name, 10));
    }
  }
}

const next = String(maxNum + 1).padStart(2, "0");
console.log(`release/${next}`);
