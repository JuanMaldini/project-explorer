/**
 * The project model, shared by the main and renderer processes.
 *
 * Keep this file free of Electron/Node/DOM imports: both sides import it.
 */

import { collectLabels, foldText, labelKey, parseLabels } from "./labels.js";
import { extractFolderCode, extractProjectCode } from "./library.js";

export { collectLabels, foldText, labelKey, parseLabels };

/* ------------------------------------------------------------------ paths */

/**
 * Normalizes a stored path so the same file is always written the same way.
 * URLs pass through, UNC paths keep exactly two leading backslashes, and
 * drive paths collapse duplicated separators.
 */
export const normalizeStoredPath = (value) => {
  const raw = String(value ?? "").trim();
  if (!raw) return "";

  if (/^(https?:|data:|blob:|file:)/i.test(raw)) return raw;

  if (/^[\\/]{2,}/.test(raw)) {
    const rest = raw.replace(/^[\\/]+/, "");
    return `\\\\${rest.replace(/[\\/]+/g, "\\")}`;
  }

  if (/^[a-zA-Z]:[\\/]/.test(raw)) {
    return raw.replace(/[\\/]+/g, "\\");
  }

  return raw;
};

/* -------------------------------------------------------------- identity */

export const createProjectId = () => {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

/* ----------------------------------------------------------------- fields */

/** Reads a label list that may have been stored as a single string. */
const readLabelList = (raw) => {
  if (Array.isArray(raw)) return parseLabels(raw.join(","));
  return parseLabels(raw);
};

/**
 * Categories and tags are the same kind of thing: a list of labels.
 *
 * Files written before this change stored a single category string; reading it
 * through here is what migrates them to a one-element list.
 */
export const getCategories = (project) => readLabelList(project?.category);

export const getTags = (project) => readLabelList(project?.tag);

/**
 * A project holds a list of images; the first one is its cover.
 *
 * Files written before v3 have a single `img` string. Reading it here is what
 * migrates them — `normalizeProject` then drops `img` for good.
 */
export const getImages = (project) => {
  const source = Array.isArray(project?.images)
    ? project.images
    : [project?.images ?? project?.img];

  const seen = new Set();
  const images = [];

  for (const value of source) {
    const image = normalizeStoredPath(value);
    if (!image || seen.has(image)) continue;
    seen.add(image);
    images.push(image);
  }

  return images;
};

export const getCoverImage = (project) => getImages(project)[0] ?? "";

/**
 * The `AAA000` code that ties a project to its renders in the vision index.
 * Always derived (title first, then folder, then images), never typed in.
 */
export const getProjectCode = (project) => {
  const titleCode = extractProjectCode(project?.title);
  if (titleCode) return titleCode;

  for (const folder of String(project?.path ?? "").split(/[\\/]+/)) {
    const code = extractFolderCode(folder);
    if (code) return code;
  }
  for (const image of getImages(project)) {
    const code = extractProjectCode(image);
    if (code) return code;
  }
  return "";
};

/* ------------------------------------------------------------ normalizing */

export const normalizeProject = (project) => {
  if (!project || typeof project !== "object") return null;

  // `img` is intentionally dropped: getImages() has already absorbed it.
  const { img, ...rest } = project;

  return {
    ...rest,
    id: String(project.id ?? "").trim() || createProjectId(),
    title: String(project.title ?? ""),
    description: String(project.description ?? ""),
    images: getImages(project),
    path: normalizeStoredPath(project.path),
    category: getCategories(project),
    tag: getTags(project),
    code: getProjectCode(project),
  };
};

export const normalizeProjects = (input) =>
  (Array.isArray(input) ? input : []).map(normalizeProject).filter(Boolean);

/** True when normalizing changed anything worth writing back to disk. */
export const needsHealing = (original, normalized) => {
  const source = Array.isArray(original) ? original : [];
  if (source.length !== normalized.length) return true;

  return normalized.some((next, index) => {
    const prev = source[index];
    return (
      String(prev?.id ?? "") !== next.id ||
      // The legacy single-image field must not survive a save.
      prev?.img !== undefined ||
      getImages(prev).join("\u0000") !== next.images.join("\u0000") ||
      String(prev?.path ?? "") !== next.path ||
      // A category stored as a plain string must be rewritten as a list.
      (prev?.category !== undefined && !Array.isArray(prev.category)) ||
      getCategories(prev).join("|") !== next.category.join("|") ||
      getTags(prev).join("\u0000") !== next.tag.join("\u0000")
    );
  });
};

/* ------------------------------------------------------------ parse/write */

/**
 * Repairs single backslashes inside path-bearing fields.
 * Users paste Windows paths straight into the JSON, where `C:\New folder`
 * is not valid escaping.
 */
const repairWindowsPathEscapes = (text) => {
  const repairField = (input, field) =>
    String(input ?? "").replace(
      new RegExp(`"${field}"\\s*:\\s*"([^"\\\\]*(?:\\\\.[^"\\\\]*)*)"`, "g"),
      (match, value) =>
        match.replace(value, String(value).replace(/\\(?!["\\/bfnrtu])/g, "\\\\")),
    );

  // Also repairs the strings inside an "images": [...] array.
  const repairArray = (input) =>
    String(input ?? "").replace(
      /"images"\s*:\s*\[([^\]]*)\]/g,
      (match, body) =>
        match.replace(body, body.replace(/\\(?!["\\/bfnrtu])/g, "\\\\")),
    );

  return repairArray(repairField(repairField(text, "path"), "img"));
};

export const parseProjectsText = (text) => {
  try {
    return JSON.parse(String(text ?? ""));
  } catch {
    return JSON.parse(repairWindowsPathEscapes(String(text ?? "")));
  }
};

export const serializeProjects = (projects) =>
  JSON.stringify(Array.isArray(projects) ? projects : [], null, 2);

export const readProjectsText = (text) => normalizeProjects(parseProjectsText(text));

/* ---------------------------------------------------------------- merging */

const indexById = (projects) => {
  const map = new Map();
  for (const project of projects) {
    if (project?.id) map.set(project.id, project);
  }
  return map;
};

/**
 * Everything a user can change. `images` belongs here: without it, editing a
 * project's images would not register as a local change and the shared-file
 * merge would quietly throw it away.
 */
const fingerprint = (project) =>
  JSON.stringify([
    project?.title ?? "",
    project?.description ?? "",
    getImages(project),
    project?.path ?? "",
    getCategories(project),
    getTags(project),
  ]);

const isSameProject = (a, b) => fingerprint(a) === fingerprint(b);

/**
 * Three-way merge for the shared library file.
 *
 * Without this, every save uploads this PC's whole in-memory list, so a stale
 * client silently erases projects other people added since it last read the
 * file. Here we only apply what *this* PC actually changed:
 *
 *   base   — what the shared file looked like the last time we read/wrote it
 *   local  — what this PC wants to save now
 *   remote — what the shared file contains at this very moment
 *
 * Remote order is preserved (it is what everyone else already sees) and
 * locally added projects are appended, matching how "add" behaves in the UI.
 */
export const mergeProjects = ({ base = [], local = [], remote = [] }) => {
  const baseById = indexById(base);
  const localById = indexById(local);

  const merged = [];
  const placed = new Set();

  for (const remoteItem of remote) {
    const id = remoteItem?.id;
    if (!id) continue;
    placed.add(id);

    const localItem = localById.get(id);
    const baseItem = baseById.get(id);

    if (!localItem) {
      // Gone from this PC: a real delete only if we had it at base time.
      if (baseItem) continue;
      merged.push(remoteItem);
      continue;
    }

    const changedHere = !baseItem || !isSameProject(baseItem, localItem);
    merged.push(changedHere ? localItem : remoteItem);
  }

  for (const localItem of local) {
    const id = localItem?.id;
    if (!id || placed.has(id)) continue;
    // Present at base but absent remotely: someone else deleted it.
    if (baseById.has(id)) continue;
    merged.push(localItem);
  }

  return merged;
};

/* --------------------------------------------------------------- grouping */

export const collectCategories = (projects) =>
  collectLabels(projects.flatMap(getCategories));

export const collectTags = (projects) => collectLabels(projects.flatMap(getTags));

/**
 * Renames a tag or a category across the whole library. Pointing `to` at a
 * label that already exists merges the two, which is how a shared library
 * gets cleaned up after several people typed the same thing differently.
 */
export const renameLabel = (projects, { field, from, to }) => {
  const key = field === "category" ? "category" : "tag";
  const read = field === "category" ? getCategories : getTags;

  const fromKey = labelKey(from);
  const next = String(to ?? "").trim();
  if (!fromKey || !next) return projects;

  return projects.map((project) => {
    const labels = read(project);
    if (!labels.some((label) => labelKey(label) === fromKey)) return project;

    const renamed = labels.map((label) => (labelKey(label) === fromKey ? next : label));
    // Re-parsing collapses the duplicate when `to` was already present.
    return { ...project, [key]: parseLabels(renamed.join(",")) };
  });
};

/** Removes a tag or category from every project that carries it. */
export const removeLabel = (projects, { field, value }) => {
  const key = field === "category" ? "category" : "tag";
  const read = field === "category" ? getCategories : getTags;

  const target = labelKey(value);
  if (!target) return projects;

  return projects.map((project) => {
    const labels = read(project);
    if (!labels.some((label) => labelKey(label) === target)) return project;
    return { ...project, [key]: labels.filter((l) => labelKey(l) !== target) };
  });
};

/* -------------------------------------------------------------- filtering */

const searchHaystack = (project) =>
  foldText(
    [
      project?.title,
      project?.description,
      getCategories(project).join(" "),
      getTags(project).join(" "),
      project?.path,
    ]
      .filter(Boolean)
      .join(" "),
  );

/**
 * Categories and tags behave identically: OR inside each group, AND between
 * groups, AND with every search term.
 */
export const filterProjects = (projects, { query, categories, tags }) => {
  const terms = foldText(query).split(/\s+/).filter(Boolean);
  const categoryKeys = (categories ?? []).map(labelKey).filter(Boolean);
  const tagKeys = (tags ?? []).map(labelKey).filter(Boolean);

  return projects.filter((project) => {
    if (categoryKeys.length) {
      const projectCategoryKeys = getCategories(project).map(labelKey);
      if (!categoryKeys.some((key) => projectCategoryKeys.includes(key))) return false;
    }

    if (tagKeys.length) {
      const projectTagKeys = getTags(project).map(labelKey);
      if (!tagKeys.some((key) => projectTagKeys.includes(key))) return false;
    }

    if (terms.length) {
      const haystack = searchHaystack(project);
      if (!terms.every((term) => haystack.includes(term))) return false;
    }

    return true;
  });
};

/** Drops selections whose tag/category no longer exists in the data. */
export const pruneSelection = ({ projects, categories, tags }) => {
  const categoryKeys = new Set(collectCategories(projects).map(labelKey));
  const tagKeys = new Set(collectTags(projects).map(labelKey));

  return {
    categories: (categories ?? []).filter((c) => categoryKeys.has(labelKey(c))),
    tags: (tags ?? []).filter((tag) => tagKeys.has(labelKey(tag))),
  };
};
