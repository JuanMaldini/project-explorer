"""The library folder (`.projectexplorer`) and this PC's cache for it.

Layout inside the library (shared, possibly on the server):
    .projectexplorer, config/, db/ (published snapshots), thumbs/, locks/, logs/
Layout of the local cache (this PC only, never shared):
    %LOCALAPPDATA%/ProjectExplorer/vision/<library id>/work.db, previews/
    %LOCALAPPDATA%/ProjectExplorer/models/  (shared by all libraries)
"""

from __future__ import annotations

import fnmatch
import functools
import json
import os
import re
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path

from .safe_io import is_inside, safe_io

MARKER = ".projectexplorer"
FORMAT = "pe-library"
SUPPORTED_VERSION = 1

PROJECT_CODE = re.compile(r"(?<![A-Za-z])([A-Z]{3}\d{3})(?!\d)")

DEFAULT_SCAN = {
    "roots": [],
    # A folder counts when its name *contains* one of these words ("RENDERS FINALES",
    # "Preview2", "new preview"); with includeMatch "exact" it must be the word itself.
    "includeFolders": ["preview", "final", "render", "anim"],
    "includeMatch": "contains",
    "extensions": [".jpg", ".jpeg", ".png", ".tif", ".tiff"],
    # Exact folder names, or patterns with "*" ("fondo*" skips "FONDO" but not
    # "renders finales fondo blanco"; "*.fbm" skips FBX texture folders).
    "excludeFolders": [
        "textures", "texturas", "textura", "maps", "tex", "_backup", "backup", "old", "$recycle.bin",
        "test", "fondo*", "background*", "mascara*", "grabviewport*", "texture", "modellib", "*.fbm",
        "pases*", "passes*", "render elements*", "elementos*",
        "map", "mapas*", "*_mapas*", "elements*", "*_elements*",
        "mask", "masks", "material", "materials", "materiales", "#materials", "*. material", "*_material",
        "finishes", "nuevos finishes", "finish images", "swatches", "shadows",
    ],
    # Image files skipped by name (render passes saved next to the renders). "*" is any text.
    "excludeFiles": [
        "*_light_*", "*mask*", "*(unassigned)*", "*_rest*", "*zdepth*", "*reflection*",
        "*refraction*", "*specular*", "*wirecolor*", "*alpha*",
        # Pass names written by the renderers (FStorm, Corona, V-Ray).
        "*fstorm*", "*_cshading_*", "*_cgeometry_*", "*_cmasking_*", "*_clighting_*", "*.vray*", "*_vray*",
        "*mascara*", "page*", "*environment - map*", "*environment - skylight*", "*env shadow*", "*env_shadow*",
        "shadow*", "sombra*", "*env * _shadows", "*_ao_coarse*", "*_ao_fine*", "*_ao_course*", "*[-_]ao",
        "*cessential*", "*_refract*", "*_reflect*", "*emission*", "*_indirect*", "*lightmix*", "*light mix*", "*corona light*", "*coronalight*", "*corona sun*",
    ],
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


# A code at the start of a folder name, as people type it: any case, an optional dash,
# 2-4 letters (or "12D"), "Final-"/"Preview-" in front. Two digits only count after three
# or four capitals ("MOH06"). Must match FOLDER_CODE in src/shared/library.js.
FOLDER_CODE = re.compile(
    r"^(?P<before>[\s_-]*(?:(?i:finals?|previews?|renders?)[\s_-]+)*)"
    r"(?:(?P<client>[A-Za-z]{2,4}|\d{2}[A-Za-z])[ _-]?(?P<number>\d{3})|(?P<client2>[A-Z]{3,4})(?P<number2>\d{2}))(?!\d)"
)


def folder_code(name: str) -> str:
    """The code of a folder, normalised: "FCi-015-Vivex" is FCI015, "MOH06-Condo" is MOH006."""
    match = FOLDER_CODE.match(name or "")
    if not match:
        return extract_code(name)
    if match["client"]:
        return match["client"].upper() + match["number"]
    return f"{match['client2']}0{match['number2']}"


def before_code(name: str) -> str:
    """What a project folder's name says before its code: "Final-" in "Final-FCi011-First Data"."""
    match = FOLDER_CODE.match(name or "")
    return match["before"] if match else ""


@functools.lru_cache(maxsize=65536)
def _folder_clients(folder: str) -> frozenset[str]:
    codes = (folder_code(part) for part in re.split(r"[\\/]+", folder))
    return frozenset(code[:-3] for code in codes if code)


def path_clients(path: str) -> frozenset[str]:
    """Every client an image belongs to: the codes of all its folders, whatever the file is
    called, plus the exact codes in its own name. Same rule as src/shared/nda.js."""
    folder, _, name = path.replace("/", "\\").rpartition("\\")
    clients = _folder_clients(folder)
    in_name = {code[:-3] for code in PROJECT_CODE.findall(name)}
    return clients if in_name <= clients else clients | in_name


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
    exclude_patterns: tuple[str, ...] = ()
    exclude_files: tuple[str, ...] = ()
    sequence_min_frames: int = 24
    sequence_samples: int = 3
    include_words: tuple[str, ...] = ()
    include_match: str = "contains"

    @classmethod
    def from_json(cls, raw: dict) -> "ScanConfig":
        merged = {**DEFAULT_SCAN, **(raw or {})}
        low = lambda items: {_plain(str(i).strip()) for i in items if str(i).strip()}
        return cls(
            roots=[str(r).strip() for r in merged["roots"] if str(r).strip()],
            include_folders=folder_forms(merged["includeFolders"]),
            extensions={e if e.startswith(".") else "." + e for e in low(merged["extensions"])},
            exclude_folders={e for e in low(merged["excludeFolders"]) if "*" not in e},
            exclude_patterns=tuple(sorted(e for e in low(merged["excludeFolders"]) if "*" in e)),
            exclude_files=tuple(sorted(low(merged.get("excludeFiles") or []))),
            include_words=tuple(sorted(low(merged["includeFolders"]))),
            include_match="exact" if merged.get("includeMatch") == "exact" else "contains",
            sequence_min_frames=max(2, int(merged.get("sequenceMinFrames") or 24)),
            sequence_samples=max(1, int(merged.get("sequenceSamples") or 3)),
        )


def _plain(text: str) -> str:
    """Lower case without accents, so "mascara" also matches "Máscara"."""
    return "".join(c for c in unicodedata.normalize("NFD", text.lower()) if not unicodedata.combining(c))


def is_excluded(name: str, config: "ScanConfig") -> bool:
    """Exact names, or patterns with "*" ("fondo*", "*.fbm"), any case."""
    low = _plain(name)
    if low in config.exclude_folders:
        return True
    return any(fnmatch.fnmatchcase(low, pattern) for pattern in config.exclude_patterns)


def is_excluded_file(name: str, config: "ScanConfig") -> bool:
    """File-name patterns, matched against the name without its extension, any case."""
    if not config.exclude_files:
        return False
    stem = _plain(os.path.splitext(name)[0]).strip()
    return any(fnmatch.fnmatchcase(stem, pattern) for pattern in config.exclude_files)


@dataclass
class Library:
    root: Path
    manifest: dict
    cache: Path
    scan: ScanConfig
    taxonomy: dict = field(default_factory=dict)
    removed: frozenset[str] = frozenset()  # hashes of the images taken out of the app by hand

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
        # Only hidden: the files and the index keep them, so emptying the list brings them back.
        # By hash, so a new scan, a copy or a moved file does not bring them back.
        self.removed = frozenset(_read_json(self.root / "config" / "hidden-images.json", []))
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
