"""Exercise the actual desktop seed without touching a user's workspace."""

import json
import sqlite3
from contextlib import closing
from pathlib import Path
from types import SimpleNamespace

from services.runtime.scripts.build_desktop_runtime import prepare_example
from services.runtime.stt_runtime import desktop_example, project_catalog
from services.runtime.stt_runtime.project_session.service import ProjectSessionRegistry


def test_desktop_example_opens_and_stays_deleted(tmp_path, monkeypatch):
    prepare_example(tmp_path)
    monkeypatch.setattr(desktop_example, "EXAMPLE", tmp_path / "aurora-gate.json")
    monkeypatch.setattr(project_catalog, "sys", SimpleNamespace(frozen=True))
    assert not project_catalog.discover_project_catalog(tmp_path).projects
    catalog = project_catalog.discover_project_catalog(home_directory=tmp_path)
    example, = catalog.projects
    assert example.name == "Project Aurora · Gate"
    path = Path(example.path)
    registry = ProjectSessionRegistry()
    opened = registry.open(path)
    try:
        from services.runtime.stt_runtime.images.storage import LocalOriginals

        library = opened.document.image_library
        assert {b.role for b in library.bindings} == {"portrait", "icon", "cover"}
        store = LocalOriginals(path, opened.session.project_id)
        assert len(library.assets) == 3
        for asset in library.assets:
            assert asset.license == "GPL-3.0-or-later"
            assert store.get(asset.content).startswith(b"\x89PNG")
        assert opened.document.dialogues and opened.document.quests
        assert any(effect.id == "effect-tunnel-ledger" for effect in opened.document.narrative_effects)
    finally:
        registry.close(opened.session.session_id)
    path.rename(tmp_path / "Removed.narrative")
    assert not project_catalog.discover_project_catalog(home_directory=tmp_path).projects


def test_failed_seed_can_retry_but_never_overwrites_existing_folder(tmp_path, monkeypatch):
    monkeypatch.setattr(desktop_example, "EXAMPLE", tmp_path / "missing.json")
    desktop_example.install_example(tmp_path)
    assert not list(tmp_path.iterdir())
    existing = tmp_path / "Project Aurora - Gate.narrative"
    existing.mkdir()
    authored = existing / "notes.txt"
    authored.write_text("keep")
    desktop_example.install_example(tmp_path)
    assert list(existing.iterdir()) == [authored]
    assert authored.read_text() == "keep"


def test_legacy_gate_receives_separate_permit_walkthrough_only_once(tmp_path, monkeypatch):
    """Simulate an earlier installer without editing a real author's database."""
    prepare_example(tmp_path)
    monkeypatch.setattr(desktop_example, "EXAMPLE", tmp_path / "aurora-gate.json")
    (tmp_path / ".aurora-gate-installed").touch()
    old = tmp_path / "Project Aurora - Gate.narrative"
    old.mkdir()
    (old / "project.config.json").write_text(json.dumps({
        "project_id": "gate-original", "settings": {"storage": {"mode": "local_sqlite"}},
    }))
    with closing(sqlite3.connect(old / "project.sqlite")) as db, db:
        db.execute("CREATE TABLE flow_transitions(id TEXT)")
        db.execute("INSERT INTO flow_transitions VALUES ('flow-transition-opening-dialogue')")
    before = {p.name: p.read_bytes() for p in old.iterdir()}
    desktop_example.install_example(tmp_path)
    assert {p.name: p.read_bytes() for p in old.iterdir()} == before
    companion = tmp_path / "Project Aurora - Gate - Permit.narrative"
    assert json.loads((companion / "project.config.json").read_bytes())["name"].endswith("(Permit)")
    with closing(sqlite3.connect(companion / "project.sqlite")) as db:
        assert db.execute("SELECT id FROM flow_transitions WHERE id='flow-transition-collect-permit'").fetchone()
    assert not desktop_example._legacy_gate(companion)
    companion.rename(tmp_path / "Removed.narrative")
    desktop_example.install_example(tmp_path)
    assert not companion.exists()
