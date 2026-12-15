"""The indexing job: scan -> ingest -> siglip -> zeroshot -> florence -> groups -> publish.

Every stage is incremental: it only processes what is new, changed, or was
produced by an older model/taxonomy version, so stopping and restarting
loses at most one batch.
"""

from __future__ import annotations

import json
import os
import threading
import time
import traceback
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field

import numpy as np

from . import db, runlog, store
from .colors import Palette
from .ingest import ingest_file, load_preview
from .library import Library
from .scanner import Outside, ScanProgress, scan
from .taxonomy import Taxonomy
from .zeroshot import MULTI_MIN

STAGES = ["scan", "ingest", "siglip", "zeroshot", "florence", "groups", "describe", "publish"]

INGEST_WORKERS = int(os.environ.get("PE_VISION_INGEST_WORKERS", "6"))
SIGLIP_BATCH = 32
FLORENCE_BATCH = 16
DESCRIBE_BATCH = int(os.environ.get("PE_VISION_DESCRIBE_BATCH", "4"))
COMMIT_EVERY = 64
WAVE = int(os.environ.get("PE_VISION_WAVE", "1000"))  # images read per batch before analysing them
WAVE_STAGES = ("ingest", "siglip", "zeroshot", "florence")

ZS_VERSION = "softmax-v1"  # bump when zeroshot.py scoring changes
META_VERSION = "meta-v1"   # bump when meta_tags() changes


def meta_tags(width: int, height: int, animation: bool) -> list[tuple[str, str]]:
    """Tags read from the file itself: format, resolution, still or animation frame."""
    tags: list[tuple[str, str]] = [("media", "animation" if animation else "still")]
    if width and height:
        ratio = width / height
        if ratio >= 2.0:
            shape = "panoramic"
        elif ratio > 1.1:
            shape = "landscape"
        elif ratio < 0.9:
            shape = "portrait"
        else:
            shape = "square"
        long_side = max(width, height)
        if long_side >= 3800:
            res = "res4k"
        elif long_side >= 2500:
            res = "res2k"
        elif long_side >= 1280:
            res = "hd"
        else:
            res = "lowres"
        tags += [("format", shape), ("resolution", res)]
    return tags
SAME_PHASH = 8           # max Hamming distance for "same render"
SAME_EMBEDDING = 0.97    # min cosine for "same render"


@dataclass
class JobState:
    running: bool = False
    paused: bool = False
    stage: str = ""
    done: int = 0
    total: int = 0
    detail: str = ""
    started_at: float = 0.0
    finished_at: float = 0.0
    dry_run: bool = False
    summary: dict = field(default_factory=dict)
    errors: list[str] = field(default_factory=list)
    last_error: str = ""
    batch: str = ""

    def public(self) -> dict:
        return {
            "running": self.running,
            "paused": self.paused,
            "stage": self.stage,
            "done": self.done,
            "total": self.total,
            "detail": self.detail,
            "startedAt": self.started_at,
            "finishedAt": self.finished_at,
            "dryRun": self.dry_run,
            "summary": self.summary,
            "errors": self.errors[-50:],
            "errorCount": len(self.errors),
            "lastError": self.last_error,
            "batch": self.batch,
        }


class Cancelled(Exception):
    pass


def _merge_timings(timings: list[dict]) -> list[dict]:
    """One line per stage, adding up the batches."""
    merged: dict[str, dict] = {}
    for t in timings:
        entry = merged.setdefault(t["stage"], {"stage": t["stage"], "done": 0, "total": 0, "seconds": 0.0, "batches": 0})
        entry["done"] += t["done"]
        entry["total"] += t["total"]
        entry["seconds"] = round(entry["seconds"] + t["seconds"], 1)
        entry["batches"] += 1
    return list(merged.values())


