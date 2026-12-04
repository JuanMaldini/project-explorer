"""Run reports written to `<library>/logs/` (dry runs and indexing runs).

Each run leaves a JSON file (for tools) and a short text file (for people):

    logs/dryrun-<stamp>-<host>.json / .txt
    logs/index-<stamp>-<host>.json / .txt
    logs/dryrun-latest.json|txt, logs/index-latest.json|txt   (copies of the last ones)

Only the library is written to, through safe_io.
"""

from __future__ import annotations

import json
import socket
import time
from pathlib import Path

from .safe_io import safe_io


def _logs(library) -> Path:
    return Path(library.root) / "logs"


def _size(n: int) -> str:
    value = float(n or 0)
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if value < 1024 or unit == "TB":
            return f"{value:.0f} {unit}" if unit == "B" else f"{value:.1f} {unit}"
        value /= 1024
    return f"{value:.1f} TB"


def _duration(seconds: float) -> str:
    seconds = int(seconds or 0)
    h, rest = divmod(seconds, 3600)
    m, s = divmod(rest, 60)
    return f"{h}h {m:02d}m {s:02d}s" if h else f"{m}m {s:02d}s"


def write(library, kind: str, report: dict, text: str) -> str:
    """Writes the report and returns the JSON path. Never raises: logging must not break a run."""
    try:
        logs = _logs(library)
        safe_io.mkdir(logs)
        stamp = time.strftime("%Y%m%d-%H%M%S", time.localtime(report.get("startedAt") or time.time()))
        host = socket.gethostname()
        base = logs / f"{kind}-{stamp}-{host}"
        payload = json.dumps(report, ensure_ascii=False, indent=2)
        safe_io.write_text(base.with_suffix(".json"), payload)
        safe_io.write_text(base.with_suffix(".txt"), text)
        safe_io.write_text(logs / f"{kind}-latest.json", payload)
        safe_io.write_text(logs / f"{kind}-latest.txt", text)
        return str(base.with_suffix(".json"))
    except Exception:  # noqa: BLE001
        return ""


def dry_run_text(report: dict) -> str:
    s = report["summary"]
    lines = [
        f"Dry run  {time.strftime('%Y-%m-%d %H:%M:%S', time.localtime(report['startedAt']))}"
        f"  ({_duration(report['seconds'])})  host {report['host']}",
        "Roots: " + ", ".join(report["roots"]),
        f"Include folders ({report.get('includeMatch', 'exact')}): " + ", ".join(report["includeFolders"]),
        "",
        f"To index: {s['images']:,} images in {s['projects']:,} projects ({_size(s['bytes'])}),"
        f" {s['folders']:,} folders listed",
        f"  stills: {s.get('stills', 0):,}   animation sequences: {s.get('sequences', 0):,}"
        f" ({s.get('sequenceSamples', 0):,} sampled frames indexed, {s.get('framesSkipped', 0):,} frames left out)",
        f"Not indexed (outside include folders): {s['outsideImages']:,} images"
        f" in {s['outsideFolders']:,} folders ({_size(s['outsideBytes'])})",
        f"Skipped by file name ({', '.join(report.get('excludeFiles') or [])}): {s.get('excludedFiles', 0):,}",
        f"Problems: {len(report['errors']):,}",
        "",
        "== By project (finals / previews / other / size)",
    ]
    for row in s["byProject"]:
        lines.append(
            f"{row['project'][:60]:<60} {row['final']:>6} {row['preview']:>6} {row['other']:>6}  {_size(row['bytes'])}"
        )
    lines += ["", "== Biggest folders with images that are NOT indexed (images / size / sample file)"]
    for row in s["outsideTop"]:
        lines.append(f"{row['images']:>6}  {_size(row['bytes']):>9}  {row['folder']}   e.g. {row['sample']}")
    if report["errors"]:
        lines += ["", "== Problems"] + report["errors"][:500]
    if s.get("excludedFilesSample"):
        lines += ["", "== Sample of files skipped by name"] + s["excludedFilesSample"]
    return "\n".join(lines) + "\n"


def index_text(report: dict) -> str:
    lines = [
        f"Index run  {time.strftime('%Y-%m-%d %H:%M:%S', time.localtime(report['startedAt']))}"
        f"  ({_duration(report['seconds'])})  host {report['host']}  result: {report['result']}",
        "",
        "== Stages (items / time / items per second)",
    ]
    for stage in report["stages"]:
        rate = f"{stage['done'] / stage['seconds']:.2f}/s" if stage["seconds"] and stage["done"] else ""
        lines.append(f"{stage['stage']:<10} {stage['done']:>8,} / {stage['total']:<8,} {_duration(stage['seconds']):>12}  {rate}")
    if report.get("lastError"):
        lines += ["", "Last error: " + report["lastError"]]
    if report["errors"]:
        lines += ["", f"== Problems ({report['errorCount']:,})"] + report["errors"][:500]
    return "\n".join(lines) + "\n"


def host() -> str:
    return socket.gethostname()

