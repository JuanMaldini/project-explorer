import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";

import { net, protocol } from "electron";

import { imageMimeType, isAbsoluteLocalPath, isImagePath } from "../lib/paths.js";
import { getThumbnail } from "../lib/thumbnails.js";
import { isPathInside } from "../../shared/library.js";
import { getActiveLibraryPath, visionCacheDir } from "../vision/state.js";

export const APP_IMAGE_SCHEME = "app-img";

/**
 * Must run before `app.whenReady()`.
 *
 * Registering our own scheme is what lets us drop `webSecurity: false`. The
 * old code disabled web security in dev just so the renderer could load
 * `file://` images — that switched off protection for the whole page. Here the
 * main process stays in control: it validates every path and only ever serves
 * image files.
 */
export const registerAppImageScheme = () => {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_IMAGE_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
      },
    },
  ]);
};

/** Mirrors `encodeImagePath` in the renderer. */
const decodeImagePath = (encoded) => {
  const base64 = String(encoded ?? "")
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  return Buffer.from(padded, "base64").toString("utf8");
};

const notFound = (reason) =>
  new Response(reason, { status: 404, headers: { "Content-Type": "text/plain" } });

const serveFile = async (filePath, mimeType) => {
  const upstream = await net.fetch(pathToFileURL(filePath).toString());
  if (!upstream.ok) return notFound("Unreadable");

  return new Response(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": mimeType,
      "Cache-Control": "no-cache",
    },
  });
};

/**
 * app-img://thumb/<base64url(absolutePath)> — cached, downscaled preview
 * app-img://full/<base64url(absolutePath)>  — the original file
 * app-img://lib/<base64url(absolutePath)>   — a file the vision section
 *   generated (library thumbnails, local previews); refused anywhere else.
 *   The vision section never asks for `thumb` on project files, because the
 *   Windows Shell thumbnailer can leave Thumbs.db files in network folders.
 */
export const registerAppImageProtocol = () => {
  protocol.handle(APP_IMAGE_SCHEME, async (request) => {
    let url;
    try {
      url = new URL(request.url);
    } catch {
      return notFound("Bad URL");
    }

    const kind = url.hostname;
    if (kind !== "thumb" && kind !== "full" && kind !== "lib") return notFound("Unknown kind");

    let filePath;
    try {
      filePath = decodeImagePath(decodeURIComponent(url.pathname.replace(/^\//, "")));
    } catch {
      return notFound("Bad path");
    }

    if (!filePath || !isAbsoluteLocalPath(filePath) || !isImagePath(filePath)) {
      return notFound("Rejected path");
    }

    if (kind === "lib") {
      const library = getActiveLibraryPath();
      const allowed =
        (library && isPathInside(filePath, library)) || isPathInside(filePath, visionCacheDir());
      if (!allowed) return notFound("Outside the library");
    }

    try {
      const stat = await fs.stat(filePath);
      if (!stat.isFile()) return notFound("Not a file");
    } catch {
      return notFound("Missing");
    }

    if (kind === "thumb") {
      const thumbPath = await getThumbnail(filePath);
      if (thumbPath) return serveFile(thumbPath, "image/jpeg");
      // Decoding failed (exotic format): serve the original rather than nothing.
    }

    return serveFile(filePath, imageMimeType(filePath));
  });
};
