/**
 * Clients under NDA. The folder says who the client is: everything below a
 * folder named with one of these codes belongs to that client, whatever the
 * files inside are called.
 *
 * The list in use is `config/nda-clients.json` inside the library, so a client
 * can be added without a new build; this one is its starting point and fallback.
 */

import { extractFolderCode } from "./library.js";

export const DEFAULT_NDA_CLIENTS = [
  { code: "ARC", name: "Arconas" },
  { code: "ASA", name: "ASSA ABLOY" },
  { code: "DEM", name: "Demco" },
  { code: "FCI", name: "FCI Companies" },
  { code: "GLO", name: "Global" },
  { code: "HOL", name: "Hollman" },
  { code: "IMI", name: "IMI" },
  { code: "JGR", name: "Jefferson Group" },
  { code: "LCO", name: "Lightcorp" },
  { code: "MAN", name: "Mannington" },
  { code: "MII", name: "Modular International, Inc." },
  { code: "MMO", name: "M Moser" },
  { code: "MOH", name: "Mohawk" },
  { code: "MUR", name: "Muraflex" },
  { code: "RCG", name: "RCGA+DM Architects" },
  { code: "SPT", name: "Special T" },
  { code: "STI", name: "CF Stinson" },
  { code: "WIN", name: "Winsted" },
  { code: "SBF", name: "SBFI" },
  { code: "MFD", name: "Modernfold" },
];

/**
 * Reads the list file. A damaged or empty file gives the default list: a typo
 * in it must never end up showing every client.
 */
export const parseNdaClients = (text) => {
  let raw;
  try {
    raw = JSON.parse(String(text ?? "").replace(/^\uFEFF/, ""));
  } catch {
    return DEFAULT_NDA_CLIENTS;
  }
  const byCode = new Map();
  for (const entry of Array.isArray(raw) ? raw : []) {
    const code = String(entry?.code ?? "").trim().toUpperCase();
    if (/^(?:[A-Z]{2,4}|\d{2}[A-Z])$/.test(code)) {
      byCode.set(code, { code, name: String(entry.name ?? "").trim() || code });
    }
  }
  return byCode.size ? [...byCode.values()] : DEFAULT_NDA_CLIENTS;
};

/** `ARC029` -> `ARC`, `12D004` -> `12D`. */
const clientOf = (code) => code.slice(0, -3);

/** Client code of a folder name, or "". */
export const clientOfFolder = (name) => clientOf(extractFolderCode(name));

/** Every client named by a path: by its folders and, for a file, by exact codes in its name. */
export const clientsOfPath = (target, { isFile = false } = {}) => {
  const parts = String(target ?? "").split(/[\\/]+/).filter(Boolean);
  const fileName = isFile ? (parts.pop() ?? "") : "";
  const clients = new Set(parts.map(clientOfFolder).filter(Boolean));
  for (const [, client] of fileName.matchAll(/(?<![A-Za-z])([A-Z]{3})\d{3}(?!\d)/g)) clients.add(client);
  return clients;
};

/** True when a card of the projects view belongs to one of the clients in `codes`. */
export const isProjectOfClients = (project, codes) => {
  if (!codes?.length) return false;
  const clients = new Set([
    clientOfFolder(project?.title),
    ...clientsOfPath(project?.path),
    ...(project?.images ?? []).flatMap((image) => [...clientsOfPath(image, { isFile: true })]),
  ]);
  return codes.some((code) => clients.has(code));
};
