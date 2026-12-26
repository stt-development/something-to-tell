"""Canonical definitions are data, not a way to trigger playback on node creation."""

import os

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from services.runtime.scripts.benchmark_storage import _profile, disposable_database
from services.runtime.stt_runtime.api.crud import create_node, update_node
from services.runtime.stt_runtime.project_session.service import ProjectSessionRegistry
from services.runtime.stt_runtime.schemas.narrative_rules import RULE_KEY, read_rule
from services.runtime.stt_runtime.schemas.project_document import ProjectNodeRecord
from services.runtime.stt_runtime.schemas.resources import NodeCreate, NodeUpdate
from services.runtime.stt_runtime.storage_profiles import StorageProfileRegistry

GUARD = {"version": 1, "kind": "Condition", "clause_ids": ["permit", "key"],
         "expression": "flags.permit and (not inventory.key)"}
STEP = {"id": "unlock", "explanation": "Open the gate", "operation": "set_flag", "payload": {"flag": "open"}}
RESULT = {"version": 1, "kind": "Consequence", "steps": [STEP, {**STEP, "id": "alarm",
          "operation": "clear_flag", "payload": {"flag": "alarm"}}]}


@pytest.mark.parametrize("rule", [
    {**GUARD, "version": 2}, {**GUARD, "clause_ids": ["x", "x"]}, {**GUARD, "clause_ids": ["x"]},
    *({**GUARD, "expression": expression, "clause_ids": ["x"]}
      for expression in ("run(true)", "private.name", "flags.gate = true", "(", "not " * 25 + "true")),
    {**RESULT, "steps": []}, {**RESULT, "steps": [STEP, STEP]},
    {**RESULT, "steps": [{**STEP, "project_id": "foreign"}]},
    {**RESULT, "steps": [{**STEP, "operation": "script"}]},
    {**RESULT, "steps": [{**STEP, "payload": {"wrong": "field"}}]},
])
def test_bad_definition_rejected_before_authoring(rule):
    with pytest.raises(ValidationError):
        NodeCreate(project_id="p", type=rule["kind"], title="Gate", metadata={RULE_KEY: rule})


def test_legacy_descriptions_do_not_define_rules():
    assert read_rule("p", "Condition", {"requirement": {"expression": "flags.permit"}}) is None
    assert read_rule("p", "Consequence", {"outcome": {"effect": "set_flag"}}) is None
    with pytest.raises(ValueError):
        read_rule("p", "Event", {RULE_KEY: GUARD})
    with pytest.raises(ValueError):
        read_rule("p", "Condition", {"kind": "Event", RULE_KEY: GUARD})


def save_rules(registry, path):
    state = registry.create(path, "Gate").session
    expected = {}
    for rule in (GUARD, RESULT):
        with registry.unit_of_work(state.session_id, mark_dirty=True) as uow:
            node = create_node(uow, NodeCreate(project_id=state.project_id, type=rule["kind"],
                               title=rule["kind"], metadata={RULE_KEY: rule}))
            expected[node.id] = rule
        with registry.unit_of_work(state.session_id, mark_dirty=True) as uow:
            update_node(uow, node.id, NodeUpdate(project_id=state.project_id, type=node.type,
                         title="Renamed", metadata={"tags": ["gate"]}))
    with registry.unit_of_work(state.session_id, mark_dirty=True) as uow, pytest.raises(HTTPException):
        update_node(uow, node.id, NodeUpdate(project_id=state.project_id, type="Event", title="Wrong"))
    saved = registry.save(state.session_id, expected_revision=state.saved_revision, reason="manual")
    assert not saved.document.narrative_effects
    return saved.session, expected


def assert_rules(snapshot, expected):
    assert {node.id: node.metadata[RULE_KEY] for node in snapshot.document.nodes} == expected
    for node in snapshot.document.nodes:
        assert node.title == "Renamed"
        rule = read_rule(node.project_id, node.type, node.metadata)
        if node.type == "Consequence":
            assert [(e.id, e.project_id) for e in rule.effects(node.project_id)] == [
                ("unlock", node.project_id), ("alarm", node.project_id)]
        with pytest.raises(ValidationError):
            ProjectNodeRecord.model_validate({**node.model_dump(), "metadata": {RULE_KEY: {"version": 99}}})


def test_sqlite_restart_and_independent_copy(tmp_path):
    registry = ProjectSessionRegistry()
    path = tmp_path / "source.narrative"
    try:
        state, expected = save_rules(registry, path)
        registry.close_all()
        reopened = registry.open(path)
        assert_rules(reopened, expected)
        copy = registry.save_as(reopened.session.session_id, destination=tmp_path / "copy.narrative",
                                expected_revision=state.saved_revision, identity="regenerate", replace_existing=True)
        assert copy.project_id != state.project_id
        registry.close_all()
        assert_rules(registry.open(tmp_path / "copy.narrative"), expected)
    finally:
        registry.close_all()


@pytest.mark.skipif(not os.getenv("STT_TEST_POSTGRES_URL"), reason="Disposable PostgreSQL required")
def test_rules_roundtrip_through_postgres(tmp_path):
    path = tmp_path / "gate.narrative"
    with disposable_database() as url:
        profiles = StorageProfileRegistry([_profile(url)])
        registry = ProjectSessionRegistry(profiles)
        try:
            state, expected = save_rules(registry, path)
            for mode, profile in [("postgresql", "scale-test"), ("local_sqlite", None)]:
                registry.migrate_storage(state.session_id, expected_revision=state.saved_revision,
                                         target_mode=mode, target_profile_id=profile)
                registry.close_all()
                registry = ProjectSessionRegistry(profiles)
                snapshot = registry.open(path)
                assert_rules(snapshot, expected)
                state = snapshot.session
        finally:
            registry.close_all()


def test_only_explicit_update_can_remove_unbound_definition(tmp_path):
    registry = ProjectSessionRegistry()
    state, expected = save_rules(registry, tmp_path / "remove.narrative")
    fields = dict(project_id=state.project_id, type="Consequence", title="Description", metadata={RULE_KEY: None})
    with pytest.raises(ValidationError):
        NodeCreate(**fields)
    with registry.unit_of_work(state.session_id, mark_dirty=True) as uow:
        node = update_node(uow, next(key for key, rule in expected.items() if rule == RESULT), NodeUpdate(**fields))
        assert RULE_KEY not in node.metadata
