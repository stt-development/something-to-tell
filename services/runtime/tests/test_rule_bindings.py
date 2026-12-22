"""Rules are resolved by scoped ID, including across authoring history and Save As."""

from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from services.runtime.stt_runtime.api.crud import delete_node, update_node
from services.runtime.stt_runtime.domain.entities import FlowTransitionEntity, NodeEntity, StoryFlowEntity, StoryFlowNodeEntity
from services.runtime.stt_runtime.project_session.rule_commands import edit_rule_binding
from services.runtime.stt_runtime.project_session.service import ProjectSessionRegistry
from services.runtime.stt_runtime.schemas.narrative_rules import RULE_KEY
from services.runtime.stt_runtime.schemas.resources import NodeUpdate
from services.runtime.stt_runtime.schemas.rule_bindings import RuleBinding, RuleBindings
from services.runtime.tests.test_narrative_rules import GUARD, RESULT


def use(key, owner, target, definition="seal", kind="Condition", flow="main", context=None):
    return RuleBinding(id=key, flow_id=flow, definition_id=definition, kind=kind,
                       owner={"owner_kind": owner, "owner_id": target, "context_node_id": context})


ENTRY = use("entry", "node_entry", "gate")
ROUTE = use("route", "flow_transition", "dock-gate")


@pytest.fixture
def gate(tmp_path):
    registry = ProjectSessionRegistry()
    try:
        state = registry.create(tmp_path / "source.narrative", "Harbor").session
        project = state.project_id
        with registry.unit_of_work(state.session_id, mark_dirty=True) as uow:
            for node, rule in [("dock", None), ("gate", None), ("seal", GUARD), ("open", RESULT)]:
                uow.nodes.add(NodeEntity(project_id=project, id=node, title=node,
                              type=rule["kind"] if rule else "Event", metadata={RULE_KEY: rule} if rule else {}))
            uow.story_flows.add(StoryFlowEntity(project_id=project, id="main", name="Main",
                                normalized_name="main", entry_node_id="dock"))
            for index, node in enumerate(["dock", "gate", "seal", "open"]):
                uow.story_flow_nodes.add(StoryFlowNodeEntity(project_id=project, flow_id="main",
                                         node_id=node, presentation_order=index))
            for index, target in enumerate(["gate", "seal"]):
                uow.flow_transitions.add(FlowTransitionEntity(project_id=project, id="dock-" + target,
                                         flow_id="main", source_node_id="dock", target_node_id=target,
                                         priority=index, is_default=bool(index)))
            uow.commit()
        yield registry, state
    finally:
        registry.close_all()


def test_shared_binding_history_and_portability(gate, tmp_path):
    registry, state = gate
    session = state.session_id
    project = state.project_id

    def change(revision, binding, unlink=False):
        return edit_rule_binding(registry, session, project_id=project, revision=revision,
                                 binding=binding, unlink=unlink)

    def uses():
        return RuleBindings.read(registry.inspect(session).document.project_metadata).usages("seal")

    change(0, ENTRY)
    change(1, ROUTE)
    with registry.authoring_unit_of_work(session, command_kind="update_node", label_key="history.command.updateNode",
                                         expected_history_revision=2) as uow:
        update_node(uow, "seal", NodeUpdate(project_id=project, type="Condition", title="Has permit"))
    assert uses() == [ENTRY, ROUTE]
    with registry.unit_of_work(session, mark_dirty=True) as uow, pytest.raises(HTTPException) as error:
        delete_node(uow, "seal")
    assert error.value.detail["code"] == "rule_in_use"
    change(3, ENTRY, True)
    assert uses() == [ROUTE]
    registry.undo_history(session, expected_history_revision=4)
    assert uses() == [ENTRY, ROUTE]
    registry.redo_history(session, expected_history_revision=5)
    assert uses() == [ROUTE]
    saved = registry.save(session, expected_revision=state.saved_revision, reason="manual")
    destination = tmp_path / "copy.narrative"
    registry.save_as(session, destination=destination, expected_revision=saved.session.saved_revision,
                     identity="regenerate", replace_existing=True)
    registry.close_all()
    copy = registry.open(destination)
    assert copy.session.project_id != project
    assert RuleBindings.read(copy.document.project_metadata).usages("seal") == [ROUTE]


def test_reject_invalid_uses_without_mutation(gate):
    registry, state = gate
    snapshot = registry.inspect(state.session_id).document
    for invalid in [
        [ENTRY, ENTRY], [ENTRY, use("other", "node_entry", "gate")],
        [use("a", "node_entry", "gate", flow="missing")],
        [use("a", "node_entry", "gate", definition="open")],
        [use("a", "node_entry", "gate", definition="missing")],
        [use("a", "flow_transition", "dock-seal")],
        [use("a", "dialogue_option", "missing", context="dock")],
        [use("a", "node_entry", "seal")],
        [use("a", "node_entry", "open"), use("b", "node_entry", "seal", "open", "Consequence")],
    ]:
        with pytest.raises(ValueError):
            snapshot.validate_rule_bindings(RuleBindings(version=1, bindings=invalid))
    with pytest.raises(ValueError, match="rule_project_mismatch"):
        edit_rule_binding(registry, state.session_id, project_id="other", revision=0, binding=ENTRY)
    assert registry.inspect(state.session_id).document.checksum == snapshot.checksum


def test_specialized_slots_are_scoped_to_the_actual_temporal_owner(gate):
    registry, state = gate
    snapshot = registry.inspect(state.session_id).document
    # Exercise slot discovery in isolation; aggregate validity is checked by ProjectDocument.
    record = SimpleNamespace
    dialogue = record(node_id="dock", document=record(elements=[
        record(kind="choice", id="question", options=[record(id="yes")]),
        record(kind="line", id="ending", next_element_id=None),
        record(kind="line", id="ordinary", next_element_id="ending"),
    ]))
    quest = record(node_id="dock", document=record(stages=[record(id="stage", branches=[
        record(id="done", target_stage_id=None), record(id="internal", target_stage_id="stage"),
    ])]))
    route = snapshot.flow_transitions[0].model_copy(update={
        "metadata": {"quest_stage_id": "stage", "quest_branch_id": "done"},
    })
    document = snapshot.model_copy(update={
        "dialogues": [dialogue], "quests": [quest], "flow_transitions": [route],
        "flow_invocations": [record(id="call", source_flow_id="main", is_default=False)],
        "flow_exits": [record(id="exit", flow_id="main")],
    })
    for owner, target, context, guard, effect in [
        ("dialogue_option", "yes", "dock", True, True),
        ("dialogue_element", "ending", "dock", False, True),
        ("dialogue_element", "ordinary", "dock", False, False),
        ("quest_branch", "done", "dock", True, True),
        ("quest_branch", "internal", "dock", False, False),
        ("quest_outcome", "done", "dock", False, True),
        ("flow_invocation", "call", None, True, True),
        ("flow_exit", "exit", None, False, True),
    ]:
        for kind, definition, allowed in [("Condition", "seal", guard), ("Consequence", "open", effect)]:
            link = use("use", owner, target, definition, kind, context=context)
            catalog = RuleBindings(version=1, bindings=[link])
            if allowed:
                document.validate_rule_bindings(catalog)
            else:
                with pytest.raises(ValueError, match="unsupported"):
                    document.validate_rule_bindings(catalog)
