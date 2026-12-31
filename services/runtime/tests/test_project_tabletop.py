"""Assignment belongs to the project checkpoint, never the personal catalog."""

import pytest
from pydantic import ValidationError

from services.runtime.stt_runtime.project_format.manifest import ProjectSettings
from services.runtime.stt_runtime.project_history.service import ProjectHistoryError
from services.runtime.stt_runtime.project_session.service import ProjectSessionError, ProjectSessionRegistry
from services.runtime.stt_runtime.schemas.game_system import ProjectTabletop, TABLETOP_KEY
from services.runtime.stt_runtime.schemas.project_document import create_project_document
from services.runtime.stt_runtime.tabletop.exchange import builtin_profiles


def sample():
    return ProjectTabletop(version=1, system=builtin_profiles()[1], language="en", bilingual=False)


def test_owned_copy_revision_undo_and_save_as(tmp_path):
    registry = ProjectSessionRegistry()
    settings = ProjectSettings(project_mode="tabletop")
    source = sample()
    path = tmp_path / "One.narrative"
    first = registry.create(path, "One", settings=settings, tabletop=source)
    second = registry.create(tmp_path / "Two.narrative", "Two", settings=settings, tabletop=source)
    try:
        base = first.document.tabletop
        assert base.system.system_id != second.document.tabletop.system.system_id
        assert base.system.system_id != source.system.system_id
        assert TABLETOP_KEY not in first.document.narrative_metadata
        assert TABLETOP_KEY not in first.document.manifest.model_dump_json()
        registry.close(first.session.session_id)
        opened = registry.open(path)
        assert opened.document.tabletop == base
        sid = opened.session.session_id
        edited = base.model_copy(update={"language": "ru"})
        args = dict(name="Changed", description="", settings=settings, tabletop=edited)
        changed = registry.update_settings(sid, **args, expected_history_revision=0)
        new = changed.document.tabletop
        assert new.system.parent_revision_id == base.system.revision_id
        assert new.system.system_id == base.system.system_id
        assert new.language == "ru"
        with pytest.raises(ProjectHistoryError):
            registry.update_settings(sid, **args, expected_history_revision=1)
        undo = registry.undo_history(sid, expected_history_revision=1)
        assert undo.project.document.tabletop == base
        assert undo.project.document.manifest.name == "One"
        assert registry.redo_history(sid, expected_history_revision=2).project.document.tabletop == new
        saved = registry.save(sid, expected_revision=first.session.saved_revision, reason="manual")
        copy = tmp_path / "Another.narrative"
        registry.save_as(sid, destination=copy, expected_revision=saved.session.saved_revision,
                         identity="regenerate", replace_existing=False)
        assert registry.open(copy).document.tabletop == new
        assert registry.inspect(second.session.session_id).document.tabletop == second.document.tabletop
    finally:
        registry.close_all()


def test_no_implicit_conversion_or_unsupported_version(tmp_path):
    registry = ProjectSessionRegistry()
    path = tmp_path / "Test.narrative"
    with pytest.raises(ProjectSessionError, match="tabletop_mode_required"):
        registry.create(path, "Test", tabletop=sample())
    assert not path.exists()
    created = registry.create(path, "Test", settings=ProjectSettings(project_mode="tabletop"))
    sid = created.session.session_id
    try:
        assert created.document.tabletop is None
        assigned = registry.update_settings(sid, name="Test", description="", tabletop=sample(),
            settings=created.document.manifest.settings, expected_history_revision=0)
        with pytest.raises(ProjectSessionError, match="tabletop_mode_required"):
            registry.update_settings(sid, name="Test", description="", settings=ProjectSettings())
        with pytest.raises(ValidationError):
            create_project_document(manifest=assigned.document.manifest, project_metadata={
                TABLETOP_KEY: {**assigned.document.project_metadata[TABLETOP_KEY], "version": 2}})
        assert registry.discard(sid).document.tabletop is None
    finally:
        registry.close_all()
