"""Search over the index: text, image, facets, and their combinations.

Embeddings are loaded once into a (N x 1152) float16 matrix (on the GPU when
there is one), so a similarity query over 100k renders is a single matrix
product. Text queries also hit the FTS5 index (captions, tag labels, object
names, file names); both rankings are fused with reciprocal-rank fusion. A query that names a
project or a client is answered from the folders instead (see projects.py).
"""

from __future__ import annotations

import os
import re
import threading
from dataclasses import dataclass

import numpy as np
import torch

from .device import device as best_device
from .library import path_clients
from .projects import Match, ProjectFinder
from .taxonomy import Taxonomy
from .zeroshot import MULTI_MIN, SINGLE_MIN

COLOR_MIN = 0.08
RRF_K = 60
MAX_RANKED = 2000

KIND_ORDER = {"final": 0, "preview": 1, "other": 2}


def present_sql(taxonomy: Taxonomy, alias: str = "t") -> str:
    """SQL condition for 'this tag row means the tag applies'."""
    single = [g for g, meta in taxonomy.groups.items() if not meta["multi"]]
    names = ",".join(f"'{g}'" for g in single) or "''"
    return (
        f"({alias}.source IN ('florence', 'meta')"
        f" OR ({alias}.grp IN ({names}) AND {alias}.score >= {SINGLE_MIN})"
        f" OR ({alias}.grp NOT IN ({names}) AND {alias}.score >= {MULTI_MIN}))"
    )


@dataclass
class Filters:
    tags: list[tuple[str, str]]
    colors: list[str]
    projects: list[str]
    kinds: list[str]

    @classmethod
    def from_json(cls, raw: dict | None) -> "Filters":
        raw = raw or {}
        return cls(
            tags=[(str(t.get("group")), str(t.get("label"))) for t in raw.get("tags") or [] if t.get("label")],
            colors=[str(c) for c in raw.get("colors") or []],
            projects=[str(p) for p in raw.get("projects") or []],
            kinds=[str(k) for k in raw.get("kinds") or []],
        )

    @property
    def empty(self) -> bool:
        return not (self.tags or self.colors or self.projects or self.kinds)


class SearchIndex:
    def __init__(self):
        self.lock = threading.Lock()
        self.version = None
        self.hashes: list[str] = []
        self.position: dict[str, int] = {}
        self.matrix: torch.Tensor | None = None
        self.group_of: dict[str, int] = {}
        self._clients_key = None
        self._clients: dict[str, set[str]] = {}  # client code -> hashes
        self._gone: set[str] = set()  # hashes with no copy left on disk
        self._finder_key = None
        self._finder: ProjectFinder | None = None

    def invalidate(self) -> None:
        with self.lock:
            self.version = None
            self._clients_key = None
            self._finder_key = None

    def hidden(self, conn, clients) -> set[str]:
        """Images to leave out: those with a copy in any folder of these clients, and
        those with no copy left (deleted, or in a folder excluded since).

        Comes from the paths, so it needs no analysis. For a client, copies that are
        gone count too: the picture is still that client's.
        """
        key = self._images_key(conn)
        with self.lock:
            if self._clients_key != key:
                by_client: dict[str, set[str]] = {}
                seen: set[str] = set()
                live: set[str] = set()
                for row in conn.execute("SELECT hash, path, missing FROM images WHERE hash IS NOT NULL"):
                    (seen if row["missing"] else live).add(row["hash"])
                    for client in path_clients(row["path"]):
                        by_client.setdefault(client, set()).add(row["hash"])
                self._clients, self._gone, self._clients_key = by_client, seen - live, key
            return self._gone.union(*(self._clients.get(client, ()) for client in clients))

    @staticmethod
    def _images_key(conn) -> tuple:
        return tuple(
            conn.execute("SELECT COUNT(hash), (SELECT value FROM meta WHERE key='scan_id') FROM images").fetchone()
        )

    def find_project(self, conn, text: str) -> Match | None:
        """The project or client the text names, if any."""
        key = self._images_key(conn)
        with self.lock:
            if self._finder_key != key:
                self._finder, self._finder_key = ProjectFinder(conn), key
            finder = self._finder
        return finder.find(conn, text)

    def ensure(self, conn) -> None:
        stamp = conn.execute(
            "SELECT (SELECT COUNT(*) FROM embeddings), (SELECT value FROM meta WHERE key='version'),"
            " (SELECT MAX(done_at) FROM analysis)"
        ).fetchone()
        key = tuple(stamp)
        with self.lock:
            if self.version == key:
                return
            rows = conn.execute("SELECT e.hash, e.vec, c.group_id FROM embeddings e JOIN content c USING(hash)").fetchall()
            self.hashes = [r["hash"] for r in rows]
            self.position = {h: i for i, h in enumerate(self.hashes)}
            self.group_of = {r["hash"]: r["group_id"] or 0 for r in rows}
            if rows:
                array = np.frombuffer(b"".join(r["vec"] for r in rows), dtype=np.float16).reshape(len(rows), -1)
                device = best_device()
                dtype = torch.float16 if device == "cuda" else torch.float32
                self.matrix = torch.from_numpy(array.copy()).to(device=device, dtype=dtype)
            else:
                self.matrix = None
            self.version = key

    def similarity(self, query: np.ndarray) -> np.ndarray:
        if self.matrix is None:
            return np.zeros(0, dtype=np.float32)
        q = torch.from_numpy(query.astype(np.float32)).to(self.matrix.device, self.matrix.dtype)
        return (self.matrix @ q).float().cpu().numpy()


