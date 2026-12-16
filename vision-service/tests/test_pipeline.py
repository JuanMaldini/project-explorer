"""Scan -> ingest -> groups -> publish on a fake share, without the GPU models.

The key assertion: the source tree is byte-for-byte and timestamp-for-
timestamp identical afterwards, with no new files.
"""

import json
import time

import numpy as np
from PIL import Image

from conftest import snapshot_tree
from pe_vision import db, store
from pe_vision.colors import Palette
from pe_vision.ingest import decode, hamming, phash
from pe_vision.library import open_library
from pe_vision.pipeline import Indexer


class NoModels:
    def siglip(self):
        raise AssertionError("not used")

    florence = siglip


def run(indexer, library, stages):
    indexer.start(library, stages=stages)
    deadline = time.time() + 60
    while indexer.state.running and time.time() < deadline:
        time.sleep(0.05)
    assert not indexer.state.running
    assert not indexer.state.last_error, indexer.state.errors
    return indexer.state


def test_pipeline_never_touches_sources(local_cache, library_dir, source_tree):
    before = snapshot_tree(source_tree)
    library = open_library(library_dir)
    indexer = Indexer(NoModels())

    state = run(indexer, library, ["scan", "ingest", "groups", "publish"])
    assert state.summary["scan"]["seen"] == 4

    conn = db.connect(library.work_db)
    rows = conn.execute("SELECT path, hash, kind, project_code FROM images ORDER BY path").fetchall()
    assert len(rows) == 4 and all(r["hash"] for r in rows)
    # Same pixels in Preview (jpg) and Finals (tif) -> one group.
    arc = [r for r in rows if r["project_code"] == "ARC029"]
    groups = {
        conn.execute("SELECT group_id FROM content WHERE hash = ?", (r["hash"],)).fetchone()[0] for r in arc
    }
    assert len(groups) == 1
    assert conn.execute("SELECT COUNT(*) FROM colors").fetchone()[0] > 0
    conn.close()

    # Thumbnails went to the library, previews to the local cache.
    assert list((library_dir / "thumbs").rglob("*.webp"))
    assert list(library.previews.rglob("*.webp"))
    pointer = json.loads((library_dir / "db" / "current.json").read_text())
    assert (library_dir / "db" / pointer["file"]).exists()
    assert not (library_dir / "locks" / "indexer.lock").exists()

    # Second run: nothing to redo.
    state = run(indexer, library, ["scan", "ingest"])
    assert state.summary["scan"]["newOrChanged"] == 0

    assert snapshot_tree(source_tree) == before


def test_dry_run_counts_without_db(local_cache, library_dir, source_tree):
    library = open_library(library_dir)
    indexer = Indexer(NoModels())
    indexer.start(library, dry_run=True)
    while indexer.state.running:
        time.sleep(0.05)
    summary = indexer.state.summary
    assert summary["images"] == 4
    assert {r["project"] for r in summary["byProject"]} >= {"ARC029", "GLO004"}
    assert not library.work_db.exists()


def test_other_pc_pulls_published_snapshot(local_cache, library_dir, source_tree, tmp_path, monkeypatch):
    library = open_library(library_dir)
    run(Indexer(NoModels()), library, ["scan", "ingest", "publish"])

    monkeypatch.setenv("PE_VISION_LOCAL", str(tmp_path / "other-pc"))
    other = open_library(library_dir)
    conn = store.open_work_db(other)
    assert conn.execute("SELECT COUNT(*) FROM images").fetchone()[0] == 4
    conn.close()


def test_decode_16bit_tiff(tmp_path):
    import tifffile

    array = (np.linspace(0, 65535, 64 * 48 * 3).reshape(48, 64, 3)).astype(np.uint16)
    path = tmp_path / "deep.tif"
    tifffile.imwrite(path, array)
    image, size = decode(path.read_bytes())
    assert image.mode == "RGB" and image.size == (64, 48)


def test_phash_stable_under_resize():
    rng = np.random.default_rng(3)
    base = Image.fromarray(rng.integers(0, 255, (300, 400, 3), dtype=np.uint8)).resize((800, 600))
    assert hamming(phash(base), phash(base.resize((400, 300)))) <= 6


def test_palette_names_colors(library_dir):
    taxonomy = json.loads((library_dir / "config" / "taxonomy.json").read_text(encoding="utf-8"))
    palette = Palette(taxonomy["colors"])
    blue = Image.new("RGB", (64, 64), (45, 95, 166))
    assert palette.extract(blue)[0]["name"] == "blue"


