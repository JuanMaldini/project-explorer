/**
 * The vision library: a folder the user picks or creates, recognised by a
 * `.projectexplorer` manifest at its root. Everything the vision section
 * generates (index, thumbnails, config) lives inside it — and nowhere else.
 *
 * Pure functions only, so both processes and the tests can use them. Path
 * handling is done with plain strings: the renderer has no `node:path`.
 */

export const LIBRARY_MARKER = ".projectexplorer";
export const LIBRARY_FORMAT = "pe-library";
export const LIBRARY_VERSION = 1;

/**
 * Created on "Create library"; `db/` and `vectors/` hold published snapshots,
 * `records/` the projects list and `imports/` untouched copies of imported files.
 */
export const LIBRARY_DIRS = [
  "config",
  "records",
  "db",
  "vectors",
  "thumbs",
  "imports",
  "locks",
  "logs",
];

export const SCAN_CONFIG_FILE = "config/scan-roots.json";
export const TAXONOMY_FILE = "config/taxonomy.json";

export const DEFAULT_SCAN_CONFIG = {
  roots: [],
  /**
   * Only images under a folder whose name contains one of these words are
   * indexed ("RENDERS FINALES", "Preview2", "new preview"). With
   * includeMatch "exact" the name must be the word (any case, singular/plural).
   */
  includeFolders: ["preview", "final", "render", "anim"],
  includeMatch: "contains",
  extensions: [".jpg", ".jpeg", ".png", ".tif", ".tiff"],
  /** Folder names never descended into (case-insensitive); "*" is a wildcard ("fondo*", "*.fbm"). */
  excludeFolders: [
    "textures", "texturas", "textura", "maps", "tex", "_backup", "backup", "old", "$recycle.bin",
    "test", "fondo*", "background*", "mascara*", "grabviewport*", "texture", "modellib", "*.fbm",
    "pases*", "passes*", "render elements*", "elementos*",
  ],
  /** Image files skipped by name (render passes next to the renders); "*" is any text. */
  excludeFiles: [
    "*_light_*", "*mask*", "*(unassigned)*", "*_rest*", "*zdepth*", "*reflection*",
    "*refraction*", "*specular*", "*wirecolor*", "*alpha*",
    // Pass names written by the renderers (FStorm, Corona, V-Ray).
    "*fstorm*", "*_cshading_*", "*_cgeometry_*", "*_cmasking_*", "*_clighting_*", "*.vray*", "*_vray*",
  ],
  /** A run of at least this many numbered frames in one folder is one animation shot... */
  sequenceMinFrames: 24,
  /** ...indexed by this many evenly spread frames (first, middle, last). */
  sequenceSamples: 3,
};

/** Three capitals and three digits, not glued to more of either: `ARC029`. */
export const PROJECT_CODE_PATTERN = /(?<![A-Za-z])([A-Z]{3}\d{3})(?!\d)/;

export const extractProjectCode = (text) => {
  const match = PROJECT_CODE_PATTERN.exec(String(text ?? ""));
  return match ? match[1] : "";
};

export const createManifest = ({ id, name, createdAt }) => ({
  format: LIBRARY_FORMAT,
  version: LIBRARY_VERSION,
  id: String(id),
  name: String(name ?? "").trim() || "Library",
  createdAt: String(createdAt ?? new Date().toISOString()),
});

/** Returns the manifest, or null when the text is not one of ours. */
export const parseManifest = (text) => {
  let raw;
  try {
    raw = JSON.parse(String(text ?? ""));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || raw.format !== LIBRARY_FORMAT) return null;
  if (!Number.isInteger(raw.version) || raw.version < 1) return null;
  if (raw.version > LIBRARY_VERSION) return { ...raw, tooNew: true };
  return raw;
};

/** A folder name that is valid on Windows and shares. */
export const sanitizeLibraryName = (name) =>
  String(name ?? "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/, "")
    .trim();

/** Comparable form of a Windows path: one kind of separator, no trailing one, lowercase. */
export const comparablePath = (input) => {
  const raw = String(input ?? "").trim();
  if (!raw) return "";
  const unc = /^[\\/]{2}/.test(raw);
  const body = raw.replace(/[\\/]+/g, "\\").replace(/^\\+/, "").replace(/\\+$/, "");
  return `${unc ? "\\\\" : ""}${body}`.toLowerCase();
};

/** True when `child` is `root` itself or somewhere below it. */
export const isPathInside = (child, root) => {
  const c = comparablePath(child);
  const r = comparablePath(root);
  if (!c || !r) return false;
  return c === r || c.startsWith(`${r}\\`);
};

/** Roots and library must never contain each other: the library is the only writable place. */
export const checkScanRoot = (root, libraryPath) => {
  const value = String(root ?? "").trim();
  if (!value) return "Empty path";
  if (libraryPath && isPathInside(value, libraryPath)) return "The path is inside the library";
  if (libraryPath && isPathInside(libraryPath, value)) return "The library is inside this path";
  return "";
};

export const normalizeScanConfig = (raw) => {
  const source = raw && typeof raw === "object" ? raw : {};
  const count = (value, fallback, min) => {
    const n = Number.parseInt(value, 10);
    return Number.isFinite(n) && n >= min ? n : fallback;
  };
  const list = (value, fallback) =>
    Array.isArray(value)
      ? [...new Set(value.map((item) => String(item ?? "").trim()).filter(Boolean))]
      : fallback;

  return {
    roots: list(source.roots, []),
    includeFolders: list(source.includeFolders, DEFAULT_SCAN_CONFIG.includeFolders).map((v) =>
      v.toLowerCase(),
    ),
    extensions: list(source.extensions, DEFAULT_SCAN_CONFIG.extensions).map((v) =>
      (v.startsWith(".") ? v : `.${v}`).toLowerCase(),
    ),
    excludeFolders: list(source.excludeFolders, DEFAULT_SCAN_CONFIG.excludeFolders).map((v) =>
      v.toLowerCase(),
    ),
    excludeFiles: list(source.excludeFiles, DEFAULT_SCAN_CONFIG.excludeFiles).map((v) => v.toLowerCase()),
    includeMatch: source.includeMatch === "exact" ? "exact" : DEFAULT_SCAN_CONFIG.includeMatch,
    sequenceMinFrames: count(source.sequenceMinFrames, DEFAULT_SCAN_CONFIG.sequenceMinFrames, 2),
    sequenceSamples: count(source.sequenceSamples, DEFAULT_SCAN_CONFIG.sequenceSamples, 1),
  };
};