def _allowed_hashes(conn, taxonomy: Taxonomy, filters: Filters) -> set[str] | None:
    """Hashes matching every filter (OR within a group, AND across groups); None = no filter."""
    if filters.empty:
        return None
    sets: list[set[str]] = []
    by_group: dict[str, list[str]] = {}
    for group, label in filters.tags:
        by_group.setdefault(group, []).append(label)
    present = present_sql(taxonomy)
    for group, labels in by_group.items():
        marks = ",".join("?" * len(labels))
        rows = conn.execute(
            f"SELECT DISTINCT t.hash FROM tags t WHERE t.grp = ? AND t.label IN ({marks}) AND {present}",
            (group, *labels),
        )
        sets.append({r["hash"] for r in rows})
    if filters.colors:
        marks = ",".join("?" * len(filters.colors))
        rows = conn.execute(
            f"SELECT DISTINCT hash FROM colors WHERE name IN ({marks}) AND ratio >= ?", (*filters.colors, COLOR_MIN)
        )
        sets.append({r["hash"] for r in rows})
    if filters.projects:
        marks = ",".join("?" * len(filters.projects))
        rows = conn.execute(
            f"SELECT DISTINCT hash FROM images WHERE hash IS NOT NULL AND missing = 0 AND project_code IN ({marks})",
            filters.projects,
        )
        sets.append({r["hash"] for r in rows})
    if filters.kinds:
        marks = ",".join("?" * len(filters.kinds))
        rows = conn.execute(
            f"SELECT DISTINCT hash FROM images WHERE hash IS NOT NULL AND missing = 0 AND kind IN ({marks})",
            filters.kinds,
        )
        sets.append({r["hash"] for r in rows})
    result = sets[0]
    for other in sets[1:]:
        result &= other
    return result


_TOKEN = re.compile(r"[\w]+", re.UNICODE)


def _fts_query(text: str) -> str:
    tokens = [t for t in _TOKEN.findall(text.lower()) if len(t) > 1]
    # Prefix match, any term: "sillas" finds "silla"; ranking rewards matching more terms.
    return " OR ".join(f'"{t[:-1] if len(t) > 4 and t.endswith("s") else t}"*' for t in tokens)


def _fts_ranks(conn, text: str, limit: int = MAX_RANKED) -> list[str]:
    query = _fts_query(text)
    if not query:
        return []
    try:
        rows = conn.execute(
            "SELECT hash FROM fts WHERE fts MATCH ? ORDER BY bm25(fts) LIMIT ?", (query, limit)
        ).fetchall()
    except Exception:  # noqa: BLE001 - malformed query: fall back to embeddings only
        return []
    return [r["hash"] for r in rows]


