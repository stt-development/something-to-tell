"""Choice preview and actual navigation must see the same ordered effects."""

import pytest
from services.runtime.tests.test_playback_traversal import _composed_definition
from services.runtime.stt_runtime.playback.rule_plan import RulePlan, RuleRevision, SlotPlan, Guard
from services.runtime.stt_runtime.playback.traversal_service import PlaybackSessionService
from services.runtime.stt_runtime.schemas.playback import PlaybackState
from services.runtime.tests.test_rule_bindings import ENTRY, ROUTE, gate
from services.runtime.tests.test_rule_plan import ACTION, setup_plan
from services.runtime.tests.test_narrative_rules import GUARD


def test_route_writes_before_destination_and_back_restores_every_marker(gate):
    plan = setup_plan(gate, [ACTION, ENTRY], guard={**GUARD, "expression": "flags.open", "clause_ids": ["flag"]})
    service = PlaybackSessionService()
    session = service.start(plan.definition, rules=plan, initial_state=PlaybackState(flags={"open": False}))
    assert [choice.transition_id for choice in session.step.choices if choice.eligible] == ["dock-gate"]
    assert session.state.flags == {"open": False}
    for _ in range(2):
        arrived = service.choose(session.id, "dock-gate", source_revision=session.source_revision)
        assert arrived.current_node_id == "gate" and arrived.state.flags["open"]
        assert len(arrived.state.applied_effect_ids) == 2
        assert arrived.trace[0].applied_effect_ids == arrived.state.applied_effect_ids
        restored = service.back(session.id, source_revision=session.source_revision)
        assert restored.state == session.state and not restored.trace


def test_only_failed_source_condition_allows_default(gate):
    for binding, fallback in [(ENTRY, False), (ROUTE, True)]:
        plan = setup_plan(gate, [binding, ACTION], guard={**GUARD, "expression":"flags.pass", "clause_ids":["p"]})
        session = PlaybackSessionService().start(plan.definition, rules=plan,
                                                initial_state=PlaybackState(flags={"pass":False}))
        assert [c.transition_id for c in session.step.choices if c.eligible] == (["dock-seal"] if fallback else [])
        assert session.step.choices[0].disabled_reason == "flags.pass"
        assert not session.state.applied_effect_ids and "open" not in session.state.flags


@pytest.mark.parametrize("permit", [False, True])
def test_nested_auto_returns_commit_or_rollback_as_one_choice(permit):
    definition = _composed_definition()
    slots = {(flow.flow.id, "node_entry", None, member.node_id): SlotPlan((), ())
             for flow in definition.flow_snapshots for member in flow.nodes}
    for call in definition.composition.invocations:
        slots[call.source_flow_id, "flow_invocation", None, call.id] = SlotPlan((), ())
    for exit_record in definition.composition.exits:
        slots[exit_record.flow_id, "flow_exit", None, exit_record.id] = SlotPlan((), ())
    slots["flow-nested", "node_entry", None, "nested-exit"] = SlotPlan((), ("effect-nested",))
    slots["flow-main", "node_entry", None, "root-ending"] = SlotPlan(
        (Guard("flags.nested_done and flags.permit"),), ("effect-return",))
    plan = RulePlan(RuleRevision(definition.project_id, 1, 0, definition.source_revision), definition, slots)
    service = PlaybackSessionService()
    start = service.start(definition, rules=plan, initial_state=PlaybackState(flags={"permit":permit}))
    side = service.choose(start.id, "call-root-side", source_revision=start.source_revision)
    result = service.choose(start.id, "call-side-nested", source_revision=start.source_revision)
    if permit:
        assert result.current_node_id == "root-ending" and result.state.inventory_node_ids == ["item-key"]
        result = service.back(start.id, source_revision=start.source_revision)
    else:
        assert result.status == "blocked" and result.facts[-1].node_id == "root-ending"
    assert result.current_node_id == side.current_node_id
    assert result.state == side.state and result.call_stack == side.call_stack and result.trace == side.trace