def test_dry_run_writes_log_and_counts_outside(local_cache, library_dir, source_tree):
    before = snapshot_tree(source_tree)
    library = open_library(library_dir)
    indexer = Indexer(NoModels())
    indexer.start(library, dry_run=True)
    deadline = time.time() + 30
    while indexer.state.running and time.time() < deadline:
        time.sleep(0.05)
    summary = indexer.state.summary
    assert summary["images"] == 4
    # notes.jpg sits in the project root, outside preview/final (textures is excluded).
    assert summary["outsideImages"] == 1
    assert summary["outsideTop"][0]["sample"] == "notes.jpg"
    logs = library_dir / "logs"
    report = json.loads((logs / "dryrun-latest.json").read_text(encoding="utf-8"))
    assert report["summary"]["images"] == 4
    assert any(p.suffix == ".txt" and p.name.startswith("dryrun-") for p in logs.iterdir())
    assert snapshot_tree(source_tree) == before


def test_index_run_writes_log(local_cache, library_dir, source_tree):
    library = open_library(library_dir)
    state = run(Indexer(NoModels()), library, ["scan", "ingest"])
    assert state.summary["result"] == "finished"
    report = json.loads((library_dir / "logs" / "index-latest.json").read_text(encoding="utf-8"))
    assert [s["stage"] for s in report["stages"]] == ["scan", "ingest"]
    assert report["stages"][1]["done"] == 4


def test_meta_tags():
    from pe_vision.pipeline import meta_tags

    assert dict(meta_tags(3840, 2160, False)) == {"media": "still", "format": "landscape", "resolution": "res4k"}
    assert dict(meta_tags(1080, 1920, True)) == {"media": "animation", "format": "portrait", "resolution": "hd"}
    assert dict(meta_tags(8000, 2000, False))["format"] == "panoramic"


def test_meta_groups_are_not_zero_shot():
    import json as _json

    from conftest import REPO
    from pe_vision.taxonomy import Taxonomy
    from pe_vision.zeroshot import ZeroShot

    class FakeSiglip:
        def embed_texts(self, texts):
            return np.ones((len(texts), 4), dtype=np.float32)

    raw = _json.loads((REPO / "resources" / "vision" / "taxonomy.default.json").read_text(encoding="utf-8"))
    groups = {g for g, *_ in ZeroShot(FakeSiglip(), Taxonomy(raw)).groups}
    assert {"program", "camera", "imagetype", "people", "weather"} <= groups
    assert not groups & {"format", "resolution", "media"}


def test_describe_once_per_group(local_cache, library_dir, source_tree):
    """Preview and final of the same render share one Qwen description."""
    calls = []

    class FakeDescriber:
        def describe(self, images):
            calls.append(len(images))
            return [{"description": "a waiting room", "keywords": ["sofa"]} for _ in images]

    class Models(NoModels):
        def describer(self):
            return FakeDescriber()

        def release(self, *names):
            pass

    library = open_library(library_dir)
    run(Indexer(Models()), library, ["scan", "ingest", "groups", "describe"])
    conn = db.connect(library.work_db)
    distinct = conn.execute("SELECT COUNT(*) FROM content").fetchone()[0]
    groups = conn.execute("SELECT COUNT(DISTINCT group_id) FROM content").fetchone()[0]
    described = conn.execute("SELECT COUNT(*) FROM descriptions").fetchone()[0]
    assert groups < distinct            # the ARC029 preview + final form one group
    assert sum(calls) == groups         # Qwen ran once per group
    assert described == distinct        # and every version got the description


def test_status_reads_while_indexer_holds_write_lock(local_cache, library_dir, source_tree):
    """Status/search connections must not need the write lock the indexer holds."""
    from pe_vision.app import Service

    library = open_library(library_dir)
    store.open_work_db(library).close()
    writer = db.connect(library.work_db)
    writer.execute("BEGIN IMMEDIATE")
    writer.execute("INSERT INTO meta(key, value) VALUES ('busy', '1')")
    try:
        service = Service()
        service.library = library
        started = time.time()
        conn = service.conn()
        assert conn.execute("SELECT COUNT(*) FROM images").fetchone()[0] == 0
        conn.close()
        assert time.time() - started < 2
    finally:
        writer.rollback()
        writer.close()


