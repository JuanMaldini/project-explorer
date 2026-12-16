"""HTTP API spoken by the Electron main process (127.0.0.1 only, token-protected)."""

from __future__ import annotations

import json
import os
import threading
import time

import numpy as np
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse

from . import db, store
from .colors import Palette
from .ingest import decode
from .library import Library, models_dir, open_library, path_clients
from .servicelog import error_text, log_error
from .pipeline import STAGES, Indexer
from .safe_io import read_source_bytes
from .search import Filters, SearchIndex, describe, hide_clients, present_sql, rank
from .taxonomy import Taxonomy

os.environ.setdefault("HF_HOME", str(models_dir()))
os.environ.setdefault("TRANSFORMERS_VERBOSITY", "error")


class Models:
    """Loaded on first use and kept: SigLIP (~1.8 GB) and Florence-2 (~1.6 GB) fit together."""

    def __init__(self):
        self._lock = threading.Lock()
        self._siglip = None
        self._florence = None
        self._zeroshot = None
        self._describer = None

    def siglip(self):
        with self._lock:
            if self._siglip is None:
                from .models.siglip import Siglip

                self._siglip = Siglip()
            return self._siglip

    def florence(self):
        with self._lock:
            if self._florence is None:
                from .models.florence import Florence

                self._florence = Florence()
            return self._florence

    def describer(self):
        """Qwen3-VL in 4-bit (~3 GB): descriptions while indexing."""
        with self._lock:
            if self._describer is None:
                from .models.describer import Describer

                self._describer = Describer()
            return self._describer

    def release(self, *names: str) -> None:
        """Frees GPU memory (the next use loads the model again)."""
        with self._lock:
            for name in names:
                setattr(self, f"_{name}", None)
                if name == "siglip":
                    self._zeroshot = None
        import gc

        import torch

        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()

    def zeroshot(self, taxonomy: Taxonomy):
        """Taxonomy text vectors, computed once per taxonomy version."""
        siglip = self.siglip()
        with self._lock:
            if self._zeroshot is None or self._zeroshot[0] != taxonomy.fingerprint:
                from .zeroshot import ZeroShot

                self._zeroshot = (taxonomy.fingerprint, ZeroShot(siglip, taxonomy))
            return self._zeroshot[1]

    def status(self) -> dict:
        return {
            "siglip": self._siglip is not None,
            "florence": self._florence is not None,
            "describer": self._describer is not None,
        }


class Service:
    def __init__(self):
        self.models = Models()
        self.indexer = Indexer(self.models)
        self.indexer.on_finished = lambda _library: self.index.invalidate()
        self.index = SearchIndex()
        self.library: Library | None = None
        self.taxonomy: Taxonomy | None = None
        self._facets_cache: dict = {}

    def require(self) -> Library:
        if self.library is None:
            raise HTTPException(409, "No library is open")
        return self.library

    def conn(self):
        """A connection for reads and small writes. The schema is created once, when the
        library is opened (store.open_work_db), never here: doing it on every request made
        status calls wait on the indexer's write lock and fail while it ran."""
        library = self.require()
        return db.connect(library.work_db)


