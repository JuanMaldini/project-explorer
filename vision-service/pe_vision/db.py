"""SQLite index.

Two levels:
  * `images`: one row per file found on disk (path, project, preview/final).
  * `content`: one row per distinct file *content* (hash). Analysis hangs off
    the hash, so a render copied byte-for-byte into preview/ and finals/ is
    decoded and analysed once.

The working database lives in this PC's cache (WAL mode). Published snapshots
in the library are plain, self-contained copies (see publish.py), because
SQLite in WAL mode must not live on a network share.
"""

from __future__ import annotations

import sqlite3
from pathlib import Path

SCHEMA_VERSION = 1

SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS images (
  id            INTEGER PRIMARY KEY,
  path          TEXT NOT NULL UNIQUE COLLATE NOCASE,
  root          TEXT NOT NULL,
  size          INTEGER NOT NULL,
  mtime         REAL NOT NULL,
  project_code  TEXT NOT NULL DEFAULT '',
  project_dir   TEXT NOT NULL DEFAULT '',
  kind          TEXT NOT NULL DEFAULT 'other',   -- final | preview | other
  hash          TEXT,                            -- NULL until ingested
  ingest_error  TEXT,
  missing       INTEGER NOT NULL DEFAULT 0,
  scan_id       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS images_hash ON images(hash);
CREATE INDEX IF NOT EXISTS images_code ON images(project_code);

CREATE TABLE IF NOT EXISTS content (
  hash      TEXT PRIMARY KEY,
  width     INTEGER,
  height    INTEGER,
  phash     INTEGER,
  group_id  INTEGER,
  ingested_at REAL
);
CREATE INDEX IF NOT EXISTS content_group ON content(group_id);

-- Which model (and which version of it) has already processed a hash.
CREATE TABLE IF NOT EXISTS analysis (
  hash    TEXT NOT NULL,
  stage   TEXT NOT NULL,
  version TEXT NOT NULL,
  done_at REAL NOT NULL,
  error   TEXT,
  PRIMARY KEY (hash, stage)
);

CREATE TABLE IF NOT EXISTS embeddings (
  hash  TEXT PRIMARY KEY,
  model TEXT NOT NULL,
  vec   BLOB NOT NULL                  -- float16, L2-normalised
);

CREATE TABLE IF NOT EXISTS tags (
  hash   TEXT NOT NULL,
  grp    TEXT NOT NULL,                -- setting | time | space | style | lighting | material | objects
  label  TEXT NOT NULL,                -- taxonomy id
  score  REAL NOT NULL,
  source TEXT NOT NULL,                -- siglip | florence
  PRIMARY KEY (hash, grp, label, source)
);
CREATE INDEX IF NOT EXISTS tags_label ON tags(grp, label);

CREATE TABLE IF NOT EXISTS detections (
  id        INTEGER PRIMARY KEY,
  hash      TEXT NOT NULL,
  label     TEXT NOT NULL,             -- taxonomy id, or '' when unmapped
  raw_label TEXT NOT NULL,
  x REAL, y REAL, w REAL, h REAL       -- normalised 0..1
);
CREATE INDEX IF NOT EXISTS detections_hash ON detections(hash);

CREATE TABLE IF NOT EXISTS colors (
  hash  TEXT NOT NULL,
  rank  INTEGER NOT NULL,
  hex   TEXT NOT NULL,
  name  TEXT NOT NULL,                 -- taxonomy color id
  ratio REAL NOT NULL,
  l REAL, a REAL, b REAL,
  PRIMARY KEY (hash, rank)
);
CREATE INDEX IF NOT EXISTS colors_name ON colors(name);

CREATE TABLE IF NOT EXISTS captions (hash TEXT PRIMARY KEY, text TEXT NOT NULL);

-- Qwen3-VL description: `data` is the parsed JSON, `text` its searchable flattening.
CREATE TABLE IF NOT EXISTS descriptions (
  hash  TEXT PRIMARY KEY,
  model TEXT NOT NULL,
  data  TEXT NOT NULL,
  text  TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(hash UNINDEXED, body, tokenize='unicode61 remove_diacritics 2');
"""


def connect(path: Path, readonly: bool = False) -> sqlite3.Connection:
    if readonly:
        conn = sqlite3.connect(f"file:{path.as_posix()}?mode=ro", uri=True, check_same_thread=False)
    else:
        conn = sqlite3.connect(path, check_same_thread=False, timeout=30)
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute("PRAGMA cache_size=-65536")
    return conn


# Columns added after the first release: (table, column, definition).
MIGRATIONS = [
    ("images", "seq_name", "TEXT NOT NULL DEFAULT ''"),
    ("images", "seq_frames", "INTEGER NOT NULL DEFAULT 0"),
    ("images", "seq_index", "INTEGER NOT NULL DEFAULT 0"),
]


def init(conn: sqlite3.Connection) -> None:
    conn.executescript(SCHEMA)
    for table, column, definition in MIGRATIONS:
        existing = {row[1] for row in conn.execute(f"PRAGMA table_info({table})")}
        if column not in existing:
            conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")
    conn.execute(
        "INSERT OR IGNORE INTO meta(key, value) VALUES ('schema', ?), ('version', '0')",
        (str(SCHEMA_VERSION),),
    )
    conn.commit()


def get_meta(conn: sqlite3.Connection, key: str, default: str = "") -> str:
    row = conn.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
    return row["value"] if row else default


def set_meta(conn: sqlite3.Connection, key: str, value) -> None:
    conn.execute(
        "INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, str(value)),
    )
