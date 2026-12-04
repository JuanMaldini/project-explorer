"""The library folder (`.projectexplorer`) and this PC's cache for it.

Layout inside the library (shared, possibly on the server):
    .projectexplorer, config/, db/ (published snapshots), thumbs/, locks/, logs/
Layout of the local cache (this PC only, never shared):
    %LOCALAPPDATA%/ProjectExplorer/vision/<library id>/work.db, previews/
    %LOCALAPPDATA%/ProjectExplorer/models/  (shared by all libraries)
"""

from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass, field
from pathlib import Path

from .safe_io import is_inside, safe_io

MARKER = ".projectexplorer"
FORMAT = "pe-library"
SUPPORTED_VERSION = 1

PROJECT_CODE = re.compile(r"(?<![A-Za-z])([A-Z]{3}\d{3})(?!\d)")

DEFAULT_SCAN = {
    "roots": [],
    "includeFolders": ["preview", "previews", "final", "finals"],
    "extensions": [".jpg", ".jpeg", ".png", ".tif", ".tiff"],
    "excludeFolders": ["textures", "texturas", "textura", "maps", "tex", "_backup", "backup", "old", "$recycle.bin"],
    # Animation frame sequences (CAM01_0000.png, CAM01_0001.png, ...): a folder run of at
    # least `sequenceMinFrames` numbered files is one shot, indexed by `sequenceSamples` frames.
    "sequenceMinFrames": 24,
    "sequenceSamples": 3,
}


def local_root() -> Path:
    base = os.environ.get("PE_VISION_LOCAL") or os.path.join(
        os.environ.get("LOCALAPPDATA") or os.path.expanduser("~"), "ProjectExplorer"
    )
    return Path(base)


def models_dir() -> Path:
    return local_root() / "models"


def extract_code(text: str) -> str:
    match = PROJECT_CODE.search(text or "")
    return match.group(1) if match else ""


def folder_forms(names) -> set[str]:
    """Every spelling a folder rule accepts: any case, singular or plural.

    `preview` also matches `Previews`; `finals` also matches `Final` and `Finales`.
    """
    forms: set[str] = set()
    for name in names:
        word = str(name).strip().lower()
        if not word:
            continue
        base = word[:-1] if word.endswith("s") and len(word) > 3 else word
        forms.update({word, base, base + "s", base + "es"})
    return forms


@dataclass
class ScanConfig:
    roots: list[str]
    include_folders: set[str]
    extensions: set[str]
    exclude_folders: set[str]
    sequence_min_frames: int = 24
    sequence_samples: int = 3

    @classmethod
    def from_json(cls, raw: dict) -> "ScanConfig":
        merged = {**DEFAULT_SCAN, **(raw or {})}
        low = lambda items: {str(i).strip().lower() for i in items if str(i).strip()}
        return cls(
            roots=[str(r).strip() for r in merged["roots"] if str(r).strip()],
            include_folders=folder_forms(merged["includeFolders"]),
            extensions={e if e.startswith(".") else "." + e for e in low(merged["extensions"])},
            exclude_folders=low(merged["excludeFolders"]),
            sequence_min_frames=max(2, int(merged.get("sequenceMinFrames") or 24)),
            sequence_samples=max(1, int(merged.get("sequenceSamples") or 3)),
        )


@dataclass
class Library:
    root: Path
    manifest: dict
    cache: Path
    scan: ScanConfig
    taxonomy: dict = field(default_factory=dict)

    @property
    def id(self) -> str:
        return str(self.manifest["id"])

    @property
    def work_db(self) -> Path:
        return self.cache / "work.db"

    @property
    def previews(self) -> Path:
        return self.cache / "previews"

    @property
    def thumbs(self) -> Path:
        return self.root / "thumbs"

    def thumb_path(self, content_hash: str) -> Path:
        return self.thumbs / content_hash[:2] / f"{content_hash}.webp"

    def preview_path(self, content_hash: str) -> Path:
        return self.previews / content_hash[:2] / f"{content_hash}.webp"

    def reload_config(self) -> None:
        self.scan = ScanConfig.from_json(_read_json(self.root / "config" / "scan-roots.json", {}))
        self.taxonomy = _read_json(self.root / "config" / "taxonomy.json", {})
        _configure_guard(self)


def _read_json(path: Path, fallback):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return fallback


def _configure_guard(library: Library) -> None:
    safe_io.reset()
    safe_io.allow(library.root)
    safe_io.allow(library.cache)
    safe_io.allow(models_dir())
    for root in library.scan.roots:
        if is_inside(library.root, root) or is_inside(root, library.root):
            raise ValueError(f"Scan root overlaps the library: {root}")
        safe_io.forbid(root)


def open_library(path: str | os.PathLike) -> Library:
    root = Path(os.path.abspath(path))
    manifest = _read_json(root / MARKER, None)
    if not isinstance(manifest, dict) or manifest.get("format") != FORMAT:
        raise ValueError(f"{root} is not a library (no valid {MARKER})")
    if int(manifest.get("version", 0)) > SUPPORTED_VERSION:
        raise ValueError("Library made by a newer version")

    library = Library(
        root=root,
        manifest=manifest,
        cache=local_root() / "vision" / str(manifest["id"]),
        scan=ScanConfig.from_json({}),
    )
    library.reload_config()
    safe_io.mkdir(library.cache)
    safe_io.mkdir(library.previews)
    return library
