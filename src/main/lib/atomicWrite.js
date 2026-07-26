import fs from "node:fs/promises";
import path from "node:path";

import { sleep } from "./paths.js";

/**
 * Writes a file so it is never observed half-written.
 *
 * A plain `fs.writeFile` truncates the target to zero bytes and then refills
 * it. If the process dies, the PC loses power, or the network share drops in
 * that window, the file is left empty or truncated — which for `data.json`
 * means losing the whole project list.
 *
 * Instead we write to a temporary file, flush it to disk with `fsync`, then
 * `rename` it over the target. Rename is atomic at the filesystem level: a
 * reader sees either the complete old file or the complete new one.
 *
 * The retry loop exists for Windows/SMB, where `rename` over an existing file
 * can transiently fail with EPERM/EBUSY when another process (an indexer, a
 * backup agent, another copy of this app) has the target briefly open.
 */
export const writeFileAtomic = async (finalPath, text) => {
  const dir = path.dirname(finalPath);
  await fs.mkdir(dir, { recursive: true });

  const tmpPath = path.join(
    dir,
    `${path.basename(finalPath)}.tmp.${process.pid}.${Date.now()}`,
  );

  const handle = await fs.open(tmpPath, "w");
  try {
    await handle.writeFile(String(text ?? ""), "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }

  const attempts = 6;
  for (let i = 0; i < attempts; i += 1) {
    try {
      await fs.rename(tmpPath, finalPath);
      return true;
    } catch (err) {
      const isLast = i === attempts - 1;
      const retryable =
        err?.code === "EPERM" ||
        err?.code === "EACCES" ||
        err?.code === "EBUSY" ||
        err?.code === "EEXIST";

      if (!retryable || isLast) {
        await fs.unlink(tmpPath).catch(() => {});
        throw err;
      }

      await fs.unlink(finalPath).catch(() => {});
      await sleep(40 * (i + 1));
    }
  }

  return false;
};

/** Reads a file, retrying briefly — network shares hiccup under concurrent writes. */
export const readTextWithRetry = async (filePath, attempts = 3) => {
  let lastError;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await fs.readFile(filePath, "utf8");
    } catch (err) {
      lastError = err;
      await sleep(120 * (i + 1));
    }
  }
  throw lastError;
};
