import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { app } from "electron";

import { visionLocalRoot } from "./state.js";

/**
 * The Python vision service (vision-service/), started on first use and
 * stopped with the app.
 *
 * It listens on 127.0.0.1 with a random port and a per-run token, prints
 * `PE_VISION_READY port=<n>` when ready, and exits by itself when this
 * process ends, so it can never outlive the app (even after a crash).
 */

const READY = /PE_VISION_READY port=(\d+)/;
const START_TIMEOUT_MS = 120_000;

let child = null;
let starting = null;
let port = 0;
const token = crypto.randomBytes(24).toString("hex");
let lastLog = [];

const serviceDir = () =>
  app.isPackaged
    ? path.join(process.resourcesPath, "vision-service")
    : path.join(app.getAppPath(), "vision-service");

/**
 * PE_VISION_PYTHON overrides the interpreter. The installed app uses the venv the
 * installer set up in this PC's cache (runtime/venv, kept across updates); the dev
 * build uses the uv venv inside vision-service/.
 */
const pythonPath = () => {
  if (process.env.PE_VISION_PYTHON) return process.env.PE_VISION_PYTHON;
  const venv = app.isPackaged
    ? path.join(visionLocalRoot(), "runtime", "venv", "Scripts", "python.exe")
    : path.join(serviceDir(), ".venv", "Scripts", "python.exe");
  if (fs.existsSync(venv)) return venv;
  throw new Error(
    app.isPackaged
      ? "Vision search is not set up on this PC. Run the Project Explorer installer again (it needs internet)."
      : "The vision service is not installed. Run `uv sync` inside vision-service/ (see its README).",
  );
};

const remember = (chunk) => {
  lastLog.push(...String(chunk).split(/\r?\n/).filter(Boolean));
  if (lastLog.length > 80) lastLog = lastLog.slice(-80);
};

export const serviceLog = () => lastLog.slice();

export const startService = () => {
  if (child && port) return Promise.resolve(port);
  if (starting) return starting;

  starting = new Promise((resolve, reject) => {
    let python;
    try {
      python = pythonPath();
    } catch (err) {
      reject(err);
      return;
    }

    const proc = spawn(python, ["-m", "pe_vision", "--port", "0", "--token", token, "--parent-pid", String(process.pid)], {
      cwd: serviceDir(),
      env: {
        ...process.env,
        PYTHONUNBUFFERED: "1",
        PYTHONIOENCODING: "utf-8",
        // The service refuses to index unless told it runs on the indexing PC (dev build).
        PE_VISION_ALLOW_INDEX: app.isPackaged ? "0" : "1",
        // The installer already downloaded the model: never reach Hugging Face at start-up.
        ...(app.isPackaged ? { HF_HUB_OFFLINE: "1" } : {}),
      },
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    child = proc;

    const timer = setTimeout(() => {
      reject(new Error("The vision service did not start in time"));
      proc.kill();
    }, START_TIMEOUT_MS);

    proc.stdout.on("data", (chunk) => {
      remember(chunk);
      const match = READY.exec(String(chunk));
      if (match && !port) {
        port = Number(match[1]);
        clearTimeout(timer);
        resolve(port);
      }
    });
    proc.stderr.on("data", remember);

    proc.on("exit", (code) => {
      clearTimeout(timer);
      remember(`[vision service exited with code ${code}]`);
      if (!port) reject(new Error(`The vision service stopped (code ${code}): ${lastLog.slice(-3).join(" | ")}`));
      child = null;
      port = 0;
      starting = null;
    });
  }).finally(() => {
    if (!port) starting = null;
  });

  return starting;
};

export const stopService = () => {
  if (!child) return;
  child.kill();
  child = null;
  port = 0;
  starting = null;
};

export const isServiceRunning = () => Boolean(child && port);

/** JSON request to the service; starts it if needed. Errors carry the service's message. */
export const callService = async (method, route, body) => {
  const activePort = await startService();
  const response = await fetch(`http://127.0.0.1:${activePort}${route}`, {
    method,
    headers: { "content-type": "application/json", "x-pe-token": token },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = { detail: text };
  }
  if (!response.ok) {
    const detail = payload?.detail;
    throw new Error(typeof detail === "string" && detail ? detail : `Vision service error ${response.status} on ${route}`);
  }
  return payload;
};
