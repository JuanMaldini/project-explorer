import os
from pathlib import Path

from pe_vision.library import ScanConfig, extract_code
from pe_vision.scanner import scan


def config_for(root):
    return ScanConfig.from_json({"roots": [str(root)], "excludeFolders": ["textures"]})


def test_extract_code():
    assert extract_code("Preview ARC029-Sala de Espera-View 2.jpg") == "ARC029"
    assert extract_code("GLO004-TED MOUDIS") == "GLO004"
    assert extract_code("XARC029") == ""
    assert extract_code("ARC0291") == ""
    assert extract_code("nothing here") == ""


def test_scan_finds_only_preview_and_final_images(source_tree):
    found = {Path(f.path).name: f for f in scan(config_for(source_tree))}
    assert set(found) == {"Preview ARC029-View 1.jpg", "ARC029-View 1.tif", "office.png", "no-code.jpg"}

    assert found["Preview ARC029-View 1.jpg"].kind == "preview"
    assert found["ARC029-View 1.tif"].kind == "final"
    assert found["office.png"].kind == "preview"  # nested below previews/
    assert found["no-code.jpg"].kind == "final"


def test_scan_assigns_projects(source_tree):
    found = {Path(f.path).name: f for f in scan(config_for(source_tree))}
    arc = found["ARC029-View 1.tif"]
    assert arc.project_code == "ARC029"
    assert Path(arc.project_dir).name == "ARC029- Sala de Espera"

    glo = found["office.png"]
    assert glo.project_code == "GLO004"
    # The folder with the code wins over the "2024" level above it.
    assert Path(glo.project_dir).name == "GLO004-TED Offices"

    loose = found["no-code.jpg"]
    assert loose.project_code == ""
    assert Path(loose.project_dir).name == "Misc"


def test_scan_reports_unreachable_root(tmp_path):
    errors = []
    assert list(scan(config_for(tmp_path / "missing"), errors_out=errors)) == []
    assert errors


def test_folder_rule_ignores_case_and_number(tmp_path):
    for folder in ["PREVIEW", "Previews", "Final", "FINALES", "Finals", "previewing"]:
        target = tmp_path / "ABC001-Job" / folder
        target.mkdir(parents=True)
        (target / f"ABC001 {folder}.jpg").write_bytes(b"x")

    found = {Path(f.path).parent.name: f.kind for f in scan(config_for(tmp_path))}
    assert found == {
        "PREVIEW": "preview",
        "Previews": "preview",
        "Final": "final",
        "FINALES": "final",
        "Finals": "final",
        "previewing": "preview",  # "contains" mode (the default)
    }
    exact = ScanConfig.from_json(
        {"roots": [str(tmp_path)], "includeFolders": ["preview", "finals"], "includeMatch": "exact"}
    )
    assert "previewing" not in {Path(f.path).parent.name for f in scan(exact)}


def test_frame_sequences_are_sampled(tmp_path):
    from pe_vision.library import ScanConfig
    from pe_vision.scanner import scan

    shot = tmp_path / "jobs" / "MOC004-Short Animation" / "Final" / "CAM01"
    shot.mkdir(parents=True)
    for i in range(100):
        (shot / f"CAM01_{i:04d}.png").write_bytes(b"x")
    still = shot.parent / "MOC004-Hero View.jpg"
    still.write_bytes(b"x")
    config = ScanConfig.from_json({"roots": [str(tmp_path / "jobs")], "sequenceMinFrames": 24, "sequenceSamples": 3})
    found = sorted(scan(config), key=lambda f: f.path)
    frames = [f for f in found if f.seq_name]
    assert [f.seq_index for f in frames] == [0, 50, 99]
    assert frames[0].seq_name == "CAM01_####.png" and frames[0].seq_frames == 100
    assert [f for f in found if not f.seq_name][0].path.endswith("MOC004-Hero View.jpg")


def test_include_folders_match_words_in_the_name(tmp_path):
    from pe_vision.library import ScanConfig
    from pe_vision.scanner import scan

    root = tmp_path / "jobs" / "ARC031-EmBARq"
    names = ["RENDERS FINALES", "Preview2", "new preview", "scene final", "renders test", "render pruebas", "Modelos"]
    for name in names:
        (root / name).mkdir(parents=True)
        (root / name / "view.jpg").write_bytes(b"x")
    found = {os.path.basename(os.path.dirname(f.path)): f.kind for f in scan(ScanConfig.from_json({"roots": [str(tmp_path / "jobs")]}))}
    assert found == {
        "RENDERS FINALES": "final", "Preview2": "preview", "new preview": "preview",
        "scene final": "final", "renders test": "other", "render pruebas": "other",
    }
    exact = ScanConfig.from_json({"roots": [str(tmp_path / "jobs")], "includeFolders": ["preview"], "includeMatch": "exact"})
    assert list(scan(exact)) == []


def test_exclude_prefixes_and_anim_folders(tmp_path):
    from pe_vision.library import ScanConfig
    from pe_vision.scanner import scan

    root = tmp_path / "jobs" / "DEM002-Satellite"
    for rel in ["ANIMACION/10", "RENDERS/FONDO", "RENDERS/fondo.fbm", "RENDERS/mascara sala", "RENDERS/test",
                "RENDERS/grabviewport", "RENDERS FINALES FONDO BLANCO", "renders test"]:
        (root / rel).mkdir(parents=True)
        (root / rel / "a.jpg").write_bytes(b"x")
    config = ScanConfig.from_json({"roots": [str(tmp_path / "jobs")]})
    kept = sorted(os.path.relpath(os.path.dirname(f.path), root).replace(os.sep, "/") for f in scan(config))
    assert kept == ["ANIMACION/10", "RENDERS FINALES FONDO BLANCO", "renders test"]


def test_project_folder_name_does_not_count(tmp_path):
    from pe_vision.library import ScanConfig
    from pe_vision.scanner import scan

    project = tmp_path / "jobs" / "SWC002-KNOA Pharma Animation"
    for rel in ["Base/Modelos/modelLib/texture", "Base/Modelos/FOndo.fbm", "Base/wetransfer", "Final", "Final/CAMARA 1"]:
        (project / rel).mkdir(parents=True)
        (project / rel / "a.jpg").write_bytes(b"x")
    kept = sorted(
        os.path.relpath(os.path.dirname(f.path), project).replace(os.sep, "/")
        for f in scan(ScanConfig.from_json({"roots": [str(tmp_path / "jobs")]}))
    )
    assert kept == ["Final", "Final/CAMARA 1"]


def test_render_pass_files_are_skipped(tmp_path):
    from pe_vision.library import ScanConfig
    from pe_vision.scanner import scan

    final = tmp_path / "jobs" / "MOH011- Area Rug" / "Finales" / "OPCION 1"
    final.mkdir(parents=True)
    for name in ["MOH011 - Room 1.tif", "MOH011 - Room 1_Wardrobe_light_03.tif", "Room 1_Floor_Mask.png",
                 "1_Rest (unassigned).tif", "Room_ZDepth.png", "MOH011 - Room 2 Op.1.tif"]:
        (final / name).write_bytes(b"x")
    skipped = []
    kept = sorted(os.path.basename(f.path) for f in scan(
        ScanConfig.from_json({"roots": [str(tmp_path / "jobs")]}), excluded_out=skipped))
    assert kept == ["MOH011 - Room 1.tif", "MOH011 - Room 2 Op.1.tif"]
    assert len(skipped) == 4
