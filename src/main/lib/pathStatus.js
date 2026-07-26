import fs from "node:fs/promises";
import path from "node:path";

import { createQueue } from "./queue.js";

/** How long a result is trusted before we hit the disk again. */
const TTL_MS = 60_000;

export const OK = "ok";
export const MISSING = "missing";
export const UNREACHABLE = "unreachable";

const queue = createQueue({ concurrency: 4 });
const cache = new Map();
const inFlight = new Map();

const isNotFound = (err) => err?.code === "ENOENT" || err?.code === "ENOTDIR";

/**
 * Tells "this file was deleted" apart from "the share is down".
 *
 * That difference is the whole point: if the VPN drops or the server is off,
 * every path looks missing at once, and marking the entire library as broken
 * would be both wrong and alarming. So before calling anything missing we walk
 * up the tree — if *some* ancestor answers, the file really is gone; if not
 * even the root answers, the location is simply unreachable right now.
 */
const classify = async (target) => {
  try {
    await fs.stat(target);
    return OK;
  } catch (err) {
    if (!isNotFound(err)) return UNREACHABLE;
  }

  let current = path.dirname(target);
  let previous = null;

  while (current && current !== previous) {
    try {
      await fs.stat(current);
      return MISSING;
    } catch (err) {
      if (!isNotFound(err)) return UNREACHABLE;
    }
    previous = current;
    current = path.dirname(current);
  }

  return UNREACHABLE;
};

const fresh = (entry) => entry && Date.now() - entry.at < TTL_MS;

/** Lets the thumbnail pass share what it already learned from its own stat. */
export const recordStatus = (target, status) => {
  const key = String(target ?? "");
  if (key) cache.set(key, { status, at: Date.now() });
};

const statusOf = (target, { priority }) => {
  const key = String(target ?? "");
  if (!key) return Promise.resolve(MISSING);

  const cached = cache.get(key);
  if (fresh(cached)) return Promise.resolve(cached.status);

  const running = inFlight.get(key);
  if (running) return running;

  const job = queue
    .run(() => classify(key), { priority })
    .then((status) => {
      const value = status ?? UNREACHABLE;
      cache.set(key, { status: value, at: Date.now() });
      return value;
    })
    .catch(() => UNREACHABLE)
    .finally(() => inFlight.delete(key));

  inFlight.set(key, job);
  return job;
};

/** Returns `{ "<path>": "ok" | "missing" | "unreachable" }`. */
export const checkPaths = async (paths, { priority = false } = {}) => {
  const unique = [...new Set((paths ?? []).map((p) => String(p ?? "")).filter(Boolean))];
  const statuses = await Promise.all(unique.map((p) => statusOf(p, { priority })));

  return Object.fromEntries(unique.map((p, index) => [p, statuses[index]]));
};

/** Forces the next check to hit the disk — used by "recheck library". */
export const clearStatusCache = () => {
  cache.clear();
};