def test_ingest_and_analysis_run_in_batches(local_cache, library_dir, source_tree, monkeypatch):
    """With a batch of 2, the 4 images are read in two rounds, each followed by the analysis stages."""
    from pe_vision import pipeline

    monkeypatch.setattr(pipeline, "WAVE", 2)
    order = []

    class Recording(Indexer):
        def _stage_siglip(self, library, conn, taxonomy):
            order.append(("siglip", conn.execute("SELECT COUNT(*) FROM content").fetchone()[0]))

    library = open_library(library_dir)
    state = run(Recording(NoModels()), library, ["scan", "ingest", "siglip", "groups"])
    assert [n for _, n in order] == [2, 4]
    report = json.loads((library_dir / "logs" / "index-latest.json").read_text(encoding="utf-8"))
    ingest = next(s for s in report["stages"] if s["stage"] == "ingest")
    assert ingest["done"] == 4 and ingest["batches"] == 2
    assert state.summary["result"] == "finished"


def test_hidden_clients_leave_search_and_counts(local_cache, library_dir, source_tree, monkeypatch):
    from fastapi.testclient import TestClient

    from pe_vision import app as app_module

    monkeypatch.setattr(app_module.Models, "zeroshot", lambda *_: None)
    monkeypatch.setattr(app_module.Models, "florence", lambda *_: None)
    run(Indexer(NoModels()), open_library(library_dir), ["scan", "ingest", "groups"])
    # With embeddings, "find similar" also goes through the exclusion.
    conn = db.connect(open_library(library_dir).work_db)
    vec = (np.ones(8) / np.sqrt(8)).astype(np.float16).tobytes()
    conn.execute("INSERT INTO embeddings(hash, model, vec) SELECT hash, 'x', ? FROM content", (vec,))
    conn.commit()
    anchor = conn.execute("SELECT hash FROM images WHERE path LIKE '%no-code.jpg'").fetchone()[0]
    conn.close()

    client = TestClient(app_module.create_app("t"), headers={"x-pe-token": "t"})
    assert client.post("/library/open", json={"path": str(library_dir)}).status_code == 200

    def codes(route="/search", **body):
        payload = client.post(route, json={"collapse": False, **body}).json()
        assert payload["total"] == len(payload["results"])
        return sorted(r["projectCode"] for r in payload["results"])

    for route, extra in (("/search", {}), ("/search/similar", {"hash": anchor})):
        assert codes(route, **extra) == ["", "ARC029", "ARC029", "GLO004"]
        assert codes(route, **extra, hideClients=["ARC"]) == ["", "GLO004"]
        assert codes(route, **extra, hideClients=["arc", "GLO"]) == [""]

    def count(**body):
        payload = client.post("/facets", json=body).json()
        return sum(payload["kinds"].values()), sorted(p["code"] for p in payload["projects"])

    assert count() == (4, ["ARC029", "GLO004"])
    assert count(hideClients=["ARC"]) == (2, ["GLO004"])
    assert count() == (4, ["ARC029", "GLO004"])

    arc = client.post("/search", json={"collapse": False}).json()["results"]
    arc = next(r for r in arc if r["projectCode"] == "ARC029")
    group = client.get(f"/image/{arc['hash']}").json()["group"]
    assert [v["clients"] for v in group] == [["ARC"]] and "paths" not in group[0]


def test_typing_a_project_shows_only_that_project(local_cache, library_dir, source_tree, monkeypatch):
    from fastapi.testclient import TestClient

    from pe_vision import app as app_module, projects

    class Looks:
        """Every text looks like every image: what the model does with a code."""

        def embed_texts(self, texts):
            return np.ones((len(texts), 8), dtype=np.float32) / np.sqrt(8)

    monkeypatch.setattr(app_module.Models, "zeroshot", lambda *_: None)
    monkeypatch.setattr(app_module.Models, "florence", lambda *_: None)
    monkeypatch.setattr(app_module.Models, "siglip", lambda *_: Looks())
    run(Indexer(NoModels()), open_library(library_dir), ["scan", "ingest", "groups"])
    conn = db.connect(open_library(library_dir).work_db)
    vec = (np.ones(8) / np.sqrt(8)).astype(np.float16).tobytes()
    conn.execute("INSERT INTO embeddings(hash, model, vec) SELECT hash, 'x', ? FROM content", (vec,))
    conn.execute("DELETE FROM fts")
    conn.execute("INSERT INTO fts(hash, body) SELECT hash, 'sala ted ' || path FROM images WHERE path LIKE '%no-code.jpg'")
    conn.commit()
    conn.close()

    client = TestClient(app_module.create_app("t"), headers={"x-pe-token": "t"})
    client.post("/library/open", json={"path": str(library_dir)})

    def search(text, **body):
        payload = client.post("/search", json={"collapse": False, "text": text, **body}).json()
        return [r["projectCode"] for r in payload["results"]], payload["match"]

    for text in ("ARC029", "arc-029", "arc 029", "ARC029- Sala de Espera", "Sala de Espera", "sala esp",
                 "arc", "ARC", "ARC029 red chair", "red chair arc029"):
        codes, match = search(text)
        assert codes == ["ARC029", "ARC029"] and match["codes"] == ["ARC029"], text
    assert search("ted offices")[0] == ["GLO004"]

    # A description, or asking for everything: the normal search.
    for text, extra in (("red chair", {}), ("ARC029", {"everywhere": True})):
        codes, match = search(text, **extra)
        assert len(codes) == 4 and match is None
    # A code nobody has brings no look-alikes; a hidden project says so.
    assert search("XYZ999") == ([], {"kind": "unknown", "codes": ["XYZ999"], "only": True, "hidden": False})
    codes, match = search("ARC029", hideClients=["ARC"])
    assert codes == [] and match["hidden"]

    # Everyday words: the project typed in full goes first, the rest follows.
    monkeypatch.setattr(projects, "COMMON_WORDS", 0)
    codes, match = search("sala de espera")
    assert codes[:2] == ["ARC029", "ARC029"]


