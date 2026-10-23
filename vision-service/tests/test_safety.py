"""The read-only guarantee: nothing may ever be written under a scan root."""

import pytest

from pe_vision.library import open_library
from pe_vision.safe_io import SafeIO, WriteRefused, safe_io


def test_refuses_outside_allowed(tmp_path):
    io = SafeIO()
    io.allow(tmp_path / "lib")
    io.write_text(tmp_path / "lib" / "ok.txt", "fine")
    with pytest.raises(WriteRefused):
        io.write_text(tmp_path / "elsewhere.txt", "nope")
    with pytest.raises(WriteRefused):
        io.write_text(tmp_path / "lib2" / "prefix-trick.txt", "nope")
    with pytest.raises(WriteRefused):
        io.write_text(tmp_path / "lib" / ".." / "escape.txt", "nope")


def test_forbidden_wins_over_allowed(tmp_path):
    io = SafeIO()
    io.allow(tmp_path)
    io.forbid(tmp_path / "jobs")
    with pytest.raises(WriteRefused):
        io.write_bytes(tmp_path / "jobs" / "x.webp", b"x")
    with pytest.raises(WriteRefused):
        io.remove(tmp_path / "jobs" / "x.webp")
    with pytest.raises(WriteRefused):
        io.copy_file(__file__, tmp_path / "JOBS" / "case.py")


def test_open_library_forbids_scan_roots(local_cache, library_dir, source_tree):
    open_library(library_dir)
    with pytest.raises(WriteRefused):
        safe_io.write_text(source_tree / "ARC029- Sala de Espera" / "Preview" / "x.txt", "nope")
    safe_io.write_text(library_dir / "logs" / "ok.txt", "fine")


def test_open_library_rejects_overlap(local_cache, library_dir, source_tree):
    import json

    config = json.loads((library_dir / "config" / "scan-roots.json").read_text())
    config["roots"].append(str(library_dir.parent))
    (library_dir / "config" / "scan-roots.json").write_text(json.dumps(config))
    with pytest.raises(ValueError):
        open_library(library_dir)


def test_rejects_non_library(local_cache, tmp_path):
    with pytest.raises(ValueError):
        open_library(tmp_path)