def _similar_pairs(members) -> list[tuple[int, int]]:
    """Index pairs that look like the same render: close pHash or near-identical embedding."""
    n = len(members)
    hashes = np.array([(m["phash"] or 0) & ((1 << 64) - 1) for m in members], dtype=np.uint64)
    dim = next((len(m["vec"]) // 2 for m in members if m["vec"]), 0)
    vecs = np.zeros((n, dim), dtype=np.float32)
    has_vec = np.zeros(n, dtype=bool)
    for i, m in enumerate(members):
        if m["vec"]:
            vecs[i] = np.frombuffer(m["vec"], dtype=np.float16)
            has_vec[i] = True

    pairs: list[tuple[int, int]] = []
    block = 256  # keeps the bit matrix at block x n x 64 bytes
    for start in range(0, n, block):
        rows = slice(start, min(start + block, n))
        xor = hashes[rows, None] ^ hashes[None, :]
        distance = np.unpackbits(xor.view(np.uint8).reshape(xor.shape[0], n, 8), axis=-1).sum(-1)
        same = distance <= SAME_PHASH
        if dim:
            close = (vecs[rows] @ vecs.T) >= SAME_EMBEDDING
            same |= close & has_vec[rows, None] & has_vec[None, :]
        a, b = np.nonzero(same)
        a += start
        keep = b > a
        pairs.extend(zip(a[keep].tolist(), b[keep].tolist()))
    return pairs


class Indexer:
    def __init__(self, models):
        self.models = models          # pe_vision.app.Models (lazy loaders)
        self.state = JobState()
        self._cancel = threading.Event()
        self._resume = threading.Event()
        self._resume.set()
        self._thread: threading.Thread | None = None
        self.on_finished = None       # callback(library) after a publish
        self._timings: list[dict] = []
        self._stage_started = 0.0

    # ------------------------------------------------------------- control

    def start(self, library: Library, stages: list[str] | None = None, dry_run: bool = False) -> None:
        if self.state.running:
            raise RuntimeError("Indexing is already running")
        self._cancel.clear()
        self._resume.set()
        self.state = JobState(running=True, started_at=time.time(), dry_run=dry_run)
        self._timings: list[dict] = []
        self._stage_started = 0.0
        wanted = [s for s in STAGES if not stages or s in stages]
        self._thread = threading.Thread(
            target=self._run, args=(library, wanted, dry_run), name="indexer", daemon=True
        )
        self._thread.start()

    def pause(self) -> None:
        self.state.paused = True
        self._resume.clear()

    def resume(self) -> None:
        self.state.paused = False
        self._resume.set()

    def cancel(self) -> None:
        self._cancel.set()
        self._resume.set()

    def _checkpoint(self) -> None:
        self._resume.wait()
        if self._cancel.is_set():
            raise Cancelled()

    def _error(self, message: str) -> None:
        self.state.errors.append(message)
        if len(self.state.errors) > 2000:
            del self.state.errors[:1000]

    def _set(self, stage: str, total: int = 0, detail: str = "") -> None:
        self._close_stage()
        label = getattr(self, "_batch_label", "")
        if label and not detail:
            detail = label
        self.state.stage, self.state.total, self.state.done, self.state.detail = stage, total, 0, detail
        self.state.batch = label
        self._stage_started = time.time()

    def _close_stage(self) -> None:
        """Records the stage that just ended (for the run log)."""
        started = getattr(self, "_stage_started", 0.0)
        if started and self.state.stage:
            self._timings.append({
                "stage": self.state.stage,
                "done": self.state.done,
                "total": self.state.total,
                "seconds": round(time.time() - started, 1),
            })
        self._stage_started = 0.0

    # ----------------------------------------------------------------- run

    def _run(self, library: Library, stages: list[str], dry_run: bool) -> None:
        lock = store.IndexerLock(library)
        conn = None
        result = "finished"
        try:
            library.reload_config()
            if dry_run:
                self._dry_run(library)
                return
            lock.acquire()
            conn = store.open_work_db(library)
            self.lock = lock
            taxonomy = Taxonomy(library.taxonomy)
            self._run_stages(library, conn, taxonomy, stages)
            if self.on_finished:
                self.on_finished(library)
        except Cancelled:
            result = "stopped"
            self.state.detail = "Stopped: run Index now to continue where it left off"
        except Exception as err:  # noqa: BLE001 - surfaced to the UI
            result = "failed"
            self.state.last_error = f"{type(err).__name__}: {err}"
            self._error(traceback.format_exc(limit=3))
        finally:
            if conn is not None:
                conn.commit()
                conn.close()
            lock.release()
            self._close_stage()
            self.state.finished_at = time.time()
            self.state.summary["result"] = result
            if not dry_run:
                self._write_index_log(library, result)
            self.state.running = False
            self.state.paused = False

    def _run_stages(self, library: Library, conn, taxonomy: Taxonomy, stages: list[str]) -> None:
        """Runs the stages in order, but reads and analyses images in batches.

        ingest -> siglip -> zeroshot -> florence repeat per batch of WAVE images,
        so tags and objects become searchable within minutes instead of after
        every file has been read. groups, describe and publish need everything
        and run once at the end.
        """
        waves = [s for s in stages if s in WAVE_STAGES]
        batched = "ingest" in waves and len(waves) > 1
        done_waves = False
        for stage in stages:
            if batched and stage in WAVE_STAGES:
                if done_waves:
                    continue
                done_waves = True
                batch = 0
                while True:
                    batch += 1
                    pending = self._ingest_pending(conn)
                    self._batch_label = f"Batch {batch} · {pending:,} images left to read"
                    for wave_stage in waves:
                        self._checkpoint()
                        if wave_stage == "ingest":
                            self._stage_ingest(library, conn, taxonomy, limit=WAVE)
                        else:
                            getattr(self, f"_stage_{wave_stage}")(library, conn, taxonomy)
                        self.lock.beat()
                    if self._ingest_pending(conn) == 0:
                        break
                self._batch_label = ""
                continue
            self._checkpoint()
            getattr(self, f"_stage_{stage}")(library, conn, taxonomy)
            self.lock.beat()

    @staticmethod
    def _ingest_pending(conn) -> int:
        return conn.execute(
            "SELECT COUNT(*) FROM images WHERE hash IS NULL AND missing = 0 AND ingest_error IS NULL"
        ).fetchone()[0]

    def _write_index_log(self, library: Library, result: str) -> None:
        report = {
            "kind": "index",
            "host": runlog.host(),
            "startedAt": self.state.started_at,
            "finishedAt": self.state.finished_at,
            "seconds": round(self.state.finished_at - self.state.started_at, 1),
            "result": result,
            "stages": _merge_timings(self._timings),
            "summary": {k: v for k, v in self.state.summary.items() if k != "byProject"},
            "lastError": self.state.last_error,
            "errorCount": len(self.state.errors),
            "errors": self.state.errors[-2000:],
        }
        self.state.summary["log"] = runlog.write(library, "index", report, runlog.index_text(report))

    # ------------------------------------------------------------ dry run

    def _dry_run(self, library: Library) -> None:
        """Lists folders only: counts what would be indexed, per project. Opens no file."""
        self._set("scan", detail="Dry run")
        projects: dict[str, dict] = {}
        errors: list[str] = []
        outside: list[Outside] = []
        excluded_files: list[str] = []

        last: list[ScanProgress] = []

        def progress(p: ScanProgress):
            self.state.done, self.state.detail = p.folders, p.current
            last[:] = [p]

        for found in scan(
            library.scan, cancel=self._cancel, progress=progress, errors_out=errors, outside_out=outside,
            excluded_out=excluded_files,
        ):
            key = found.project_code or os.path.basename(found.project_dir) or "(no project)"
            entry = projects.setdefault(
                key, {"project": key, "final": 0, "preview": 0, "other": 0, "bytes": 0, "sequenceFrames": 0}
            )
            entry[found.kind] += 1
            entry["bytes"] += found.size
            if found.seq_name:
                entry["sequenceFrames"] += 1
        if self._cancel.is_set():
            raise Cancelled()
        for message in errors:
            self._error(message)
        rows = sorted(projects.values(), key=lambda e: e["project"])
        outside.sort(key=lambda o: o.images, reverse=True)
        self.state.summary = {
            "projects": len(rows),
            "images": sum(r["final"] + r["preview"] + r["other"] for r in rows),
            "bytes": sum(r["bytes"] for r in rows),
            "folders": self.state.done,
            "stills": sum(r["final"] + r["preview"] + r["other"] - r["sequenceFrames"] for r in rows),
            "sequences": last[0].sequences if last else 0,
            "sequenceSamples": sum(r["sequenceFrames"] for r in rows),
            "framesSkipped": last[0].frames_skipped if last else 0,
            "excludedFiles": len(excluded_files),
            "excludedFilesSample": excluded_files[:: max(1, len(excluded_files) // 300)][:300],
            "outsideImages": sum(o.images for o in outside),
            "outsideBytes": sum(o.bytes for o in outside),
            "outsideFolders": len(outside),
            "outsideTop": [
                {"folder": o.folder, "project": o.project_dir, "images": o.images, "bytes": o.bytes, "sample": o.sample}
                for o in outside[:300]
            ],
            "byProject": rows[:2000],
        }
        self._close_stage()
        finished = time.time()
        report = {
            "kind": "dryrun",
            "host": runlog.host(),
            "startedAt": self.state.started_at,
            "finishedAt": finished,
            "seconds": round(finished - self.state.started_at, 1),
            "roots": library.scan.roots,
            "includeFolders": list(library.scan.include_words),
            "includeMatch": library.scan.include_match,
            "excludeFolders": sorted(library.scan.exclude_folders) + list(library.scan.exclude_patterns),
            "extensions": sorted(library.scan.extensions),
            "excludeFiles": list(library.scan.exclude_files),
            "summary": {**self.state.summary, "byProject": rows},
            "errors": errors,
        }
        self.state.summary["log"] = runlog.write(library, "dryrun", report, runlog.dry_run_text(report))

    # ---------------------------------------------------------------- scan

    def _stage_scan(self, library: Library, conn, taxonomy) -> None:
        self._set("scan")
        scan_id = int(db.get_meta(conn, "scan_id", "0") or 0) + 1
        errors: list[str] = []
        reachable_roots = [r for r in library.scan.roots if os.path.isdir(r)]

        def progress(p: ScanProgress):
            self.state.done, self.state.detail = p.folders, p.current
            self.lock.beat()

        seen = changed = 0
        recoded: set[str] = set()  # same file, new project code: its search text is out of date
        for found in scan(library.scan, cancel=self._cancel, progress=progress, errors_out=errors):
            seen += 1
            row = conn.execute("SELECT id, size, mtime, hash, project_code FROM images WHERE path = ?", (found.path,)).fetchone()
            if row is None:
                conn.execute(
                    """INSERT INTO images(path, root, size, mtime, project_code, project_dir, kind, scan_id,
                                          seq_name, seq_frames, seq_index)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (found.path, found.root, found.size, found.mtime, found.project_code,
                     found.project_dir, found.kind, scan_id, found.seq_name, found.seq_frames, found.seq_index),
                )
                changed += 1
            else:
                modified = row["size"] != found.size or abs(row["mtime"] - found.mtime) > 1
                conn.execute(
                    """UPDATE images SET root=?, size=?, mtime=?, project_code=?, project_dir=?, kind=?,
                       scan_id=?, missing=0, seq_name=?, seq_frames=?, seq_index=?,
                       hash = CASE WHEN ? THEN NULL ELSE hash END,
                       ingest_error = CASE WHEN ? THEN NULL ELSE ingest_error END
                       WHERE id=?""",
                    (found.root, found.size, found.mtime, found.project_code, found.project_dir,
                     found.kind, scan_id, found.seq_name, found.seq_frames, found.seq_index,
                     modified, modified, row["id"]),
                )
                changed += int(modified)
                if row["hash"] and not modified and row["project_code"] != found.project_code:
                    recoded.add(row["hash"])
            if seen % 500 == 0:
                conn.commit()
        if self._cancel.is_set():
            raise Cancelled()

        # Files not seen this time are only flagged, never forgotten: a root
        # may simply be offline. Only roots that were reachable count.
        for root in reachable_roots:
            conn.execute(
                "UPDATE images SET missing = 1 WHERE root = ? AND scan_id <> ?", (root, scan_id)
            )
        db.set_meta(conn, "scan_id", scan_id)
        db.set_meta(conn, "scanned_at", time.time())
        conn.commit()
        self._rebuild_fts(conn, taxonomy, list(recoded))
        for message in errors:
            self._error(message)
        self.state.summary["scan"] = {"seen": seen, "newOrChanged": changed, "recoded": len(recoded), "folders": self.state.done}

    # -------------------------------------------------------------- ingest

    def _stage_ingest(self, library: Library, conn, taxonomy: Taxonomy, limit: int | None = None) -> None:
        rows = conn.execute(
            "SELECT id, path FROM images WHERE hash IS NULL AND missing = 0 AND ingest_error IS NULL ORDER BY id"
            + (f" LIMIT {int(limit)}" if limit else "")
        ).fetchall()
        self._set("ingest", len(rows))
        palette = Palette(taxonomy.colors)

        def work(row):
            try:
                return row, ingest_file(library, palette, row["path"]), None
            except Exception as err:  # noqa: BLE001
                return row, None, f"{type(err).__name__}: {err}"

        with ThreadPoolExecutor(max_workers=INGEST_WORKERS, thread_name_prefix="ingest") as pool:
            for start in range(0, len(rows), COMMIT_EVERY):
                self._checkpoint()
                for row, result, error in pool.map(work, rows[start : start + COMMIT_EVERY]):
                    self.state.done += 1
                    self.state.detail = row["path"]
                    if error:
                        conn.execute("UPDATE images SET ingest_error = ? WHERE id = ?", (error, row["id"]))
                        self._error(f"{row['path']}: {error}")
                        continue
                    conn.execute(
                        """INSERT INTO content(hash, width, height, phash, ingested_at) VALUES (?, ?, ?, ?, ?)
                           ON CONFLICT(hash) DO NOTHING""",
                        (result.hash, result.width, result.height, result.phash, time.time()),
                    )
                    if not conn.execute("SELECT 1 FROM colors WHERE hash = ? LIMIT 1", (result.hash,)).fetchone():
                        conn.executemany(
                            "INSERT INTO colors(hash, rank, hex, name, ratio, l, a, b) VALUES (?,?,?,?,?,?,?,?)",
                            [
                                (result.hash, rank, c["hex"], c["name"], c["ratio"], *c["lab"])
                                for rank, c in enumerate(result.colors)
                            ],
                        )
                    conn.execute("UPDATE images SET hash = ? WHERE id = ?", (result.hash, row["id"]))
                conn.commit()
                self.lock.beat()

    # -------------------------------------------------------------- siglip

    def _pending(self, conn, stage: str, version: str) -> list:
        return conn.execute(
            """SELECT c.hash, (SELECT i.path FROM images i WHERE i.hash = c.hash AND i.missing = 0 LIMIT 1) AS path
               FROM content c
               LEFT JOIN analysis a ON a.hash = c.hash AND a.stage = ?
               WHERE a.version IS NULL OR a.version <> ?
               ORDER BY c.hash""",
            (stage, version),
        ).fetchall()

    def _previews(self, library: Library, rows, pool):
        def load(row):
            try:
                return row, load_preview(library, row["hash"], row["path"]), None
            except Exception as err:  # noqa: BLE001
                return row, None, f"{type(err).__name__}: {err}"

        return list(pool.map(load, rows))

    def _mark(self, conn, content_hash: str, stage: str, version: str, error: str | None = None) -> None:
        conn.execute(
            """INSERT INTO analysis(hash, stage, version, done_at, error) VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(hash, stage) DO UPDATE SET version=excluded.version, done_at=excluded.done_at,
               error=excluded.error""",
            (content_hash, stage, version, time.time(), error),
        )

    def _stage_siglip(self, library: Library, conn, taxonomy) -> None:
        from .models.siglip import VERSION

        rows = self._pending(conn, "siglip", VERSION)
        self._set("siglip", len(rows))
        if not rows:
            return
        self.state.detail = "Loading SigLIP 2…"
        model = self.models.siglip()
        with ThreadPoolExecutor(max_workers=4, thread_name_prefix="preview") as pool:
            for start in range(0, len(rows), SIGLIP_BATCH):
                self._checkpoint()
                loaded = self._previews(library, rows[start : start + SIGLIP_BATCH], pool)
                ok = [(row, image) for row, image, error in loaded if image is not None]
                for row, _, error in loaded:
                    if error:
                        self._mark(conn, row["hash"], "siglip", VERSION, error)
                        self._error(f"{row['path']}: {error}")
                if ok:
                    vectors = model.embed_images([image for _, image in ok]).astype(np.float16)
                    for (row, _), vec in zip(ok, vectors):
                        conn.execute(
                            "INSERT OR REPLACE INTO embeddings(hash, model, vec) VALUES (?, ?, ?)",
                            (row["hash"], VERSION, vec.tobytes()),
                        )
                        self._mark(conn, row["hash"], "siglip", VERSION)
                self.state.done += len(loaded)
                conn.commit()
                self.lock.beat()

    # ------------------------------------------------------------ zeroshot

    def _stage_meta(self, conn) -> list[str]:
        """Format / resolution / media tags from width, height and sequence info. Reads no image."""
        rows = conn.execute(
            """SELECT c.hash, c.width, c.height,
                      MIN(CASE WHEN i.seq_name = '' THEN 0 ELSE 1 END) AS animation
               FROM content c JOIN images i ON i.hash = c.hash
               LEFT JOIN analysis a ON a.hash = c.hash AND a.stage = 'meta'
               WHERE a.version IS NULL OR a.version <> ?
               GROUP BY c.hash""",
            (META_VERSION,),
        ).fetchall()
        hashes = [r["hash"] for r in rows]
        for start in range(0, len(rows), 1000):
            chunk = rows[start : start + 1000]
            conn.executemany("DELETE FROM tags WHERE hash = ? AND source = 'meta'", [(r["hash"],) for r in chunk])
            conn.executemany(
                "INSERT OR REPLACE INTO tags(hash, grp, label, score, source) VALUES (?, ?, ?, 1.0, 'meta')",
                [
                    (r["hash"], group, label)
                    for r in chunk
                    for group, label in meta_tags(r["width"] or 0, r["height"] or 0, bool(r["animation"]))
                ],
            )
            for r in chunk:
                self._mark(conn, r["hash"], "meta", META_VERSION)
            conn.commit()
        return hashes

    def _stage_zeroshot(self, library: Library, conn, taxonomy: Taxonomy) -> None:
        """Taxonomy tags from stored embeddings: no image is read, so editing the taxonomy is cheap."""
        from .models.siglip import VERSION

        meta_touched = self._stage_meta(conn)

        version = f"{VERSION}:{taxonomy.fingerprint}:{ZS_VERSION}"
        rows = conn.execute(
            """SELECT e.hash, e.vec FROM embeddings e
               LEFT JOIN analysis a ON a.hash = e.hash AND a.stage = 'zeroshot'
               WHERE e.model = ? AND (a.version IS NULL OR a.version <> ?)""",
            (VERSION, version),
        ).fetchall()
        self._set("zeroshot", len(rows))
        if not rows:
            self._rebuild_fts(conn, taxonomy, meta_touched)
            return
        zero_shot = self.models.zeroshot(taxonomy)
        touched: list[str] = []
        for start in range(0, len(rows), 1024):
            self._checkpoint()
            chunk = rows[start : start + 1024]
            image_vecs = np.stack([np.frombuffer(r["vec"], dtype=np.float16).astype(np.float32) for r in chunk])
            hashes = [r["hash"] for r in chunk]
            conn.executemany("DELETE FROM tags WHERE hash = ? AND source = 'siglip'", [(h,) for h in hashes])
            inserts = [
                (content_hash, group, label, value, "siglip")
                for content_hash, scored in zip(hashes, zero_shot.score(image_vecs))
                for group, label, value in scored
            ]
            conn.executemany(
                "INSERT OR REPLACE INTO tags(hash, grp, label, score, source) VALUES (?, ?, ?, ?, ?)", inserts
            )
            for content_hash in hashes:
                self._mark(conn, content_hash, "zeroshot", version)
            touched.extend(hashes)
            self.state.done += len(chunk)
            conn.commit()
        self._rebuild_fts(conn, taxonomy, list(dict.fromkeys(touched + meta_touched)))

    # ------------------------------------------------------------ florence

    def _stage_florence(self, library: Library, conn, taxonomy: Taxonomy) -> None:
        from .models.florence import VERSION

        rows = self._pending(conn, "florence", VERSION)
        self._set("florence", len(rows))
        if not rows:
            return
        self.state.detail = "Loading Florence-2…"
        model = self.models.florence()
        touched: list[str] = []
        with ThreadPoolExecutor(max_workers=4, thread_name_prefix="preview") as pool:
            for start in range(0, len(rows), FLORENCE_BATCH):
                self._checkpoint()
                loaded = self._previews(library, rows[start : start + FLORENCE_BATCH], pool)
                ok = [(row, image) for row, image, error in loaded if image is not None]
                for row, _, error in loaded:
                    if error:
                        self._mark(conn, row["hash"], "florence", VERSION, error)
                        self._error(f"{row['path']}: {error}")
                if ok:
                    images = [image for _, image in ok]
                    # Objects only: the Qwen3-VL description replaces Florence's caption.
                    detections = model.detect(images)
                    for (row, _), boxes in zip(ok, detections):
                        content_hash = row["hash"]
                        conn.execute("DELETE FROM detections WHERE hash = ?", (content_hash,))
                        conn.execute("DELETE FROM tags WHERE hash = ? AND source = 'florence'", (content_hash,))
                        mapped: dict[str, int] = {}
                        for box in boxes:
                            label = taxonomy.map_object(box["label"])
                            conn.execute(
                                "INSERT INTO detections(hash, label, raw_label, x, y, w, h) VALUES (?,?,?,?,?,?,?)",
                                (content_hash, label, box["label"], box["x"], box["y"], box["w"], box["h"]),
                            )
                            if label:
                                mapped[label] = mapped.get(label, 0) + 1
                        conn.executemany(
                            "INSERT OR REPLACE INTO tags(hash, grp, label, score, source) VALUES (?, 'objects', ?, ?, 'florence')",
                            [(content_hash, label, float(count)) for label, count in mapped.items()],
                        )
                        self._mark(conn, content_hash, "florence", VERSION)
                        touched.append(content_hash)
                self.state.done += len(loaded)
                conn.commit()
                self.lock.beat()
                if len(touched) >= 256:
                    self._rebuild_fts(conn, taxonomy, touched)
                    touched = []
        self._rebuild_fts(conn, taxonomy, touched)

    # ------------------------------------------------------------ describe

    def _stage_describe(self, library: Library, conn, taxonomy: Taxonomy) -> None:
        """Qwen3-VL description, once per group of versions. Slow: Stop and Continue resume it.

        Runs after `groups`: the same render as preview, final or another version
        is described once (the final, then the largest) and the others get a copy.
        """
        from .models.describer import VERSION, to_search_text

        copied = self._copy_group_descriptions(conn, VERSION)
        rows = self._describe_pending(conn, VERSION)
        self._set("describe", len(rows), f"{copied:,} versions reuse a description" if copied else "")
        if not rows:
            if copied:
                self._rebuild_fts(conn, taxonomy, None)
            return
        # Make room on the card: SigLIP and Florence load again on their next use.
        self.models.release("siglip", "florence")
        self.state.detail = "Loading Qwen3-VL…"
        model = self.models.describer()
        touched: list[str] = []
        try:
            with ThreadPoolExecutor(max_workers=2, thread_name_prefix="preview") as pool:
                for start in range(0, len(rows), DESCRIBE_BATCH):
                    self._checkpoint()
                    loaded = self._previews(library, rows[start : start + DESCRIBE_BATCH], pool)
                    ok = [(row, image) for row, image, error in loaded if image is not None]
                    for row, _, error in loaded:
                        if error:
                            self._mark(conn, row["hash"], "describe", VERSION, error)
                            self._error(f"{row['path']}: {error}")
                    if ok:
                        self.state.detail = ok[0][0]["path"]
                        try:
                            results = model.describe([image for _, image in ok])
                        except Exception as err:  # noqa: BLE001 - e.g. out of memory on one batch
                            import torch

                            if torch.cuda.is_available():
                                torch.cuda.empty_cache()
                            results = []
                            for row, image in ok:
                                try:
                                    results.extend(model.describe([image]))
                                except Exception as single:  # noqa: BLE001
                                    results.append(None)
                                    message = f"{type(single).__name__}: {single}"
                                    self._mark(conn, row["hash"], "describe", VERSION, message)
                                    self._error(f"{row['path']}: {message}")
                            del err
                        for (row, _), data in zip(ok, results):
                            if data is None:
                                continue
                            conn.execute(
                                "INSERT OR REPLACE INTO descriptions(hash, model, data, text) VALUES (?, ?, ?, ?)",
                                (row["hash"], VERSION, json.dumps(data, ensure_ascii=False), to_search_text(data)),
                            )
                            self._mark(conn, row["hash"], "describe", VERSION)
                            touched.append(row["hash"])
                    self.state.done += len(loaded)
                    conn.commit()
                    self.lock.beat()
                    if len(touched) >= 64:
                        self._rebuild_fts(conn, taxonomy, touched)
                        touched = []
        finally:
            self._rebuild_fts(conn, taxonomy, touched)
            self.models.release("describer")
        copied = self._copy_group_descriptions(conn, VERSION)
        if copied:
            self._rebuild_fts(conn, taxonomy, None)

    def _describe_pending(self, conn, version: str) -> list:
        """One representative per group (final first, then the largest), still without a description."""
        return conn.execute(
            """WITH ranked AS (
                 SELECT c.hash, COALESCE(c.group_id, -c.rowid) AS grp,
                        ROW_NUMBER() OVER (
                          PARTITION BY COALESCE(c.group_id, -c.rowid)
                          ORDER BY MAX(CASE WHEN i.kind = 'final' THEN 1 ELSE 0 END) DESC,
                                   c.width * c.height DESC, c.hash) AS position
                 FROM content c JOIN images i ON i.hash = c.hash AND i.missing = 0
                 GROUP BY c.hash
               ),
               described_groups AS (
                 SELECT DISTINCT COALESCE(c.group_id, -c.rowid) AS grp
                 FROM content c JOIN analysis a ON a.hash = c.hash AND a.stage = 'describe' AND a.version = ?
               )
               SELECT r.hash,
                      (SELECT i.path FROM images i WHERE i.hash = r.hash AND i.missing = 0 LIMIT 1) AS path
               FROM ranked r
               WHERE r.position = 1 AND r.grp NOT IN (SELECT grp FROM described_groups)
               ORDER BY r.hash""",
            (version,),
        ).fetchall()

    def _copy_group_descriptions(self, conn, version: str) -> int:
        """Gives every version in a group the description of the one that was described."""
        rows = conn.execute(
            """SELECT c.hash AS target, (
                     SELECT d.hash FROM content c2 JOIN descriptions d ON d.hash = c2.hash AND d.model = ?
                     WHERE c2.group_id = c.group_id AND c2.hash <> c.hash LIMIT 1) AS source
               FROM content c
               LEFT JOIN analysis a ON a.hash = c.hash AND a.stage = 'describe' AND a.version = ?
               WHERE c.group_id IS NOT NULL AND a.hash IS NULL""",
            (version, version),
        ).fetchall()
        count = 0
        for row in rows:
            if not row["source"]:
                continue
            conn.execute(
                """INSERT OR REPLACE INTO descriptions(hash, model, data, text)
                   SELECT ?, model, data, text FROM descriptions WHERE hash = ?""",
                (row["target"], row["source"]),
            )
            self._mark(conn, row["target"], "describe", version)
            count += 1
        conn.commit()
        return count

    # ----------------------------------------------------------------- fts

    def _rebuild_fts(self, conn, taxonomy: Taxonomy, hashes: list[str] | None) -> None:
        """Text index: caption + tag labels (Spanish and ids) + raw objects + project code + file names."""
        if hashes is None:
            conn.execute("DELETE FROM fts")
            hashes = [r["hash"] for r in conn.execute("SELECT hash FROM content")]
        elif not hashes:
            return
        for content_hash in hashes:
            parts: list[str] = []
            caption = conn.execute("SELECT text FROM captions WHERE hash = ?", (content_hash,)).fetchone()
            if caption:
                parts.append(caption["text"])
            described = conn.execute("SELECT text FROM descriptions WHERE hash = ?", (content_hash,)).fetchone()
            if described:
                parts.append(described["text"])
            for tag in conn.execute(
                "SELECT grp, label, score, source FROM tags WHERE hash = ?", (content_hash,)
            ):
                if tag["source"] == "siglip" and tag["score"] < MULTI_MIN:
                    continue
                parts.append(f"{taxonomy.label_of(tag['grp'], tag['label'])} {tag['label'].replace('_', ' ')}")
            for det in conn.execute("SELECT DISTINCT raw_label FROM detections WHERE hash = ?", (content_hash,)):
                parts.append(det["raw_label"])
            for color in conn.execute("SELECT name FROM colors WHERE hash = ? AND ratio >= 0.08", (content_hash,)):
                parts.append(taxonomy.label_of("color", color["name"]))
            for image in conn.execute("SELECT path, project_code FROM images WHERE hash = ?", (content_hash,)):
                parts.append(image["project_code"])
                parts.append(os.path.splitext(os.path.basename(image["path"]))[0])
            conn.execute("DELETE FROM fts WHERE hash = ?", (content_hash,))
            conn.execute("INSERT INTO fts(hash, body) VALUES (?, ?)", (content_hash, " ".join(parts)))
        conn.commit()

    # -------------------------------------------------------------- groups

    def _stage_groups(self, library: Library, conn, taxonomy) -> None:
        """Near-duplicates (same render as preview/final/version) share a group within a project."""
        rows = conn.execute(
            """SELECT DISTINCT c.hash, c.phash,
                      COALESCE(NULLIF(i.project_code, ''), i.project_dir) AS project, e.vec
               FROM content c JOIN images i ON i.hash = c.hash
               LEFT JOIN embeddings e ON e.hash = c.hash"""
        ).fetchall()
        self._set("groups", len(rows))
        by_project: dict[str, list] = {}
        for row in rows:
            by_project.setdefault(row["project"], []).append(row)

        parent: dict[str, str] = {r["hash"]: r["hash"] for r in rows}

        def find(x: str) -> str:
            while parent[x] != x:
                parent[x] = parent[parent[x]]
                x = parent[x]
            return x

        for members in by_project.values():
            self._checkpoint()
            if len(members) > 1:
                for a, b in _similar_pairs(members):
                    parent[find(members[a]["hash"])] = find(members[b]["hash"])
            self.state.done += len(members)

        roots: dict[str, int] = {}
        updates = []
        for content_hash in parent:
            root = find(content_hash)
            group_id = roots.setdefault(root, len(roots) + 1)
            updates.append((group_id, content_hash))
        conn.executemany("UPDATE content SET group_id = ? WHERE hash = ?", updates)
        conn.commit()

    # ------------------------------------------------------------- publish

    def _stage_publish(self, library: Library, conn, taxonomy) -> None:
        self._set("publish", 1, "Publishing snapshot to the library…")
        pointer = store.publish(library, conn)
        self.state.done = 1
        self.state.summary["published"] = pointer

