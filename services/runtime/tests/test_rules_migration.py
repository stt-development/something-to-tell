"""Exercise three-way updates, resolution and the real reversible settings boundary."""

import pytest

from services.runtime.stt_runtime.project_format.manifest import ProjectSettings
from services.runtime.stt_runtime.project_history.service import ProjectHistoryError
from services.runtime.stt_runtime.project_session.service import ProjectSessionRegistry, ProjectSessionError
from services.runtime.stt_runtime.project_session.tabletop import preview_migration
from services.runtime.stt_runtime.schemas.game_system import GameSystemV1, ProjectTabletop, Origin
from services.runtime.stt_runtime.schemas.project_session import RulesApproval, RulesPreview
from services.runtime.stt_runtime.tabletop.exchange import builtin_profiles
from services.runtime.stt_runtime.tabletop.formulas import FormulaPlan
from services.runtime.stt_runtime.tabletop.library import SaveTemplate, TemplateLibrary
from services.runtime.stt_runtime.tabletop.migration import compare


def change(system, **edits):
    data = system.model_dump(mode="json", exclude_unset=True)
    data["definitions"] = [dict(item, **edits.get(item["id"], {})) for item in data["definitions"]
                           if edits.get(item["id"], {}) is not None]
    return GameSystemV1.model_validate(data)


def test_remap_retained_formula_and_preview_transitive_check():
    base = builtin_profiles()[0]
    local = change(base, climb={"name": {"en": "Scaling", "ru": "Подъём"}})
    local = local.model_copy(update={"system_id": "project-copy"})
    incoming = change(base, might=None, climb={"formula": {"kind": "constant", "value": 1}})
    unresolved = compare(local, incoming, base, {}, library=True)
    assert unresolved.candidate is None
    assert {row["id"]: row["reason"] for row in unresolved.rows} == {
        "might": "removed", "climb": "conflict", "check-climb": None}
    missing = compare(local, incoming, base, {"might": "incoming", "climb": "local"}, library=True)
    assert missing.invalid and not missing.candidate
    fixed = compare(local, incoming, base, {"might": "map:agi", "climb": "local"}, library=True)
    assert FormulaPlan(fixed.candidate).preview().value("check-climb") == 2
    assert FormulaPlan(local).preview().value("check-climb") == 1
    with pytest.raises(ValueError):
        compare(local, incoming, base, {"might": "map:climb"}, library=True)


def test_computed_cap_requires_consent_without_clamping():
    base = builtin_profiles()[1]
    incoming = change(base, maxhp={"default": 8}, hp={"initial": 8})
    pending = compare(base, incoming, None, {}, library=False)
    assert pending.candidate is None
    hp = next(row for row in pending.rows if row["id"] == "hp")
    assert (hp["reason"], hp["cap"], hp["limit"]) == ("cap", 10, 8)
    assert compare(base, incoming, None, {"hp": "incoming"}, library=False).candidate == incoming


def test_catalog_update_is_pinned_reversible_and_rechecks_saved_document(tmp_path):
    library = TemplateLibrary(tmp_path / "templates.db")
    def publish(system, action):
        return library.save(SaveTemplate(system=system, action=action, language="en", bilingual=False)).system

    base = publish(builtin_profiles()[0], "copy")
    local = change(base, focus={"default": 13}, climb={"name": {"en": "Scaling", "ru": "Подъём"}})
    local = local.model_copy(update={"system_id": "draft", "origin": Origin(
        system_id=base.system_id, revision_id=base.revision_id)})
    incoming = publish(change(base, agi={"default": 16},
                              climb={"name": {"en": "Traverse", "ru": "Переход"}}), "revise")
    registry = ProjectSessionRegistry(game_library=library)
    settings = ProjectSettings(project_mode="tabletop")
    owned = ProjectTabletop(version=1, system=local, language="en", bilingual=False)
    created = registry.create(tmp_path / "Rules.narrative", "Rules", settings=settings, tabletop=owned)
    sid = created.session.session_id
    source = Origin(system_id=base.system_id, revision_id=incoming.revision_id)
    request = RulesPreview(source=source, decisions={"climb": "local"})
    def approval():
        review = preview_migration(registry, sid, request)
        assert review["common"] and review["fingerprint"]
        return RulesApproval(source=source, decisions=request.decisions, fingerprint=review["fingerprint"])

    def apply(review):
        return registry.update_settings(sid, name="Rules", settings=settings, description="",
                                        migration=review, expected_history_revision=0)
    try:
        stale = approval()
        assert registry.inspect(sid).document == created.document
        saved = registry.save(sid, expected_revision=created.session.saved_revision, reason="manual")
        with pytest.raises(ProjectHistoryError):
            apply(stale)
        assert registry.inspect(sid).document == saved.document
        assert registry.inspect_history(sid).undo_depth == 0
        changed = apply(approval())
        copied = changed.document.tabletop.system
        assert copied.origin == source and copied.system_id == created.document.tabletop.system.system_id
        assert copied.parent_revision_id == saved.document.tabletop.system.revision_id
        actor = FormulaPlan(copied).preview()
        assert (actor.value("focus"), actor.value("agi")) == (13, 16)
        assert next(d.name.en for d in copied.definitions if d.id == "climb") == "Scaling"
        undo = registry.undo_history(sid, expected_history_revision=1)
        assert undo.project.document == saved.document
        assert registry.redo_history(sid, expected_history_revision=2).project.document == changed.document
    finally:
        registry.close_all()


def test_no_direct_cap_bypass_or_write_on_failed_merge(tmp_path):
    registry = ProjectSessionRegistry()
    settings = ProjectSettings(project_mode="tabletop")
    owned = ProjectTabletop(version=1, system=builtin_profiles()[0], language="en", bilingual=False)
    created = registry.create(tmp_path / "Caps.narrative", "Caps", settings=settings, tabletop=owned)
    sid = created.session.session_id
    current = created.document.tabletop
    draft = current.model_copy(update={"system": change(current.system, might={"maximum": 15})})
    try:
        with pytest.raises(ProjectSessionError, match="tabletop_review_required"):
            registry.update_settings(sid, name="Changed", description="", settings=settings, tabletop=draft)
        assert registry.inspect(sid).document == created.document
        assert registry.inspect_history(sid).undo_depth == 0
    finally:
        registry.close_all()