def rank(
    conn,
    index: SearchIndex,
    taxonomy: Taxonomy,
    *,
    text_vec: np.ndarray | None = None,
    image_vec: np.ndarray | None = None,
    text: str = "",
    filters: Filters,
    exclude: set[str] | None = None,
    only: set[str] | None = None,
) -> list[tuple[str, float]]:
    """Returns [(hash, score)] best first. `only` limits it to a project's images."""
    allowed = _allowed_hashes(conn, taxonomy, filters)
    if only is not None:
        allowed = only if allowed is None else allowed & only
    exclude = exclude or set()
    scores: dict[str, float] = {}

    def add_ranking(ordered: list[str], weight: float = 1.0):
        position = 0
        for content_hash in ordered:
            if (allowed is not None and content_hash not in allowed) or content_hash in exclude:
                continue
            scores[content_hash] = scores.get(content_hash, 0.0) + weight / (RRF_K + position)
            position += 1
            if position >= MAX_RANKED:
                break

    vector = image_vec if image_vec is not None else text_vec
    if vector is not None and index.hashes:
        sims = index.similarity(vector)
        if allowed is not None:
            mask = np.full(len(index.hashes), -np.inf, dtype=np.float32)
            for content_hash in allowed:
                pos = index.position.get(content_hash)
                if pos is not None:
                    mask[pos] = 0
            sims = sims + mask
        if exclude:
            # Before the cut below, or hidden images would use up the places of visible ones.
            sims[[index.position[h] for h in exclude if h in index.position]] = -np.inf
        top = np.argsort(-sims)[: MAX_RANKED * 2]
        ordered = [index.hashes[i] for i in top if np.isfinite(sims[i])]
        if image_vec is not None:
            # Image queries: similarity is the score, not a rank; keeps "how close" meaningful.
            for i in top:
                content_hash = index.hashes[i]
                if not np.isfinite(sims[i]) or content_hash in exclude:
                    continue
                scores[content_hash] = float(sims[i])
        else:
            add_ranking(ordered, 1.0)
    if text and image_vec is None:
        add_ranking(_fts_ranks(conn, text, MAX_RANKED + len(exclude)), 0.8)

    if vector is None and not text:
        # Facets only (browsing): every match, newest first, so the total is the real
        # count. MAX_RANKED only caps relevance-ranked queries, where the tail is noise.
        rows = conn.execute(
            "SELECT hash, MAX(mtime) AS m FROM images WHERE hash IS NOT NULL AND missing = 0"
            " GROUP BY hash ORDER BY m DESC"
        ).fetchall()
        if allowed is not None:
            rows = [r for r in rows if r["hash"] in allowed]
        total = len(rows) or 1
        return [(r["hash"], 1.0 - i / total) for i, r in enumerate(rows) if r["hash"] not in exclude]

    return sorted(scores.items(), key=lambda item: -item[1])


def hide_clients(raw) -> tuple[str, ...]:
    """Client codes to leave out, as sent by the app ("NDA" checkbox)."""
    return tuple(sorted({str(code).strip().upper() for code in raw or [] if str(code).strip()}))


def describe(
    conn,
    ranked: list[tuple[str, float]],
    index: SearchIndex,
    collapse: bool,
    offset: int,
    limit: int,
    exclude: set[str] | None = None,
):
    """Turns ranked hashes into result cards, one per group when collapsing."""
    exclude = exclude or set()
    seen_groups: dict[int, dict] = {}
    cards: list[dict] = []
    for content_hash, score in ranked:
        group_id = index.group_of.get(content_hash) or 0
        if collapse and group_id and group_id in seen_groups:
            seen_groups[group_id]["groupHits"] += 1
            continue
        card = {"hash": content_hash, "score": round(score, 5), "groupId": group_id, "groupHits": 1}
        cards.append(card)
        if group_id:
            seen_groups[group_id] = card
    total = len(cards)
    page = cards[offset : offset + limit]
    if not page:
        return total, []

    hashes = [c["hash"] for c in page]
    marks = ",".join("?" * len(hashes))
    best: dict[str, dict] = {}
    for row in conn.execute(
        f"""SELECT i.hash, i.path, i.project_code, i.project_dir, i.kind, i.mtime, c.width, c.height
            FROM images i JOIN content c USING(hash) WHERE i.hash IN ({marks}) AND i.missing = 0""",
        hashes,
    ):
        current = best.get(row["hash"])
        key = (KIND_ORDER.get(row["kind"], 3), -row["mtime"])
        if current is None or key < current["_key"]:
            best[row["hash"]] = {**dict(row), "_key": key}
    sizes: dict[int, int] = {}
    for r in conn.execute(
        f"SELECT group_id, hash FROM content WHERE group_id IN ({','.join('?' * len(page))})",
        [c["groupId"] for c in page],
    ):
        if r["hash"] not in exclude:
            sizes[r["group_id"]] = sizes.get(r["group_id"], 0) + 1
    results = []
    for card in page:
        info = best.get(card["hash"])
        if not info:
            continue
        results.append(
            {
                **card,
                "path": info["path"],
                "name": os.path.basename(info["path"]),
                "projectCode": info["project_code"],
                "projectDir": info["project_dir"],
                "kind": info["kind"],
                "width": info["width"],
                "height": info["height"],
                "groupSize": sizes.get(card["groupId"], 1),
            }
        )
    return total, results
