import json
import os
import shutil
import uuid
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

REPO = Path(__file__).resolve().parents[2]


def make_image(path: Path, color, size=(640, 480), fmt=None, noise_seed=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    array = np.zeros((size[1], size[0], 3), dtype=np.uint8)
    array[:] = color
    if noise_seed is not None:
        rng = np.random.default_rng(noise_seed)
        array[: size[1] // 2] = rng.integers(0, 255, (size[1] // 2, size[0], 3), dtype=np.uint8)
    Image.fromarray(array).save(path, format=fmt)


@pytest.fixture
def local_cache(tmp_path, monkeypatch):
    cache = tmp_path / "local"
    monkeypatch.setenv("PE_VISION_LOCAL", str(cache))
    return cache


@pytest.fixture
def source_tree(tmp_path):
    """A fake share: two projects, an excluded textures folder, a loose image."""
    root = tmp_path / "jobs"
    make_image(root / "ARC029- Sala de Espera" / "Preview" / "Preview ARC029-View 1.jpg", (200, 180, 150), noise_seed=1)
    make_image(root / "ARC029- Sala de Espera" / "Finals" / "ARC029-View 1.tif", (200, 180, 150), noise_seed=1)
    make_image(root / "ARC029- Sala de Espera" / "Textures" / "wood.jpg", (120, 80, 40))
    make_image(root / "ARC029- Sala de Espera" / "notes.jpg", (10, 10, 10))
    make_image(root / "2024" / "GLO004-TED Offices" / "previews" / "v2" / "office.png", (30, 60, 160), noise_seed=7)
    make_image(root / "Misc" / "final" / "no-code.jpg", (240, 240, 240), noise_seed=3)
    (root / "ARC029- Sala de Espera" / "Preview" / "readme.txt").write_text("not an image")
    return root


@pytest.fixture
def library_dir(tmp_path, source_tree):
    """A library as Electron would create it."""
    lib = tmp_path / "library"
    for sub in ["config", "db", "vectors", "thumbs", "imports", "locks", "logs"]:
        (lib / sub).mkdir(parents=True)
    shutil.copy(REPO / "resources" / "vision" / "taxonomy.default.json", lib / "config" / "taxonomy.json")
    (lib / "config" / "scan-roots.json").write_text(
        json.dumps(
            {
                "roots": [str(source_tree)],
                "includeFolders": ["preview", "previews", "final", "finals"],
                "extensions": [".jpg", ".jpeg", ".png", ".tif", ".tiff"],
                "excludeFolders": ["textures"],
            }
        )
    )
    (lib / ".projectexplorer").write_text(
        json.dumps({"format": "pe-library", "version": 1, "id": str(uuid.uuid4()), "name": "Test"})
    )
    return lib


def snapshot_tree(root: Path) -> dict:
    """Everything that could reveal a write: every path, size and mtime."""
    result = {}
    for dirpath, dirnames, filenames in os.walk(root):
        for name in dirnames + filenames:
            full = Path(dirpath) / name
            stat = full.stat()
            result[str(full)] = (stat.st_size, stat.st_mtime_ns, full.is_dir())
    return result
