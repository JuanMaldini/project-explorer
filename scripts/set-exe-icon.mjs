/* eslint-disable no-console */

/**
 * electron-builder `afterPack` hook: stamps our icon and version metadata onto
 * the packaged executable.
 *
 * Why this exists: `win.signAndEditExecutable` is `false` because extracting
 * electron-builder's `winCodeSign` vendor bundle needs symlink privileges this
 * machine does not grant (no admin / Developer Mode). That flag makes
 * electron-builder skip `signAndEditResources()` entirely -- and that function
 * is the only place it runs `rcedit --set-icon`, so the packaged .exe would
 * otherwise ship with the stock Electron icon everywhere Windows shows it
 * (Explorer, taskbar, Start menu, shortcuts, Add/Remove Programs, alt-tab).
 *
 * electron-builder's own `app-builder rcedit` is not usable either: it fetches
 * rcedit out of that same `winCodeSign` bundle. The standalone `rcedit` package
 * ships its own binary, so it works without the vendor download.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { rcedit } from "rcedit";

const projectRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

const ICON = path.join(projectRoot, "electron", "assets", "icon.ico");

/** Windows wants a plain `a.b.c.d` version, so drop any prerelease suffix. */
const toWindowsVersion = (version) => {
  const [core] = String(version).split(/[-+]/);
  const parts = core.split(".").map((part) => Number.parseInt(part, 10) || 0);
  while (parts.length < 4) parts.push(0);
  return parts.slice(0, 4).join(".");
};

export default async function setExeIcon(context) {
  if (context.electronPlatformName !== "win32") return;

  const { appInfo } = context.packager;
  const exeName = `${appInfo.productFilename}.exe`;
  const exePath = path.join(context.appOutDir, exeName);

  // Fail the build rather than silently shipping the Electron icon.
  await fs.access(exePath);
  await fs.access(ICON);

  const version = toWindowsVersion(appInfo.version);

  await rcedit(exePath, {
    icon: ICON,
    "file-version": version,
    "product-version": version,
    "version-string": {
      ProductName: appInfo.productName,
      FileDescription: appInfo.description || appInfo.productName,
      InternalFilename: appInfo.productFilename,
      OriginalFilename: exeName,
      ...(appInfo.companyName ? { CompanyName: appInfo.companyName } : {}),
      ...(appInfo.copyright ? { LegalCopyright: appInfo.copyright } : {}),
    },
  });

  console.log(
    `[icon] embedded ${path.relative(projectRoot, ICON)} into ` +
      `${path.relative(projectRoot, exePath)}`,
  );
}
