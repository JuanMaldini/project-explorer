"""Read-only discovery of renders under the scan roots.

Only `os.scandir` is used. On Windows the size and mtime of each file come
with the directory listing itself, so a scan costs one network round-trip per
folder and opens no file. Folders are listed in parallel because on a NAS the
time goes into latency, not bandwidth.

An image is kept when one of its ancestor folders (below the root) is named
like an include folder (preview, finals, ...), or when it sits directly in its
project folder and its name carries the project code. Its project code comes from
the topmost folder that has one, then from the file name (files are often copied
from an earlier project without renaming them).
"""

from __future__ import annotations

import os
import re
import threading
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from dataclasses import dataclass
from typing import Callable, Iterator

from .library import ScanConfig, before_code, extract_code, folder_code, is_excluded, is_excluded_file


@dataclass(frozen=True)
class Found:
    path: str
    root: str
    size: int
    mtime: float
    project_code: str
    project_dir: str
    kind: str  # final | preview | other
    seq_name: str = ""   # "CAM01_####.png" when the file is a sampled frame of a sequence
    seq_frames: int = 0  # frames in that sequence
    seq_index: int = 0   # frame number of this sample


@dataclass(frozen=True)
class _Dir:
    path: str
    root: str
    depth: int
    kind: str          # '' until inside an include folder
    code: str          # code of the project folder
    project_dir: str


def _kind_for(name: str, config: ScanConfig) -> str:
    """'' when the folder is not an include folder; else final | preview | other (renders...)."""
    low = name.lower()
    if config.include_match == "exact":
        if low not in config.include_folders:
            return ""
    elif not any(word in low for word in config.include_words):
        return ""
    if "final" in low:
        return "final"
    if "preview" in low:
        return "preview"
    return "other"


def _loose_kind(entry: _Dir, name: str) -> str:
    """Kind of a render saved directly in its project folder; '' for anything else there.

    Only files named with the project's own code count: references, screenshots and
    textures also end up in that folder.
    """
    if not entry.code or entry.path != entry.project_dir:
        return ""
    if entry.code not in (extract_code(name), folder_code(name)):
        return ""
    return "preview" if "preview" in name.lower() else "final"


FRAME = re.compile(r"^(?P<prefix>.*?)(?P<num>\d{3,})(?P<ext>\.[^.]+)$")


