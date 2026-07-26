/* eslint-disable no-console */

/**
 * Generates every app icon from a single source image.
 *
 * Source of truth: resources/icons/Logo.png
 * Outputs:
 *   - src/renderer/public/icons/Logo.png  (favicon + in-app logo + card fallback)
 *   - resources/app.png                   (window icon; shipped via extraResources)
 *   - electron/assets/app.png             (window icon in development)
 *   - electron/assets/icon.ico            (.exe + NSIS installer icon)
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import sharp from "sharp";
import pngToIco from "png-to-ico";

const projectRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

const SRC_LOGO = path.join(projectRoot, "resources", "icons", "Logo.png");

const OUT_RENDERER_ICONS = path.join(
  projectRoot,
  "src",
  "renderer",
  "public",
  "icons",
);
const OUT_ELECTRON_ASSETS = path.join(projectRoot, "electron", "assets");

const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];

const renderPng = (input, size) =>
  sharp(input)
    .resize(size, size, {
      fit: "contain",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png({ compressionLevel: 9 })
    .toBuffer();

const writeIfChanged = async (filePath, data) => {
  try {
    const existing = await fs.readFile(filePath);
    if (Buffer.compare(existing, data) === 0) return false;
  } catch {
    // File missing: fall through and write it.
  }

  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, data);
  return true;
};

const main = async () => {
  let source;
  try {
    source = await fs.readFile(SRC_LOGO);
  } catch {
    throw new Error(
      `Logo not found at ${path.relative(projectRoot, SRC_LOGO)}. ` +
        `Place a square PNG (512x512 or larger recommended) there and re-run.`,
    );
  }

  const meta = await sharp(source).metadata();
  if (meta.width !== meta.height) {
    console.warn(
      `[icons] warning: source is ${meta.width}x${meta.height} (not square); ` +
        `it will be letterboxed onto a transparent square.`,
    );
  }
  if ((meta.width ?? 0) < 512) {
    console.warn(
      `[icons] warning: source is ${meta.width}px wide; 512px or larger gives crisper icons.`,
    );
  }

  const written = [];

  // Renderer-facing logo (favicon, header mark, card fallback).
  const logo512 = await renderPng(source, 512);
  if (await writeIfChanged(path.join(OUT_RENDERER_ICONS, "Logo.png"), logo512)) {
    written.push("src/renderer/public/icons/Logo.png");
  }

  // Window / taskbar icon, for the packaged app and for development.
  if (await writeIfChanged(path.join(projectRoot, "resources", "app.png"), logo512)) {
    written.push("resources/app.png");
  }
  if (await writeIfChanged(path.join(OUT_ELECTRON_ASSETS, "app.png"), logo512)) {
    written.push("electron/assets/app.png");
  }

  // Windows executable + installer icon.
  const icoPngs = await Promise.all(
    ICO_SIZES.map((size) => renderPng(source, size)),
  );
  const ico = await pngToIco(icoPngs);
  if (await writeIfChanged(path.join(OUT_ELECTRON_ASSETS, "icon.ico"), ico)) {
    written.push("electron/assets/icon.ico");
  }

  console.log(
    `[icons] ${path.relative(projectRoot, SRC_LOGO)} -> ` +
      (written.length ? `updated ${written.join(", ")}` : "all icons up to date"),
  );
};

main().catch((err) => {
  console.error("[icons] failed:", err.message || err);
  process.exitCode = 1;
});
