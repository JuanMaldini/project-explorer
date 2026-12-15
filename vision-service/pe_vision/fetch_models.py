"""python -m pe_vision.fetch_models

Downloads the models that search needs (only SigLIP 2) into this PC's models
folder, printing one progress line every few percent so the installer can show
it. Files already downloaded are not fetched again. Then runs one text search
embedding, offline, exactly as the app will: if it passes, search works.
"""

from __future__ import annotations

import os
import sys
import threading
import time
from pathlib import Path

from .library import models_dir

os.environ.setdefault("HF_HOME", str(models_dir()))
os.environ["HF_HUB_DISABLE_PROGRESS_BARS"] = "1"
# Plain HTTP downloads write into a growing .incomplete file, which is what we measure.
os.environ["HF_HUB_DISABLE_XET"] = "1"
# The model is public: never send a token that happens to be on the PC.
os.environ["HF_HUB_DISABLE_IMPLICIT_TOKEN"] = "1"
# Windows without Developer Mode has no symlinks: the cache copies instead, which is fine.
os.environ["HF_HUB_DISABLE_SYMLINKS_WARNING"] = "1"

# Same id as pe_vision.models.siglip (not imported: that would load torch).
SIGLIP_ID = "google/siglip2-so400m-patch16-384"
PATTERNS = ["*.json", "*.safetensors", "tokenizer.model"]

GB = 1024**3


def _folder_size(path: Path) -> int:
    total = 0
    for root, _dirs, files in os.walk(path):
        for name in files:
            try:
                total += os.path.getsize(os.path.join(root, name))
            except OSError:
                pass
    return total


def fetch(repo_id: str) -> None:
    from fnmatch import fnmatch

    from huggingface_hub import HfApi, snapshot_download
    from huggingface_hub.utils import logging as hf_logging

    # Hides "unauthenticated requests" advice: no token is needed for a public model.
    hf_logging.set_verbosity_error()

    info = HfApi().model_info(repo_id, files_metadata=True)
    wanted = [s for s in info.siblings if any(fnmatch(s.rfilename, p) for p in PATTERNS)]
    total = sum(s.size or 0 for s in wanted)
    blobs = Path(os.environ["HF_HOME"]) / "hub" / f"models--{repo_id.replace('/', '--')}" / "blobs"
    start = _folder_size(blobs) if blobs.exists() else 0

    print(f"Model {repo_id}: {total / GB:.2f} GB", flush=True)
    done = threading.Event()
    error: list[BaseException] = []

    def run():
        try:
            snapshot_download(repo_id, revision=info.sha, allow_patterns=PATTERNS)
        except BaseException as err:  # noqa: BLE001 - reported below
            error.append(err)
        finally:
            done.set()

    threading.Thread(target=run, daemon=True).start()
    last = -1
    while not done.wait(2.0):
        have = _folder_size(blobs) if blobs.exists() else 0
        percent = min(99, int(have * 100 / total)) if total else 0
        if have > start and percent >= last + 5:
            last = percent
            print(f"  downloading model: {have / GB:.2f} / {total / GB:.2f} GB ({percent}%)", flush=True)
    if error:
        raise error[0]
    print(f"Model {repo_id}: ready", flush=True)


def check_libraries() -> None:
    import fastapi  # noqa: F401
    import PIL  # noqa: F401
    import scipy  # noqa: F401
    import torch
    import transformers  # noqa: F401

    from .device import describe

    print(f"Libraries OK: torch {torch.__version__} on {describe()}", flush=True)


def check_search() -> None:
    """Loads SigLIP from the local files only and embeds a query, like the app does."""
    os.environ["HF_HUB_OFFLINE"] = "1"
    from transformers.utils import logging as tf_logging

    from .models.siglip import Siglip

    tf_logging.set_verbosity_error()
    tf_logging.disable_progress_bar()

    started = time.perf_counter()
    vector = Siglip().embed_texts(["kitchen with wooden chairs"])[0]
    if vector.shape[0] != 1152:
        raise RuntimeError(f"Unexpected embedding size {vector.shape}")
    print(f"Search test OK ({time.perf_counter() - started:.1f} s)", flush=True)


def main() -> int:
    try:
        check_libraries()
        fetch(SIGLIP_ID)
        check_search()
    except Exception as err:  # noqa: BLE001
        print(f"Setup check failed: {type(err).__name__}: {err}", file=sys.stderr, flush=True)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