def create_app(token: str) -> FastAPI:
    app = FastAPI(title="pe-vision", docs_url=None, redoc_url=None)
    service = Service()
    app.state.service = service

    @app.middleware("http")
    async def check_token(request: Request, call_next):
        if request.url.path != "/health" and request.headers.get("x-pe-token") != token:
            return JSONResponse({"detail": "Forbidden"}, status_code=403)
        return await call_next(request)

    @app.exception_handler(ValueError)
    async def value_error(_request, err: ValueError):
        return JSONResponse({"detail": str(err)}, status_code=400)

    @app.exception_handler(Exception)
    async def unexpected_error(request: Request, err: Exception):
        # The exact cause, never a bare "Internal Server Error". The traceback goes
        # to the service log (local cache), where it can be read on any PC.
        log_error(f"{request.method} {request.url.path}", err)
        return JSONResponse({"detail": error_text(err)}, status_code=500)

    @app.get("/health")
    def health():
        from .device import cuda_ok, describe

        return {"ok": True, "pid": os.getpid(), "cuda": cuda_ok(), "device": describe()}

    # -------------------------------------------------------------- library

    @app.post("/library/open")
    def library_open(body: dict):
        if service.indexer.state.running:
            # Asking again for the library being indexed is fine: just report its status.
            current = service.library
            if current is not None and os.path.normcase(os.path.abspath(body.get("path", ""))) == os.path.normcase(
                str(current.root)
            ):
                return status_payload()
            raise HTTPException(409, "Indexing is running: stop it before switching libraries")
        library = open_library(body["path"])
        conn = store.open_work_db(library)  # pulls a newer published snapshot if any
        conn.close()
        service.library = library
        service.taxonomy = Taxonomy(library.taxonomy)
        service.index.invalidate()
        service._facets_cache = {}
        # Load the models while the user looks at the page, not on the first query.
        threading.Thread(target=warm_up, name="warm-up", daemon=True).start()
        return status_payload()

    def warm_up():
        try:
            service.models.zeroshot(service.taxonomy)
            if os.environ.get("PE_VISION_ALLOW_INDEX", "1") == "1":
                service.models.florence()
        except Exception as err:  # noqa: BLE001 - the first real query reports it too
            log_error("warm-up", err)

    @app.post("/library/reload")
    def library_reload():
        library = service.require()
        library.reload_config()
        service.taxonomy = Taxonomy(library.taxonomy)
        service._facets_cache = {}
        if not service.indexer.state.running:
            store.open_work_db(library).close()
            service.index.invalidate()
        return status_payload()

    def status_payload():
        library = service.require()
        conn = service.conn()
        try:
            counts = conn.execute(
                """SELECT
                     (SELECT COUNT(*) FROM images WHERE missing = 0) AS images,
                     (SELECT COUNT(*) FROM images WHERE missing = 1) AS missing,
                     (SELECT COUNT(*) FROM images WHERE hash IS NULL AND missing = 0 AND ingest_error IS NULL) AS pending,
                     (SELECT COUNT(*) FROM images WHERE ingest_error IS NOT NULL) AS failed,
                     (SELECT COUNT(*) FROM content) AS distinct_images,
                     (SELECT COUNT(DISTINCT group_id) FROM content WHERE group_id IS NOT NULL) AS groups_count,
                     (SELECT COUNT(DISTINCT project_code) FROM images WHERE project_code <> '' AND missing = 0) AS projects,
                     (SELECT COUNT(*) FROM embeddings) AS embedded,
                     (SELECT COUNT(*) FROM analysis WHERE stage = 'florence') AS detected,
                     (SELECT COUNT(*) FROM descriptions) AS described"""
            ).fetchone()
            local_version = int(db.get_meta(conn, "version", "0") or 0)
            scanned_at = float(db.get_meta(conn, "scanned_at", "0") or 0)
        finally:
            conn.close()
        lock = store.IndexerLock(library).holder()
        return {
            "library": {"path": str(library.root), "id": library.id, "name": library.manifest.get("name")},
            "counts": dict(counts),
            "localVersion": local_version,
            "published": store.published(library),
            "scannedAt": scanned_at,
            "lock": lock,
            "job": service.indexer.state.public(),
            "models": service.models.status(),
            "stages": STAGES,
        }

    @app.get("/library/status")
    def library_status():
        return status_payload()

    # ---------------------------------------------------------------- index

    def allow_index():
        if os.environ.get("PE_VISION_ALLOW_INDEX", "1") != "1":
            raise HTTPException(403, "Indexing is not available in this build")

    @app.post("/index/start")
    def index_start(body: dict | None = None):
        allow_index()
        body = body or {}
        library = service.require()
        service.indexer.start(library, stages=body.get("stages"), dry_run=bool(body.get("dryRun")))
        return service.indexer.state.public()

    @app.get("/index/status")
    def index_status():
        return service.indexer.state.public()

    @app.post("/index/pause")
    def index_pause():
        service.indexer.pause()
        return service.indexer.state.public()

    @app.post("/index/resume")
    def index_resume():
        service.indexer.resume()
        return service.indexer.state.public()

    @app.post("/index/cancel")
    def index_cancel():
        service.indexer.cancel()
        return service.indexer.state.public()

    # --------------------------------------------------------------- search

    def run_search(body: dict, *, image_vec=None):
        conn = service.conn()
        try:
            service.index.ensure(conn)
            clients = hide_clients(body.get("hideClients"))
            unavailable = service.index.hidden(conn, clients)
            exclude = unavailable | service.library.removed
            text = str(body.get("text") or "").strip()
            filters = Filters.from_json(body.get("filters"))
            match = None
            if text and image_vec is None and not body.get("everywhere"):
                match = service.index.find_project(conn, text)

            def ranking(text: str, only: set[str] | None = None, look: bool = True):
                """`look`: also rank by what the images show, not only by their text."""
                text_vec = None
                if text and look and image_vec is None and service.index.hashes:
                    text_vec = service.models.siglip().embed_texts([text])[0]
                return rank(
                    conn, service.index, service.taxonomy, text_vec=text_vec, image_vec=image_vec,
                    text=text, filters=filters, exclude=exclude, only=only,
                )

            if match is None:
                ranked = ranking(text)
            elif match.kind == "unknown":
                ranked = ranking(text, look=False)
            else:
                ranked = ranking(match.text, only=match.hashes)
                if not match.only:
                    first = {content_hash for content_hash, _ in ranked}
                    ranked += [item for item in ranking(text) if item[0] not in first]
            total, results = describe(
                conn,
                ranked,
                service.index,
                collapse=body.get("collapse", True),
                offset=int(body.get("offset") or 0),
                limit=min(int(body.get("limit") or 120), 500),
                exclude=exclude,
            )
            payload = {"total": total, "results": results, "match": None}
            if match:
                hidden = bool(match.hashes) and match.hashes <= unavailable
                shown = [code for code in match.codes if code[:-3] not in clients]
                payload["match"] = {
                    "kind": match.kind,
                    "codes": match.codes if hidden else shown,
                    "only": match.only,
                    "hidden": hidden,
                }
            return payload
        finally:
            conn.close()

    @app.post("/search")
    def search(body: dict):
        service.require()
        started = time.perf_counter()
        payload = run_search(body)
        payload["ms"] = round((time.perf_counter() - started) * 1000, 1)
        return payload

    @app.post("/search/image")
    def search_image(body: dict):
        """Query by an image file (dropped or pasted). The file is only read."""
        service.require()
        started = time.perf_counter()
        source = str(body.get("path") or "")
        if not source or not os.path.isfile(source):
            raise HTTPException(400, "Image not found")
        image, _ = decode(read_source_bytes(source))
        image.thumbnail((1536, 1536))
        siglip = service.models.siglip()
        vec = siglip.embed_images([image])[0]
        # Object detection on the query image only on the indexing PC with a GPU: on a
        # CPU Florence would add 5-10 s, and the team build installs only SigLIP.
        # Space/style/colour tags still come from SigLIP.
        from .device import cuda_ok

        detect = (
            bool(body.get("detect", True))
            and cuda_ok()
            and os.environ.get("PE_VISION_ALLOW_INDEX", "1") == "1"
        )
        tags = auto_tags(vec, image, detect=detect)
        payload = run_search(body, image_vec=vec)
        payload["queryTags"] = tags
        payload["ms"] = round((time.perf_counter() - started) * 1000, 1)
        return payload

    @app.post("/search/similar")
    def search_similar(body: dict):
        """'More like this' for an image already in the index."""
        service.require()
        conn = service.conn()
        try:
            row = conn.execute("SELECT vec FROM embeddings WHERE hash = ?", (body.get("hash"),)).fetchone()
        finally:
            conn.close()
        if not row:
            raise HTTPException(404, "Not analysed yet")
        vec = np.frombuffer(row["vec"], dtype=np.float16).astype(np.float32)
        return run_search(body, image_vec=vec)

    def auto_tags(vec: np.ndarray, image, detect: bool) -> list[dict]:
        taxonomy = service.taxonomy
        zero_shot = service.models.zeroshot(taxonomy)
        tags = [
            {"group": group, "label": label, "text": taxonomy.label_of(group, label),
             "score": round(value, 3), "source": "siglip"}
            for group, label, value in zero_shot.present(zero_shot.score(vec[None])[0])
        ]
        if detect:
            boxes = service.models.florence().detect([image])[0]
            seen = {t["label"] for t in tags if t["group"] == "objects"}
            for box in boxes:
                label = taxonomy.map_object(box["label"])
                if label and label not in seen:
                    seen.add(label)
                    tags.append(
                        {"group": "objects", "label": label, "text": taxonomy.label_of("objects", label),
                         "score": 1.0, "source": "florence"}
                    )
        for color in Palette(taxonomy.colors).extract(image)[:4]:
            if color["ratio"] >= 0.08:
                tags.append(
                    {"group": "color", "label": color["name"], "text": taxonomy.label_of("color", color["name"]),
                     "score": round(color["ratio"], 3), "hex": color["hex"], "source": "palette"}
                )
        return tags

    # ---------------------------------------------------------------- image

    def clients_of(paths: str) -> set[str]:
        # "|" cannot appear in a Windows path.
        return set().union(*(path_clients(path) for path in paths.split("|")))

    @app.get("/image/{content_hash}")
    def image_detail(content_hash: str):
        library = service.require()
        taxonomy = service.taxonomy
        conn = service.conn()
        try:
            content = conn.execute("SELECT * FROM content WHERE hash = ?", (content_hash,)).fetchone()
            if not content:
                raise HTTPException(404, "Unknown image")
            files = [
                dict(r)
                for r in conn.execute(
                    "SELECT path, project_code, project_dir, kind, size, mtime, missing, seq_name, seq_frames, seq_index"
                    " FROM images WHERE hash = ?"
                    " ORDER BY missing, CASE kind WHEN 'final' THEN 0 WHEN 'preview' THEN 1 ELSE 2 END, mtime DESC",
                    (content_hash,),
                )
            ]
            present = present_sql(taxonomy)
            tags = [
                {**dict(r), "text": taxonomy.label_of(r["grp"], r["label"])}
                for r in conn.execute(
                    f"SELECT t.grp, t.label, MAX(t.score) AS score, GROUP_CONCAT(t.source) AS sources"
                    f" FROM tags t WHERE t.hash = ? AND {present} GROUP BY t.grp, t.label ORDER BY t.grp, score DESC",
                    (content_hash,),
                )
            ]
            detections = [
                {**dict(r), "text": taxonomy.label_of("objects", r["label"]) if r["label"] else r["raw_label"]}
                for r in conn.execute(
                    "SELECT label, raw_label, x, y, w, h FROM detections WHERE hash = ?", (content_hash,)
                )
            ]
            colors = [
                {**dict(r), "text": taxonomy.label_of("color", r["name"])}
                for r in conn.execute(
                    "SELECT hex, name, ratio FROM colors WHERE hash = ? ORDER BY rank", (content_hash,)
                )
            ]
            caption = conn.execute("SELECT text FROM captions WHERE hash = ?", (content_hash,)).fetchone()
            described = conn.execute("SELECT data FROM descriptions WHERE hash = ?", (content_hash,)).fetchone()
            group = []
            if content["group_id"]:
                group = [
                    {**{k: r[k] for k in r.keys() if k != "paths"}, "clients": sorted(clients_of(r["paths"]))}
                    for r in conn.execute(
                        """SELECT c.hash, GROUP_CONCAT(i.path, '|') AS paths, MIN(i.path) AS path, MIN(i.kind) AS kind, c.width, c.height
                           FROM content c JOIN images i USING(hash)
                           WHERE c.group_id = ? AND c.hash <> ? GROUP BY c.hash""",
                        (content["group_id"], content_hash),
                    )
                    if r["hash"] not in library.removed
                ]
        finally:
            conn.close()
        preview = library.preview_path(content_hash)
        return {
            "hash": content_hash,
            "width": content["width"],
            "height": content["height"],
            "files": files,
            "tags": tags,
            "detections": detections,
            "colors": colors,
            "caption": caption["text"] if caption else "",
            "description": json.loads(described["data"]) if described else None,
            "group": group,
            "thumb": str(library.thumb_path(content_hash)),
            "preview": str(preview) if preview.exists() else "",
        }

    # --------------------------------------------------------------- facets

    @app.post("/facets")
    def facets(body: dict | None = None):
        """Filters with their counts, leaving out the images of `hideClients`."""
        service.require()
        hidden_clients = hide_clients((body or {}).get("hideClients"))
        taxonomy = service.taxonomy
        conn = service.conn()
        try:
            stamp = conn.execute(
                "SELECT MAX(done_at), (SELECT value FROM meta WHERE key='scan_id') FROM analysis"
            ).fetchone()
            key = (*stamp, taxonomy.fingerprint, hidden_clients, service.library.removed)
            if key in service._facets_cache:
                return service._facets_cache[key]
            conn.execute("CREATE TEMP TABLE hidden (hash TEXT PRIMARY KEY)")
            conn.executemany(
                "INSERT INTO temp.hidden VALUES (?)",
                [(h,) for h in service.index.hidden(conn, hidden_clients) | service.library.removed],
            )
            visible = "hash NOT IN (SELECT hash FROM temp.hidden)"
            present = present_sql(taxonomy)
            tag_counts: dict[tuple[str, str], int] = {}
            for r in conn.execute(
                f"SELECT t.grp, t.label, COUNT(DISTINCT t.hash) AS n FROM tags t WHERE {present} AND t.{visible} GROUP BY t.grp, t.label"
            ):
                tag_counts[(r["grp"], r["label"])] = r["n"]
            color_counts = {
                r["name"]: r["n"]
                for r in conn.execute(
                    f"SELECT name, COUNT(DISTINCT hash) AS n FROM colors WHERE ratio >= ? AND {visible} GROUP BY name", (0.08,)
                )
            }
            projects = [
                dict(r)
                for r in conn.execute(
                    f"""SELECT project_code AS code, COUNT(DISTINCT hash) AS n FROM images
                       WHERE project_code <> '' AND missing = 0 AND hash IS NOT NULL AND {visible}
                       GROUP BY project_code ORDER BY project_code"""
                )
            ]
            kinds = {
                r["kind"]: r["n"]
                for r in conn.execute(
                    f"SELECT kind, COUNT(DISTINCT hash) AS n FROM images WHERE missing = 0 AND hash IS NOT NULL AND {visible} GROUP BY kind"
                )
            }
        finally:
            conn.close()
        public = taxonomy.to_public()
        for group in public["groups"]:
            for item in group["items"]:
                item["count"] = tag_counts.get((group["id"], item["id"]), 0)
        for color in public["colors"]:
            color["count"] = color_counts.get(color["id"], 0)
        payload = {**public, "projects": projects, "kinds": kinds}
        if len(service._facets_cache) >= 4:  # old stamps; only "all" and "NDA hidden" are in use
            service._facets_cache.clear()
        service._facets_cache[key] = payload
        return payload

    return app


def serve(host: str, port: int, token: str) -> None:
    import socket

    import uvicorn

    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.bind((host, port))
    actual = sock.getsockname()[1]

    class Server(uvicorn.Server):
        async def startup(self, sockets=None):
            await super().startup(sockets=sockets)
            # Only once accepting connections: Electron waits for this exact line.
            print(f"PE_VISION_READY port={actual}", flush=True)

    config = uvicorn.Config(create_app(token), log_level="warning", access_log=False)
    Server(config).run(sockets=[sock])

