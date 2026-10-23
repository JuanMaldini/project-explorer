"""Read-only discovery of renders under the scan roots.

Only `os.scandir` is used. On Windows the size and mtime of each file come
with the directory listing itself, so a scan costs one network round-trip per
folder and opens no file. Folders are listed in parallel because on a NAS the
time goes into latency, not bandwidth.

An image is kept when one of its ancestor folders (below the root) is named
like an include folder (preview, finals, ...). Its project code comes from the
file name first, then from the closest folder that has one.
"""

from __future__ import annotations

import os
import threading
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from dataclasses import dataclass
from typing import Callable, Iterator

from .library import ScanConfig, extract_code


@dataclass(frozen=True)
class Found:
    path: str
    root: str
    size: int
    mtime: float
    project_code: str
    project_dir: str
    kind: str  # final | preview | other


@dataclass(frozen=True)
class _Dir:
    path: str
    root: str
    depth: int
    kind: str          # '' until inside an include folder
    code: str          # closest code seen in a folder name
    project_dir: str


def _kind_for(name: str, include: set[str]) -> str:
    low = name.lower()
    if low not in include:
        return ""
    if "final" in low:
        return "final"
    if "preview" in low:
        return "preview"
    return "other"


def _list(entry: _Dir, config: ScanConfig):
    subdirs: list[_Dir] = []
    files: list[Found] = []
    errors: list[str] = []
    try:
        with os.scandir(entry.path) as it:
            for item in it:
                name = item.name
                try:
                    if item.is_dir(follow_symlinks=False):
                        low = name.lower()
                        if low in config.exclude_folders or name.startswith((".", "$", "~")):
                            continue
                        code = extract_code(name)
                        # The topmost folder with a code is the project; failing
                        # that, the first level below the root.
                        if entry.project_dir:
                            project_dir = entry.project_dir
                            if code and not extract_code(os.path.basename(project_dir)):
                                project_dir = item.path
                        else:
                            project_dir = item.path
                        subdirs.append(
                            _Dir(
                                path=item.path,
                                root=entry.root,
                                depth=entry.depth + 1,
                                kind=_kind_for(name, config.include_folders) or entry.kind,
                                code=code or entry.code,
                                project_dir=project_dir,
                            )
                        )
                    elif entry.kind and item.is_file(follow_symlinks=False):
                        ext = os.path.splitext(name)[1].lower()
                        if ext not in config.extensions or name.startswith(("._", "~")):
                            continue
                        stat = item.stat(follow_symlinks=False)
                        files.append(
                            Found(
                                path=item.path,
                                root=entry.root,
                                size=stat.st_size,
                                mtime=stat.st_mtime,
                                project_code=extract_code(name) or entry.code,
                                project_dir=entry.project_dir,
                                kind=entry.kind,
                            )
                        )
                except OSError as err:
                    errors.append(f"{item.path}: {err}")
    except OSError as err:
        errors.append(f"{entry.path}: {err}")
    return subdirs, files, errors


@dataclass
class ScanProgress:
    folders: int = 0
    images: int = 0
    errors: int = 0
    current: str = ""


def scan(
    config: ScanConfig,
    *,
    workers: int = 8,
    cancel: threading.Event | None = None,
    progress: Callable[[ScanProgress], None] | None = None,
    errors_out: list[str] | None = None,
) -> Iterator[Found]:
    """Yields every matching image under the configured roots."""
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
            code = extract_code(base)
            start = _Dir(
                path=root,
                root=root,
                depth=0,
                kind=_kind_for(base, config.include_folders),
                code=code,
                # A root that is itself one project folder.
                project_dir=root if code else "",
            )
            pending.add(pool.submit(_list, start, config))

        while pending:
            if cancel is not None and cancel.is_set():
                for future in pending:
                    future.cancel()
                return
            done, pending = wait(pending, return_when=FIRST_COMPLETED)
            for future in done:
                subdirs, files, errs = future.result()
                state.folders += 1
                state.images += len(files)
                state.errors += len(errs)
                if errors_out is not None:
                    errors_out.extend(errs)
                for sub in subdirs:
                    pending.add(pool.submit(_list, sub, config))
                if subdirs:
                    state.current = subdirs[0].path
                if progress is not None:
                    progress(state)
                yield from files
