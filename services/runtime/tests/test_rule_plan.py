"""The same immutable plan supports independent previews and committed-state trials."""

from dataclasses import replace

import pytest
from services.runtime.stt_runtime.domain.entities import NodeEntity

from services.runtime.stt_runtime.playback.rule_plan import SlotPlan, compile_rules
from services.runtime.stt_runtime.schemas.narrative_rules import RULE_KEY
from services.runtime.stt_runtime.schemas.playback import PlaybackDefinition, PlaybackState
from services.runtime.stt_runtime.schemas.project_document import create_project_document
from services.runtime.stt_runtime.schemas.rule_bindings import BINDINGS_KEY, RuleBindings
from services.runtime.tests.test_rule_bindings import ENTRY, ROUTE, gate, use
from services.runtime.tests.test_narrative_rules import GUARD, RESULT, STEP

ACTION = use("action", "flow_transition", "dock-gate", "open", "Consequence")
ARRIVAL = use("arrival", "node_entry", "gate", "open", "Consequence")


def setup_plan(gate, bindings, *, inline="", guard=GUARD, result=RESULT, effects=()):
    registry, state = gate
    data = registry.inspect(state.session_id).document.model_dump()
    data["project_metadata"][BINDINGS_KEY] = RuleBindings(version=1, bindings=bindings).model_dump()
    for node in data["nodes"]:
        if node["id"] in {"seal", "open"}:
            node["metadata"][RULE_KEY] = guard if node["id"] == "seal" else result
    for route in data["flow_transitions"]:
        if route["id"] == "dock-gate":
            route["condition"] = inline
    document = create_project_document(**data)
    flow = document.story_flows[0].model_dump(exclude={"normalized_name"})
    definition = PlaybackDefinition(
        project_id=state.project_id, source_revision=document.checksum,
        flow_snapshot={"flow": flow, "nodes": data["story_flow_nodes"], "transitions": data["flow_transitions"]},
        canonical_nodes=[node.model_dump(exclude={"created_at", "updated_at"}) for node in document.nodes],
        typed_effect_definitions=[{**effect, "project_id": state.project_id} for effect in effects],
    )
    before = definition.model_dump()
    plan = compile_rules(document, definition, 2)
    assert before == definition.model_dump()
    return plan


def test_inline_and_named_guards_require_both_and_keep_provenance(gate):
    plan = setup_plan(gate, [ROUTE, ACTION], inline="flags.allowed")
    for flags in [{"permit": True}, {"allowed": True}]:
        state = PlaybackState(flags=flags)
        trial = plan.trial(plan.revision, state, [ROUTE.slot])
        assert trial.failed_slot == ROUTE.slot and trial.state == state
        assert trial.checks[1][1].clause_ids == ("permit", "key")
    state = PlaybackState(flags={"permit": True, "allowed": True})
    trial = plan.trial(plan.revision, state, [ROUTE.slot])
    assert trial.success and trial.state.flags["open"]
    assert [change.authored_effect_id for change in trial.changes] == ["unlock", "alarm"]
    assert plan.trial(plan.revision, state, [ROUTE.slot]) == trial
    assert "open" not in state.flags
    with pytest.raises(ValueError, match="Stale"):
        plan.trial(replace(plan.revision, history=3), state, [ROUTE.slot])
    with pytest.raises(ValueError, match="Unknown"):
        plan.trial(plan.revision, state, [("other", "node_entry", None, "gate")])


def test_different_uses_have_independent_repeat_history(gate):
    plan = setup_plan(gate, [ACTION, ARRIVAL])
    result = plan.trial(plan.revision, PlaybackState(), [ROUTE.slot, ENTRY.slot])
    assert result.success and len(set(result.state.applied_effect_ids)) == 4
    repeated = plan.trial(plan.revision, result.state, [ENTRY.slot])
    assert not repeated.success and repeated.facts[0].code == "repeated_effect"
    assert repeated.state == result.state


def test_conflicting_inline_effect_rolls_back_whole_batch(gate):
    inline = {"id": "lock", "operation": "clear_flag", "payload": {"flag": "open"},
              "explanation": "Lock", "flow_id": "main", "owner_transition_id": "dock-gate"}
    plan = setup_plan(gate, [ACTION], effects=[inline])
    trial = plan.trial(plan.revision, PlaybackState(), [ROUTE.slot])
    assert not trial.success and trial.facts[0].code == "conflicting_effects"
    assert not trial.changes and not trial.state.applied_effect_ids


def test_missing_state_blocks_arrival_without_spending_route_effects(gate):
    guard = {**GUARD, "expression": 'quests.key.status == "completed"', "clause_ids": ["done"]}
    plan = setup_plan(gate, [ACTION, ENTRY], guard=guard)
    trial = plan.trial(plan.revision, PlaybackState(), [ROUTE.slot, ENTRY.slot])
    assert trial.failed_slot == ENTRY.slot and trial.checks[0][2].diagnostic_code == "unknown_condition_path"
    assert trial.state == PlaybackState() and not trial.changes


def test_custody_is_checked_on_trial_state_and_rolls_back(gate):
    registry, session = gate

    with registry.unit_of_work(session.session_id, mark_dirty=True) as uow:
        uow.nodes.add(NodeEntity(project_id=session.project_id, id="key", type="Item", title="Key"))
        uow.commit()
    transfer = {**STEP, "id": "give", "operation": "transfer_item", "payload": {
        "item_node_id": "key", "from_holder": {"kind": "player"}, "to_holder": {"kind": "unowned"}}}
    guard = {**GUARD, "expression": "inventory.key", "clause_ids": ["key"]}
    plan = setup_plan(gate, [ACTION, ENTRY], guard=guard, result={**RESULT, "steps": [STEP, transfer]})
    for state, failed in [(PlaybackState(), ROUTE.slot), (PlaybackState(inventory_node_ids=["key"]), ENTRY.slot)]:
        trial = plan.trial(plan.revision, state, [ROUTE.slot, ENTRY.slot])
        assert trial.failed_slot == failed
        assert trial.state == state and not trial.changes
        if failed == ROUTE.slot:
            assert trial.facts[0].code == "stale_item_holder"


def test_branch_cannot_enable_its_own_route(gate):
    plan = setup_plan(gate, [ACTION], inline="flags.open")
    # Isolate scheduling from slot discovery: put the flag writer on the preceding branch.
    branch = ("main", "quest_branch", "quest", "legal")
    route = plan.slots[ROUTE.slot]
    decision = replace(plan, slots={branch: SlotPlan((), route.effect_ids),
                                    ROUTE.slot: SlotPlan(route.guards, ())})
    trial = decision.trial(plan.revision, PlaybackState(), [branch, ROUTE.slot])
    assert trial.failed_slot == ROUTE.slot
    assert not trial.state.flags and not trial.changes
