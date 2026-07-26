import path from "node:path";
import { app } from "electron";

/**
 * Normalizes a user-supplied path for `shell.openPath`.
 * Keeps URLs untouched, preserves the exact two leading backslashes of UNC
 * paths, and collapses duplicated separators everywhere else.
 */
export const normalizeOpenPathInput = (input) => {
  const raw = String(input ?? "").trim();
  if (!raw) return "";

  if (/^(https?:|data:|blob:|file:)/i.test(raw)) return raw;

  if (/^[\\/]{2,}/.test(raw)) {
    const rest = raw.replace(/^[\\/]+/, "");
    return `\\\\${rest.replace(/[\\/]+/g, "\\")}`;
  }

  return raw.replace(/[\\/]+/g, "\\");
};

/** True for absolute Windows drive paths and UNC paths. */
export const isAbsoluteLocalPath = (input) => {
  const raw = String(input ?? "").trim();
  if (!raw) return false;
  return /^[a-zA-Z]:[\\/]/.test(raw) || /^\\\\[^\\/]/.test(raw) || path.isAbsolute(raw);
};

const IMAGE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".bmp",
  ".avif",
  ".tif",
  ".tiff",
]);

export const isImagePath = (input) =>
  IMAGE_EXTENSIONS.has(path.extname(String(input ?? "")).toLowerCase());

export const imageMimeType = (input) => {
  switch (path.extname(String(input ?? "")).toLowerCase()) {
    case ".png":
      return "image/png";
    case ".webp":
      return "image/webp";
    case ".gif":
      return "image/gif";
    case ".bmp":
      return "image/bmp";
    case ".avif":
      return "image/avif";
    case ".tif":
    case ".tiff":
      return "image/tiff";
    default:
      return "image/jpeg";
  }
};

/** Files shipped in `resources/`, both in dev and inside the packaged app. */
export const resourcePath = (...segments) =>
  app.isPackaged
    ? path.join(process.resourcesPath, ...segments)
    : path.join(app.getAppPath(), "resources", ...segments);

export const userDataPath = (...segments) =>
  path.join(app.getPath("userData"), ...segments);

/** Display name for the active library file, used in the header. */
export const libraryLabel = (filePath) => path.basename(String(filePath ?? ""));

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
