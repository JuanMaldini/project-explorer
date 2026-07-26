/** The app logo doubles as the placeholder for projects without an image. */
export const FALLBACK_IMAGE_SRC = "./icons/Logo.png";

/** UTF-8 safe base64url — the main process decodes this exact format. */
const encodeImagePath = (absolutePath) => {
  const bytes = new TextEncoder().encode(absolutePath);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const isAbsoluteLocalPath = (value) =>
  /^[a-zA-Z]:[\\/]/.test(value) || /^\\\\[^\\/]/.test(value);

/**
 * Turns a stored path into something the renderer can display.
 *
 * Local files are served through the `app-img://` protocol instead of
 * `file://`: the main process validates the path and, for `kind: "thumb"`,
 * hands back a small cached preview rather than a multi-megabyte original
 * pulled over the network share.
 */
export const toImageSrc = (value, kind = "thumb") => {
  const raw = String(value ?? "").trim();
  if (!raw) return "";

  if (/^(https?:|data:|blob:|app-img:)/i.test(raw)) return raw;
  if (/^file:/i.test(raw)) return raw;
  if (isAbsoluteLocalPath(raw)) return `app-img://${kind}/${encodeImagePath(raw)}`;

  return raw;
};

/** Swaps a broken image for the logo, once — never in a loop. */
export const handleImageError = (event) => {
  const target = event.currentTarget;
  if (!target || target.dataset.fallbackApplied === "1") return;
  target.dataset.fallbackApplied = "1";
  target.src = FALLBACK_IMAGE_SRC;
  target.classList.add("is-placeholder");
};
