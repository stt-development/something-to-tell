"""Exercise checked decisions through the same session service used by both workspaces."""

from dataclasses import replace

import pytest

from services.runtime.stt_runtime.playback.rule_plan import compile_rules
from services.runtime.stt_runtime.playback.traversal_service import PlaybackSessionService, PlaybackSessionServiceError
from services.runtime.stt_runtime.schemas.playback_checks import RollInput
from services.runtime.tests.test_check_run import setup, binding, gate


def start(gate, use, kind="Event", isolated=False, **options):
    doc, plan = setup(gate, kind, **options)
    definition = plan.definition
    if isolated:
        snapshot = definition.flow_snapshot.model_copy(update={
            "nodes": [m for m in definition.flow_snapshot.nodes if m.node_id=="dock"], "transitions": []})
        definition = definition.model_copy(update={"flow_snapshot":snapshot,"typed_effect_definitions":[]})
        plan = compile_rules(doc, definition, 1, isolated=("main", "dock"))
    plan = replace(plan, checks=(use,), check_document=doc, isolated=isolated)
    service = PlaybackSessionService()
    session = service.start(definition, rules=plan, draft_quest=isolated and kind=="Quest")
    return service, session, definition


def manual(offer, face):
    return RollInput(token=offer.token, actor_id="lyra", source="manual", faces=[face])


def test_offer_retry_back_and_restart(gate):
    service, first, definition = start(gate, binding())
    rev = dict(source_revision=first.source_revision)
    choice = next(c for c in first.step.choices if c.check)
    assert service.inspect(first.id, **rev) == first
    assert choice.check.manual and choice.check.actors[0].modifier == 4
    def take(check):
        return service.choose(first.id, choice.transition_id, check=check, **rev)
    for invalid in [None, manual(choice.check, 21)]:
        with pytest.raises(PlaybackSessionServiceError):
            take(invalid)
    assert service.inspect(first.id, **rev) == first
    failed = take(manual(choice.check, 10))
    assert failed.status == "ended" and not failed.trace[-1].check_result.outcome.success
    assert failed.trace[-1].check_result.changes[0].after == 6
    assert take(manual(choice.check, 10)) == failed
    with pytest.raises(PlaybackSessionServiceError):
        take(manual(choice.check, 11))
    restored = service.back(first.id, **rev)
    assert not restored.trace and restored.state == first.state
    retry = next(c for c in restored.step.choices if c.check)
    assert retry.check.token != choice.check.token
    assert take(manual(retry.check, 10)).trace[-1].check_result.changes[0].before == 8
    restarted = service.restart(first.id, definition)
    assert not restarted.trace and restarted.state == first.state
    passed = take(manual(next(c for c in restarted.step.choices if c.check).check, 11))
    assert passed.current_node_id == "gate" and passed.trace[-1].check_result.outcome.success
    assert passed.state.applied_effect_ids == ["open-gate"]


def test_blocked_arrival_pins_the_roll_and_blocks_sibling(gate):
    service, first, _ = start(gate, binding(), entry="flags.locked")
    c = next(c for c in first.step.choices if c.check)
    args = dict(check=manual(c.check,11),source_revision=first.source_revision)
    failed = service.choose(first.id, c.transition_id, **args)
    assert failed.pending_check.outcome.total == 15
    assert failed.state == first.state and not failed.trace
    assert service.choose(first.id, c.transition_id, **args) == failed
    with pytest.raises(PlaybackSessionServiceError):
        service.choose(first.id, "dock-seal", source_revision=first.source_revision)


@pytest.mark.parametrize("isolated", [False, True])
@pytest.mark.parametrize("kind", ["Quest","Dialogue"])
def test_scoped_child_destinations(gate, isolated, kind):
    dialogue = kind=="Dialogue"
    use = binding(owner_kind="dialogue_option" if dialogue else "quest_branch", owner_id="ask",
                  context_node_id="dock", success=dict(kind="element",id="yes") if dialogue
                  else dict(kind="route",id="dock-gate"))
    service, first, _ = start(gate, use, kind, isolated)
    step = first.step
    option = step.dialogue.options[0] if dialogue else step.quest_branches[0] if isolated else next(
        c for c in step.choices if c.check)
    outcome = service.choose(first.id, None if dialogue or isolated else "dock-gate",
        dialogue_option_id="ask" if dialogue else None, quest_branch_id="ask" if isolated and not dialogue else None,
        check=manual(option.check,11),source_revision=first.source_revision)
    assert outcome.trace[-1].check_result.outcome.total == 15
    if dialogue:
        assert outcome.step.dialogue.turns[-1].text == "Yes"
        assert outcome.state.dialogue_choice_ids["dock"] == ["ask"]
    elif isolated:
        assert outcome.status == "ended" and outcome.current_node_id == "dock"
    else:
        assert outcome.current_node_id == "gate"
    if not isolated:
        assert outcome.state.applied_effect_ids == ["open-gate"]
    back = service.back(first.id,source_revision=first.source_revision)
    assert back.state == first.state and not back.trace


def test_deterministic_check_and_unmet_requirement_fallback(gate):
    service, first, _ = start(gate, binding(check_id="steady",target=None),pool=False)
    c = next(c for c in first.step.choices if c.check)
    assert c.check.count == 0
    passed = service.choose(first.id,c.transition_id,source_revision=first.source_revision,
                             check=RollInput(token=c.check.token,actor_id="lyra"))
    assert passed.trace[-1].check_result.outcome.roll is None
    _, blocked, _ = start(gate, binding(requires=[dict(kind="item",item_id="ring",custody="held")]))
    assert [c.transition_id for c in blocked.step.choices if c.eligible] == ["dock-seal"]
