"""Working database, published snapshots and the indexer lock.

* Each PC works on `<cache>/work.db` (fast, local, WAL).
* After indexing, a self-contained copy is published to `<library>/db/` and
  `db/current.json` points at it. Other PCs pull it when the version changes.
* Only one PC indexes at a time: `<library>/locks/indexer.lock`, refreshed
  while the job runs and considered stale after `LOCK_STALE_SECONDS`.
"""

from __future__ import annotations

import json
import os
import socket
import sqlite3
import tempfile
import time
from pathlib import Path

from . import db
from .library import Library
from .safe_io import safe_io

LOCK_STALE_SECONDS = 15 * 60
KEEP_SNAPSHOTS = 2


def _read_json(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def published(library: Library) -> dict | None:
    pointer = _read_json(library.root / "db" / "current.json")
    if not isinstance(pointer, dict) or not pointer.get("file"):
        return None
    return pointer


def open_work_db(library: Library, allow_pull: bool = True) -> sqlite3.Connection:
    """Opens this PC's working DB, first pulling a newer published snapshot if there is one."""
    pointer = published(library) if allow_pull else None
    local_version = 0
    if library.work_db.exists():
        probe = db.connect(library.work_db)
        try:
            db.init(probe)
            local_version = int(db.get_meta(probe, "version", "0") or 0)
        finally:
            probe.close()

    if pointer and int(pointer.get("version", 0)) > local_version:
        source = library.root / "db" / pointer["file"]
        if source.exists():
            for suffix in ("", "-wal", "-shm"):
                safe_io.remove(str(library.work_db) + suffix)
            safe_io.copy_file(source, library.work_db)

    conn = db.connect(library.work_db)
    db.init(conn)
    return conn


def publish(library: Library, conn: sqlite3.Connection) -> dict:
    """Writes a consistent copy of the working DB into the library."""
    version = int(db.get_meta(conn, "version", "0") or 0) + 1
    db.set_meta(conn, "version", version)
    db.set_meta(conn, "published_at", time.time())
    db.set_meta(conn, "published_by", socket.gethostname())
    conn.commit()

    file_name = f"library-{version:06d}.db"
    fd, tmp_name = tempfile.mkstemp(suffix=".db", dir=library.cache)
    os.close(fd)
    tmp = Path(tmp_name)
    try:
        target = sqlite3.connect(tmp)
        try:
            conn.backup(target)
            target.execute("PRAGMA journal_mode=DELETE")
            target.execute("VACUUM")
        finally:
            target.close()
        safe_io.copy_file(tmp, library.root / "db" / file_name)
    finally:
        safe_io.remove(tmp)

    pointer = {"version": version, "file": file_name, "publishedAt": time.time(), "by": socket.gethostname()}
    safe_io.write_text(library.root / "db" / "current.json", json.dumps(pointer, indent=2))

    snapshots = sorted((library.root / "db").glob("library-*.db"))
    for old in snapshots[:-KEEP_SNAPSHOTS]:
        safe_io.remove(old)
    return pointer


class IndexerLock:
    def __init__(self, library: Library):
        self.path = library.root / "locks" / "indexer.lock"
        self.me = {"host": socket.gethostname(), "pid": os.getpid()}
        self.held = False
        self._last_beat = 0.0

    def holder(self) -> dict | None:
        current = _read_json(self.path)
        if not isinstance(current, dict):
            return None
        if time.time() - float(current.get("heartbeat", 0)) > LOCK_STALE_SECONDS:
            return None
        return current

    def acquire(self) -> None:
        current = self.holder()
        if current and (current.get("host"), current.get("pid")) != (self.me["host"], self.me["pid"]):
            raise RuntimeError(f"{current.get('host')} is already indexing this library")
        self._write()
        self.held = True

    def beat(self) -> None:
        if self.held and time.time() - self._last_beat > 30:
            self._write()

    def release(self) -> None:
        if self.held:
            safe_io.remove(self.path)
            self.held = False

    def _write(self) -> None:
        now = time.time()
        safe_io.write_text(self.path, json.dumps({**self.me, "heartbeat": now}))
        self._last_beat = now
