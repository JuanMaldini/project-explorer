import fs from "node:fs/promises";
import os from "node:os";

import { sleep } from "./paths.js";

const STALE_MS = 15_000;
const WAIT_MS = 4_000;
const POLL_MS = 80;

/**
 * Cross-machine advisory lock for the shared `data.json`.
 *
 * `fs.open(path, "wx")` fails with EEXIST if the file already exists, and that
 * check-and-create is atomic — including over SMB. That is enough to stop two
 * PCs on the network from writing the shared file at the same moment.
 *
 * The lock is treated as abandoned after STALE_MS so a machine that was shut
 * down mid-save cannot block the rest of the team forever.
 */
export const acquireLock = async (lockPath) => {
  const deadline = Date.now() + WAIT_MS;

  for (;;) {
    try {
      const handle = await fs.open(lockPath, "wx");
      try {
        await handle.writeFile(
          JSON.stringify({
            host: os.hostname(),
            pid: process.pid,
            at: new Date().toISOString(),
          }),
          "utf8",
        );
      } finally {
        await handle.close();
      }
      return true;
    } catch (err) {
      if (err?.code !== "EEXIST") return false;

      try {
        const stat = await fs.stat(lockPath);
        if (Date.now() - stat.mtimeMs > STALE_MS) {
          await fs.unlink(lockPath).catch(() => {});
          continue;
        }
      } catch {
        // Lock vanished between the failed open and the stat: retry immediately.
        continue;
      }

      if (Date.now() >= deadline) return false;
      await sleep(POLL_MS);
    }
  }
};

export const releaseLock = async (lockPath) => {
  await fs.unlink(lockPath).catch(() => {});
};

/**
 * Runs `fn` while holding the lock. If the lock cannot be taken in time we run
 * anyway: the merge in `dataStore` is the real protection against lost writes,
 * and refusing to save would be worse for the user than a rare interleaving.
 */
export const withLock = async (lockPath, fn) => {
  const locked = await acquireLock(lockPath);
  try {
    return await fn(locked);
  } finally {
    if (locked) await releaseLock(lockPath);
  }
};
