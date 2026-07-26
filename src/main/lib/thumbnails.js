import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

import { nativeImage } from "electron";

import { userDataPath } from "./paths.js";
import { MISSING, OK, UNREACHABLE, recordStatus } from "./pathStatus.js";
import { createQueue } from "./queue.js";

const THUMB_MAX = 640;
const JPEG_QUALITY = 82;
const MAX_CACHE_BYTES = 500 * 1024 * 1024;

const thumbsDir = () => userDataPath("thumbs");

const queue = createQueue({ concurrency: 4 });
const pending = new Map();

/**
 * Cache key covers mtime and size, so editing the source image produces a new
 * key and the stale thumbnail is simply never asked for again.
 */
const cacheKey = (absPath, stat) =>
  crypto
    .createHash("sha1")
    .update(`${absPath}|${stat.mtimeMs}|${stat.size}|${THUMB_MAX}`)
    .digest("hex");

const renderThumbnail = async (absPath) => {
  // Fast path: the OS thumbnail provider (Windows Shell / Quick Look).
  try {
    const shellThumb = await nativeImage.createThumbnailFromPath(absPath, {
      width: THUMB_MAX,
      height: THUMB_MAX,
    });
    if (shellThumb && !shellThumb.isEmpty()) return shellThumb;
  } catch {
    // Not every format/host supports it: fall through to decoding ourselves.
  }

  const full = nativeImage.createFromPath(absPath);
  if (full.isEmpty()) return null;

  const { width, height } = full.getSize();
  if (Math.max(width, height) <= THUMB_MAX) return full;

  return width >= height
    ? full.resize({ width: THUMB_MAX, quality: "good" })
    : full.resize({ height: THUMB_MAX, quality: "good" });
};

const buildThumbnail = async (absPath, outPath) => {
  const image = await renderThumbnail(absPath);
  if (!image) return null;

  const buffer = image.toJPEG(JPEG_QUALITY);
  if (!buffer?.length) return null;

  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, buffer);
  return outPath;
};

/**
 * Returns the path of a cached thumbnail, generating it on first use.
 * Returns null when the image is gone or cannot be decoded — callers fall
 * back to the original file or to the placeholder.
 */
export const getThumbnail = async (absPath, { priority = true } = {}) => {
  let stat;
  try {
    stat = await fs.stat(absPath);
    if (!stat.isFile()) {
      recordStatus(absPath, MISSING);
      return null;
    }
    // This stat is the same one the path checker would do: share the answer
    // instead of walking the disk twice for every image.
    recordStatus(absPath, OK);
  } catch (err) {
    recordStatus(absPath, err?.code === "ENOENT" ? MISSING : UNREACHABLE);
    return null;
  }

  const key = cacheKey(absPath, stat);
  const outPath = path.join(thumbsDir(), `${key}.jpg`);

  try {
    await fs.access(outPath);
    return outPath;
  } catch {
    // Not cached yet.
  }

  if (pending.has(key)) return pending.get(key);

  const job = queue
    .run(() => buildThumbnail(absPath, outPath), { priority })
    .catch(() => null)
    .finally(() => pending.delete(key));

  pending.set(key, job);
  return job;
};

/**
 * Generates thumbnails ahead of time for what the user is about to see.
 *
 * The renderer reports the images currently on screen (every image of every
 * visible project, not just the covers), so the carousel and the auto-loop
 * never stall waiting on a network read. Each new request cancels whatever
 * was still queued from the previous one, because the view has moved on.
 */
export const warmThumbnails = (paths) => {
  queue.cancelPending();

  for (const target of paths ?? []) {
    if (!target) continue;
    getThumbnail(target, { priority: false }).catch(() => {});
  }

  return { queued: paths?.length ?? 0 };
};

/** Trims the cache to MAX_CACHE_BYTES, dropping the least recently used first. */
export const pruneThumbnailCache = async () => {
  const dir = thumbsDir();

  let names;
  try {
    names = await fs.readdir(dir);
  } catch {
    return;
  }

  const entries = [];
  let total = 0;

  for (const name of names) {
    const filePath = path.join(dir, name);
    try {
      const stat = await fs.stat(filePath);
      if (!stat.isFile()) continue;
      entries.push({ filePath, atimeMs: stat.atimeMs, size: stat.size });
      total += stat.size;
    } catch {
      // Skip unreadable entries.
    }
  }

  if (total <= MAX_CACHE_BYTES) return;

  entries.sort((a, b) => a.atimeMs - b.atimeMs);
  for (const entry of entries) {
    if (total <= MAX_CACHE_BYTES) break;
    try {
      await fs.unlink(entry.filePath);
      total -= entry.size;
    } catch {
      // Ignore: it may be in use.
    }
  }
};
