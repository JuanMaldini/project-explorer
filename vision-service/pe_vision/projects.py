"""Recognises a project or a client in what the user typed in the search box.

Project codes and names mean nothing to the image model, so a query that names a
project is answered from the folders, not by likeness:

- "FMG002", "fmg-002", "FMG002-Tenet Healthcare": that project. Words that are not in
  the folder's name ("FMG002 reception") rank the images inside it.
- "FMG": every project of that client. In lower case only if it is not also a common
  word of the descriptions ("man", "bar").
- "tenet health": the projects whose folder has all the words, when hardly any other
  image has them. For a folder named with everyday words ("Conference table"), typed
  in full, its images go first and the normal search follows.
- A code nobody has ("FMG999"): only images with that text, never look-alikes.

Anything else is a description and returns None.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field

from .library import FOLDER_CODE, PROJECT_CODE, _plain, folder_code

# Up to this many images of other projects may have all the words of a project's name.
COMMON_WORDS = 10

_WORD = re.compile(r"[^\W_]+")
_REVISION = re.compile(r"r\d{1,2}")


def words_of(text: str) -> list[str]:
    return _WORD.findall(_plain(text))


@dataclass
class Folder:
    code: str
    words: frozenset[str]
    name: frozenset[str]  # words without the code nor the revision ("R2")
    hashes: set[str] = field(default_factory=set)

    def has(self, words: list[str]) -> bool:
        """Every typed word starts a word of the folder: finds it while still typing."""
        return all(any(own.startswith(word) for own in self.words) for word in words)


@dataclass
class Match:
    kind: str  # "project", "client" or "unknown"
    codes: list[str]
    hashes: set[str]
    text: str = ""  # what is left to rank by, inside the project
    only: bool = True  # False: these first, then the normal search


def _split_code(text: str) -> tuple[str, str]:
    """("FMG002", "reception") from "fmg-002 reception"; ("", text) without a code."""
    code = folder_code(text)
    if not code:
        return "", text
    found = FOLDER_CODE.match(text) or PROJECT_CODE.search(text)
    return code, f"{text[: found.start()]} {text[found.end() :]}"


class ProjectFinder:
    def __init__(self, conn):
        folders: dict[tuple, Folder] = {}
        rows = conn.execute(
            "SELECT hash, path, root, project_code, project_dir FROM images WHERE hash IS NOT NULL AND missing = 0"
        )
        for row in rows:
            top = row["path"][len(row["root"]) :].replace("/", "\\").strip("\\").split("\\")[0]
            own = os.path.basename((row["project_dir"] or "").replace("\\", "/").rstrip("/"))
            for name in {top, own} - {""}:
                key = (row["project_code"], name)
                if key not in folders:
                    words = words_of(name)
                    bare = [w for w in words_of(_split_code(name)[1]) if not _REVISION.fullmatch(w)]
                    folders[key] = Folder(row["project_code"] or "", frozenset(words), frozenset(bare))
                folders[key].hashes.add(row["hash"])
        self.folders = list(folders.values())
        self.codes = {f.code for f in self.folders if f.code}
        self.clients = {code[:-3] for code in self.codes}

    def find(self, conn, text: str) -> Match | None:
        text = text.strip()
        words = words_of(text)
        if not words:
            return None
        code, rest = _split_code(text)
        if code not in self.codes:  # in lower case, after other words: "reception fmg002"
            known = next((word for word in words if word.upper() in self.codes), None)
            if known:
                code, rest = known.upper(), " ".join(word for word in words if word != known)
        if code in self.codes:
            return self._in_project(code, rest)
        if len(words) == 1 and text.upper() in self.clients:
            found = [f for f in self.folders if f.code[:-3] == text.upper()]
            match = self._match("client", found)
            if text.isupper() or self._elsewhere(conn, words, match.hashes, prefix=False) <= COMMON_WORDS:
                return match
        if code and not words_of(rest):
            return Match("unknown", [code], set(), text=text)
        return self._by_name(conn, words)

    def _match(self, kind: str, folders: list[Folder], **more) -> Match:
        codes = sorted({f.code for f in folders if f.code})
        return Match(kind, codes, set().union(*(f.hashes for f in folders)), **more)

    def _in_project(self, code: str, rest: str) -> Match:
        folders = [f for f in self.folders if f.code == code]
        words = words_of(rest)
        named = [f for f in folders if f.has(words)]
        return self._match("project", named) if named else self._match("project", folders, text=" ".join(rest.split()))

    def _by_name(self, conn, words: list[str]) -> Match | None:
        # A number alone only counts if it is as long as a job number ("1837384").
        if not any(len(word) >= (5 if word.isdigit() else 3) for word in words):
            return None
        found = [f for f in self.folders if f.has(words)]
        if not found:
            return None
        match = self._match("project", found)
        if self._elsewhere(conn, words, match.hashes) <= COMMON_WORDS:
            return match
        typed = {w for w in words if not _REVISION.fullmatch(w)}
        exact = [f for f in found if f.name == typed]
        return self._match("project", exact, only=False) if exact else None

    @staticmethod
    def _elsewhere(conn, words: list[str], hashes: set[str], prefix: bool = True) -> int:
        """Images outside `hashes` whose text has all the words."""
        query = " AND ".join(f'"{word}"{"*" if prefix else ""}' for word in words)
        return sum(r["hash"] not in hashes for r in conn.execute("SELECT hash FROM fts WHERE fts MATCH ?", (query,)))