def test_removed_images_are_hidden_until_the_list_is_emptied(local_cache, library_dir, source_tree, monkeypatch):
    from fastapi.testclient import TestClient

    from pe_vision import app as app_module

    monkeypatch.setattr(app_module.Models, "zeroshot", lambda *_: None)
    monkeypatch.setattr(app_module.Models, "florence", lambda *_: None)
    stages = ["scan", "ingest", "groups"]
    run(Indexer(NoModels()), open_library(library_dir), stages)
    conn = db.connect(open_library(library_dir).work_db)
    hashes = dict(conn.execute("SELECT path, hash FROM images").fetchall())
    conn.close()
    final = next(h for path, h in hashes.items() if path.endswith(".tif"))
    preview = next(h for path, h in hashes.items() if "Preview ARC029" in path)
    office = next(h for path, h in hashes.items() if path.endswith("office.png"))

    client = TestClient(app_module.create_app("t"), headers={"x-pe-token": "t"})
    client.post("/library/open", json={"path": str(library_dir)})

    def shown():
        found = {r["hash"] for r in client.post("/search", json={"collapse": False}).json()["results"]}
        assert sum(client.post("/facets", json={}).json()["kinds"].values()) == len(found)
        return found

    everything = set(hashes.values())
    assert shown() == everything
    listed = library_dir / "config" / "hidden-images.json"
    listed.write_text(json.dumps([final, office]))
    client.post("/library/reload")
    assert shown() == everything - {final, office}
    assert client.get(f"/image/{preview}").json()["group"] == []
    # Nothing to do with the NDA list, so the app must not say so.
    assert not client.post("/search", json={"text": "GLO004"}).json()["match"]["hidden"]

    run(Indexer(NoModels()), open_library(library_dir), stages)
    client.post("/library/reload")
    assert shown() == everything - {final, office}

    listed.write_text("[]")
    client.post("/library/reload")
    assert shown() == everything


def test_images_gone_from_disk_are_not_counted(local_cache, library_dir, source_tree):
    from pe_vision.search import SearchIndex

    library = open_library(library_dir)
    run(Indexer(NoModels()), library, ["scan", "ingest"])
    conn = db.connect(library.work_db)
    index = SearchIndex()
    assert index.hidden(conn, ()) == set()
    gone = conn.execute("SELECT hash FROM images WHERE path LIKE '%no-code.jpg'").fetchone()[0]
    conn.execute("UPDATE images SET missing = 1 WHERE hash = ?", (gone,))
    index.invalidate()
    assert index.hidden(conn, ()) == {gone}
    conn.close()


def test_rescan_refreshes_the_search_text_when_the_code_changes(local_cache, library_dir, source_tree):
    library = open_library(library_dir)
    indexer = Indexer(NoModels())
    run(indexer, library, ["scan", "ingest"])
    conn = db.connect(library.work_db)
    before = conn.execute("SELECT hash FROM images WHERE project_code = 'GLO004'").fetchone()[0]
    conn.execute("UPDATE images SET project_code = 'OLD001' WHERE project_code = 'GLO004'")
    conn.commit()

    state = run(indexer, library, ["scan"])
    assert state.summary["scan"]["recoded"] == 1 and state.summary["scan"]["newOrChanged"] == 0
    assert [r[0] for r in conn.execute("SELECT hash FROM fts WHERE fts MATCH 'GLO004'")] == [before]
    conn.close()