def _pick(count: int, samples: int) -> list[int]:
    """Evenly spread positions: first, (middle...), last."""
    if samples >= count:
        return list(range(count))
    if samples == 1:
        return [count // 2]
    return sorted({round(i * (count - 1) / (samples - 1)) for i in range(samples)})


def collapse_sequences(files: list["Found"], min_frames: int, samples: int) -> tuple[list["Found"], int, int]:
    """Replaces each frame sequence in one folder by a few sampled frames.

    Returns (kept files, sequences found, frames left out).
    """
    runs: dict[tuple[str, str, int], list[tuple[int, Found]]] = {}
    for found in files:
        match = FRAME.match(os.path.basename(found.path))
        if match:
            key = (match["prefix"].lower(), match["ext"].lower(), len(match["num"]))
            runs.setdefault(key, []).append((int(match["num"]), found))
    in_sequence: set[str] = set()
    kept: list[Found] = []
    sequences = skipped = 0
    for (prefix, ext, digits), frames in runs.items():
        if len(frames) < min_frames:
            continue
        frames.sort(key=lambda f: f[0])
        sequences += 1
        original_prefix = os.path.basename(frames[0][1].path)[: len(os.path.basename(frames[0][1].path)) - digits - len(ext)]
        name = f"{original_prefix}{'#' * digits}{ext}"
        chosen = set(_pick(len(frames), samples))
        for position, (number, found) in enumerate(frames):
            in_sequence.add(found.path)
            if position in chosen:
                kept.append(
                    Found(**{**found.__dict__, "seq_name": name, "seq_frames": len(frames), "seq_index": number})
                )
        skipped += len(frames) - len(chosen)
    kept.extend(f for f in files if f.path not in in_sequence)
    return kept, sequences, skipped


@dataclass
class Outside:
    """Images in a folder that is not inside an include folder (not indexed)."""

    folder: str
    project_dir: str
    images: int
    bytes: int
    sample: str


def _list(entry: _Dir, config: ScanConfig, count_outside: bool = False):
    subdirs: list[_Dir] = []
    files: list[Found] = []
    errors: list[str] = []
    outside_images = outside_bytes = 0
    outside_sample = ""
    excluded_files: list[str] = []
    try:
        with os.scandir(entry.path) as it:
            for item in it:
                name = item.name
                try:
                    if item.is_dir(follow_symlinks=False):
                        low = name.lower()
                        if is_excluded(name, config) or name.startswith((".", "$", "~")):
                            continue
                        code = folder_code(name)
                        # The topmost folder with a code is the project; failing
                        # that, the first level below the root.
                        if entry.project_dir:
                            project_dir = entry.project_dir
                            if code and not entry.code:
                                project_dir = item.path
                        else:
                            project_dir = item.path
                        subdirs.append(
                            _Dir(
                                path=item.path,
                                root=entry.root,
                                depth=entry.depth + 1,
                                # The project folder's own name never counts: "XYZ001 Animation"
                                # or "XYZ001 Renderings" would pull in the whole project. What comes
                                # before the code does: "Final-XYZ001" is a delivery folder.
                                kind=(_kind_for(before_code(name), config) or entry.kind)
                                if project_dir == item.path
                                else (_kind_for(name, config) or entry.kind),
                                code=entry.code or code,
                                project_dir=project_dir,
                            )
                        )
                    elif (kind := entry.kind or _loose_kind(entry, name)) and item.is_file(follow_symlinks=False):
                        ext = os.path.splitext(name)[1].lower()
                        if ext not in config.extensions or name.startswith(("._", "~")):
                            continue
                        if is_excluded_file(name, config):
                            excluded_files.append(item.path)
                            continue
                        stat = item.stat(follow_symlinks=False)
                        files.append(
                            Found(
                                path=item.path,
                                root=entry.root,
                                size=stat.st_size,
                                mtime=stat.st_mtime,
                                project_code=entry.code or extract_code(name),
                                project_dir=entry.project_dir,
                                kind=kind,
                            )
                        )
                    elif count_outside and item.is_file(follow_symlinks=False):
                        ext = os.path.splitext(name)[1].lower()
                        if ext in config.extensions and not name.startswith(("._", "~")):
                            outside_images += 1
                            outside_bytes += item.stat(follow_symlinks=False).st_size
                            outside_sample = outside_sample or name
                except OSError as err:
                    errors.append(f"{item.path}: {err}")
    except OSError as err:
        errors.append(f"{entry.path}: {err}")
    outside = (
        Outside(entry.path, entry.project_dir, outside_images, outside_bytes, outside_sample)
        if outside_images
        else None
    )
    sequences = skipped = 0
    if len(files) >= config.sequence_min_frames:
        files, sequences, skipped = collapse_sequences(files, config.sequence_min_frames, config.sequence_samples)
    return subdirs, files, errors, outside, (sequences, skipped), excluded_files


@dataclass
class ScanProgress:
    folders: int = 0
    images: int = 0
    errors: int = 0
    current: str = ""
    sequences: int = 0
    frames_skipped: int = 0


def scan(
    config: ScanConfig,
    *,
    workers: int = 8,
    cancel: threading.Event | None = None,
    progress: Callable[[ScanProgress], None] | None = None,
    errors_out: list[str] | None = None,
    outside_out: list[Outside] | None = None,
    excluded_out: list[str] | None = None,
) -> Iterator[Found]:
    """Yields every matching image under the configured roots.

    With `outside_out`, also counts images that sit outside include folders
    (dry run only: it needs a stat per file, still without opening any).
    """
    count_outside = outside_out is not None
    state = ScanProgress()
    with ThreadPoolExecutor(max_workers=workers, thread_name_prefix="scan") as pool:
        pending = set()
        for root in config.roots:
            if not os.path.isdir(root):
                state.errors += 1
                if errors_out is not None:
                    errors_out.append(f"{root}: not reachable")
                continue
            base = os.path.basename(root.rstrip("\\/"))
            code = folder_code(base)
            start = _Dir(
                path=root,
                root=root,
                depth=0,
                kind="" if code else _kind_for(base, config),
                code=code,
                # A root that is itself one project folder.
                project_dir=root if code else "",
            )
            pending.add(pool.submit(_list, start, config, count_outside))

        while pending:
            if cancel is not None and cancel.is_set():
                for future in pending:
                    future.cancel()
                return
            done, pending = wait(pending, return_when=FIRST_COMPLETED)
            for future in done:
                subdirs, files, errs, outside, (sequences, skipped), excluded = future.result()
                if excluded_out is not None:
                    excluded_out.extend(excluded)
                state.sequences += sequences
                state.frames_skipped += skipped
                if outside is not None and outside_out is not None:
                    outside_out.append(outside)
                state.folders += 1
                state.images += len(files)
                state.errors += len(errs)
                if errors_out is not None:
                    errors_out.extend(errs)
                for sub in subdirs:
                    pending.add(pool.submit(_list, sub, config, count_outside))
                if subdirs:
                    state.current = subdirs[0].path
                if progress is not None:
                    progress(state)
                yield from files
