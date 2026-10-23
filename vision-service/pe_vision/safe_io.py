"""The only door through which this service writes to disk.

Project folders and the server are read-only, always. Every write goes through
`SafeIO`, which resolves the target and refuses it unless it sits inside one of
the allowed roots (the library folder and this PC's local cache). Scan roots
are registered as forbidden too, so even a library placed *inside* a scan root
by mistake cannot be written through.

Reading source images goes through `read_source_bytes`, which opens files with
mode "rb" only.
"""

from __future__ import annotations

import os
import shutil
import tempfile
import time
from pathlib import Path


class WriteRefused(PermissionError):
    pass


def _key(path: str | os.PathLike) -> str:
    """Comparable absolute form: one separator, lowercase (Windows is case-insensitive)."""
    resolved = os.path.abspath(os.fspath(path))
    return os.path.normcase(resolved).rstrip("\\/")


def is_inside(child: str | os.PathLike, root: str | os.PathLike) -> bool:
    c, r = _key(child), _key(root)
    return c == r or c.startswith(r + os.sep)


class SafeIO:
    def __init__(self) -> None:
        self._allowed: list[str] = []
        self._forbidden: list[str] = []

    def allow(self, root: str | os.PathLike) -> None:
        key = _key(root)
        if key not in self._allowed:
            self._allowed.append(key)

    def forbid(self, root: str | os.PathLike) -> None:
        key = _key(root)
        if key not in self._forbidden:
            self._forbidden.append(key)

    def reset(self) -> None:
        self._allowed.clear()
        self._forbidden.clear()

    def check(self, target: str | os.PathLike) -> Path:
        key = _key(target)
        if any(key == f or key.startswith(f + os.sep) for f in self._forbidden):
            raise WriteRefused(f"Refused: {target} is inside a read-only scan root")
        if not any(key == a or key.startswith(a + os.sep) for a in self._allowed):
            raise WriteRefused(f"Refused: {target} is outside the library and the local cache")
        return Path(os.path.abspath(os.fspath(target)))

    def mkdir(self, target: str | os.PathLike) -> Path:
        path = self.check(target)
        path.mkdir(parents=True, exist_ok=True)
        return path

    def write_bytes(self, target: str | os.PathLike, data: bytes) -> Path:
        """Atomic: temp file in the same folder, then replace (retrying on SMB hiccups)."""
        path = self.check(target)
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(prefix=path.name + ".", suffix=".tmp", dir=path.parent)
        try:
            with os.fdopen(fd, "wb") as handle:
                handle.write(data)
                handle.flush()
                os.fsync(handle.fileno())
            self._replace(tmp, path)
        except BaseException:
            try:
                os.unlink(tmp)
            except OSError:
                pass
            raise
        return path

    def write_text(self, target: str | os.PathLike, text: str) -> Path:
        return self.write_bytes(target, text.encode("utf-8"))

    def copy_file(self, source: str | os.PathLike, target: str | os.PathLike) -> Path:
        """Copies into an allowed place (the source is only read)."""
        path = self.check(target)
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(path.name + f".{os.getpid()}.tmp")
        self.check(tmp)
        shutil.copyfile(source, tmp)
        self._replace(str(tmp), path)
        return path

    def remove(self, target: str | os.PathLike) -> None:
        path = self.check(target)
        try:
            path.unlink()
        except FileNotFoundError:
            pass

    @staticmethod
    def _replace(tmp: str, path: Path) -> None:
        for attempt in range(6):
            try:
                os.replace(tmp, path)
                return
            except PermissionError:
                if attempt == 5:
                    raise
                time.sleep(0.05 * (attempt + 1))


def read_source_bytes(path: str | os.PathLike) -> bytes:
    """Reads a source image. Read-only by construction: mode "rb", nothing else."""
    with open(path, "rb") as handle:
        return handle.read()


# One instance for the whole service; `library.open_library` configures it.
safe_io = SafeIO()
