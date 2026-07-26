/**
 * Tags and categories.
 *
 * Both behave the same way now, so the parsing, normalizing and grouping
 * rules live in one place instead of being duplicated inside the modal.
 * Keep this file free of Electron/Node/DOM imports: both processes use it.
 */

/** Splits on commas, semicolons and newlines, so pasted lists just work. */
const SEPARATORS = /[,;\r\n]+/;

/** Case/whitespace-insensitive key: "Patio", "patio" and "patio " are one label. */
export const labelKey = (value) => String(value ?? "").trim().toLowerCase();

/** Lowercases and strips accents so "diseno" matches "diseño". */
export const foldText = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/**
 * Turns free text into a clean label list: trimmed, no empties, no duplicates
 * (keeping the first spelling the user typed).
 */
export const parseLabels = (text) => {
  const seen = new Set();
  const labels = [];

  for (const part of String(text ?? "").split(SEPARATORS)) {
    const label = part.trim();
    if (!label) continue;

    const key = labelKey(label);
    if (seen.has(key)) continue;

    seen.add(key);
    labels.push(label);
  }

  return labels;
};

export const formatLabels = (labels) =>
  (Array.isArray(labels) ? labels : []).join(", ");

/**
 * Distinct labels across many values, keeping the first spelling seen and
 * sorted the way a human would expect.
 */
export const collectLabels = (values) => {
  const byKey = new Map();

  for (const value of values) {
    const label = String(value ?? "").trim();
    if (!label) continue;

    const key = labelKey(label);
    if (!byKey.has(key)) byKey.set(key, label);
  }

  return [...byKey.values()].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: "base" }),
  );
};

export const includesLabel = (labels, value) => {
  const key = labelKey(value);
  return (labels ?? []).some((label) => labelKey(label) === key);
};

/** Adds or removes a label, used by every filter chip. */
export const toggleLabel = (labels, value) => {
  const list = labels ?? [];
  return includesLabel(list, value)
    ? list.filter((label) => labelKey(label) !== labelKey(value))
    : [...list, value];
};
