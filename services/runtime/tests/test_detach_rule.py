"""Flow-specific snapshots must never leak changes into another arrival."""

import pytest
from services.runtime.stt_runtime.api.crud import update_node
from services.runtime.stt_runtime.api.routes.dialogues import update_dialogue_document
from services.runtime.stt_runtime.schemas.dialogue import DialogueDocument
from services.runtime.stt_runtime.schemas.resources import NodeUpdate
from services.runtime.stt_runtime.domain.entities import StoryFlowEntity, StoryFlowNodeEntity
from services.runtime.stt_runtime.project_session.rule_commands import edit_rule_binding
from services.runtime.stt_runtime.schemas.narrative_rules import ConditionRule
from services.runtime.stt_runtime.schemas.playback import PlaybackState
from services.runtime.stt_runtime.schemas.rule_bindings import RuleBinding, RuleBindings
from services.runtime.tests.test_rule_bindings import ENTRY, ROUTE, gate, use
from services.runtime.tests.test_rule_plan import ACTION, setup_plan
from services.runtime.tests.test_narrative_rules import GUARD, RESULT


def test_same_event_in_two_flows_detaches_one_arrival(gate, tmp_path):
    registry, state = gate
    session, project = state.session_id, state.project_id
    with registry.unit_of_work(session, mark_dirty=True) as uow:
        uow.story_flows.add(StoryFlowEntity(project_id=project, id="side", name="Side",
                            normalized_name="side", entry_node_id="gate"))
        uow.story_flow_nodes.add(StoryFlowNodeEntity(project_id=project, flow_id="side",
                                 node_id="gate", presentation_order=0))
        uow.commit()
    side = use("side-entry", "node_entry", "gate", flow="side")

    def change(revision, binding, **options):
        return edit_rule_binding(registry, session, project_id=project, revision=revision,
                                 binding=binding, **options)

    def bindings():
        return RuleBindings.read(registry.inspect(session).document.project_metadata)

    change(0, ENTRY)
    change(1, side)
    detached = change(2, side, detach=True)
    assert detached.usages("seal") == [ENTRY]
    local = next(b for b in detached.bindings if b.flow_id == "side")
    assert local.slot == side.slot and local.definition_id is None and local.id != side.id
    assert local.local_rule.expression == GUARD["expression"]
    assert set(local.local_rule.clause_ids).isdisjoint(GUARD["clause_ids"])
    registry.undo_history(session, expected_history_revision=3)
    assert bindings().usages("seal") == [ENTRY, side]
    registry.redo_history(session, expected_history_revision=4)
    assert bindings() == detached
    replacement = ConditionRule(kind="Condition", version=1, expression="flags.bypass", clause_ids=["other"])
    changed = change(5, local, replacement=replacement)
    assert changed.usages("seal") == [ENTRY]
    assert next(b for b in changed.bindings if b.flow_id == "side").local_rule == replacement
    with pytest.raises(ValueError, match="rule_binding_missing"):
        change(6, side, detach=True)
    saved = registry.save(session, expected_revision=state.saved_revision, reason="manual")
    destination = tmp_path / "copy.narrative"
    registry.save_as(session, destination=destination, expected_revision=saved.session.saved_revision,
                     identity="regenerate", replace_existing=True)
    registry.close_all()
    assert RuleBindings.read(registry.open(destination).document.project_metadata) == changed


def test_local_steps_are_independent_ordered_and_never_resolve_source(gate):
    registry, state = gate
    args = dict(binding=ACTION, project_id=state.project_id)
    edit_rule_binding(registry, state.session_id, revision=0, **args)
    local, = edit_rule_binding(registry, state.session_id, revision=1, detach=True, **args).bindings
    steps = local.local_rule.steps
    assert [s["operation"] for s in steps] == ["set_flag", "clear_flag"]
    assert {s["id"] for s in steps}.isdisjoint({"unlock", "alarm"})
    # Change the shared definition after detachment. Both old steps must still execute.
    plan = setup_plan(gate, [local], result={**RESULT, "steps": RESULT["steps"][:1]})
    trial = plan.trial(plan.revision, PlaybackState(flags={"alarm": True}), [local.slot])
    assert trial.success and trial.state.flags == {"open": True}
    assert [c.authored_effect_id for c in trial.changes] == [s["id"] for s in steps]


@pytest.mark.parametrize("patch", [
    {"definition_id": None}, {"local_rule": GUARD},
    {"definition_id": None, "local_rule": RESULT},
    {"definition_id": None, "kind": "Consequence", "local_rule": {**RESULT, "steps": [{}]}},
])
def test_local_source_is_exclusive_and_validated(patch):
    with pytest.raises(ValueError):
        RuleBinding.model_validate({**ENTRY.model_dump(), **patch})


def test_detaching_one_reply_preserves_the_shared_route_and_local_inline_condition(gate):
    registry, state = gate
    session, project = state.session_id, state.project_id
    with registry.unit_of_work(session, mark_dirty=True) as uow:
        update_node(uow, "dock", NodeUpdate(project_id=project, type="Dialogue", title="At the dock"))
    with registry.unit_of_work(session, mark_dirty=True) as uow:
        update_dialogue_document("dock", DialogueDocument(entry_element_id="question", elements=[{
            "id": "question", "kind": "choice", "prompt": "Enter?",
            "options": [{"id": "pass", "text": "Show permit", "condition": "flags.allowed"}],
        }]), uow)
    reply = use("reply", "dialogue_option", "pass", context="dock")
    for revision, binding in enumerate([ROUTE, reply]):
        shared = edit_rule_binding(registry, session, project_id=project, revision=revision, binding=binding)
    assert len(shared.usages("seal")) == 2
    detached = edit_rule_binding(registry, session, project_id=project, revision=2, binding=reply, detach=True)
    assert detached.usages("seal") == [ROUTE]
    changed = {**GUARD, "expression": "flags.closed", "clause_ids": ["new"]}
    plan = setup_plan(gate, detached.bindings, guard=changed)
    permitted = PlaybackState(flags={"allowed": True, "permit": True, "closed": False})
    assert plan.trial(plan.revision, permitted, [reply.slot]).success
    assert not plan.trial(plan.revision, permitted, [ROUTE.slot]).success
    permitted.flags["allowed"] = False
    assert not plan.trial(plan.revision, permitted, [reply.slot]).success
