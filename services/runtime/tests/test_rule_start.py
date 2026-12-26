"""The isolated start policy must never disable normal entry or later branch actions."""

import pytest

from services.runtime.stt_runtime.playback.rule_plan import Guard, RulePlan, RuleRevision, SlotPlan
from services.runtime.stt_runtime.playback.traversal_service import PlaybackSessionService
from services.runtime.stt_runtime.schemas.playback import PlaybackDefinition, PlaybackState
from services.runtime.tests.test_playback_api import _stage_draft


def plan_for(kind, selected):
    data = _stage_draft(selected).model_dump()
    if kind == "Dialogue":
        data["quest_documents"] = {}
        data["canonical_nodes"][0]["type"] = kind
        data["typed_effect_definitions"] = []
        data["dialogue_documents"] = {"quest": {"entry_element_id": selected, "elements": [
            {"id": key, "kind": "choice", "prompt": key, "options": [
                {"id": key + "-reply", "text": "Pass", "condition": "flags.allowed"}]}
            for key in ("one", "two")
        ]}}
    data["canonical_nodes"].append({"project_id": data["project_id"], "id": "key", "type": "Item", "title": "Key"})
    data["typed_effect_definitions"].append({
        "id": "handover", "operation": "transfer_item", "project_id": data["project_id"],
        "flow_id": "flow-main", "owner_kind": "node_entry", "owner_node_id": "quest",
        "owner_id": "quest", "explanation": "Hand over the key",
        "payload": {"item_node_id": "key", "from_holder": {"kind": "player"}, "to_holder": {"kind": "unowned"}},
    })
    definition = PlaybackDefinition.model_validate(data)
    return RulePlan(RuleRevision(data["project_id"], 1, 0, definition.source_revision), definition, {
        ("flow-main", "node_entry", None, "quest"): SlotPlan((Guard("flags.open"),), ("handover",)),
    })


@pytest.mark.parametrize("kind", ["Quest", "Dialogue"])
def test_jump_omits_guard_and_transfer_but_root_applies_both(kind):
    service = PlaybackSessionService()
    initial = PlaybackState(flags={"open": False, "allowed": False}, inventory_node_ids=["key"],
                            item_holders={"key": {"kind": "player"}},
                            dialogue_choice_ids={"quest": []} if kind == "Dialogue" else {},
                            quest_states={"quest": "inactive"} if kind == "Quest" else {})

    def start(selected, draft_root):
        plan = plan_for(kind, selected)
        return service.start(plan.definition, rules=plan, draft_root=draft_root,
                             initial_state=initial, draft_quest=kind == "Quest")

    for selected, root in [("one", "one"), ("two", None)]:
        denied = start(selected, root)
        assert denied.status == "blocked" and denied.state == initial
        assert denied.facts[0].code == "invalid_entry"

    jump = start("two", "one")
    assert jump.state.inventory_node_ids == ["key"] and not jump.state.applied_effect_ids
    assert jump.state.visited_node_ids == ["quest"]
    if kind == "Quest":
        end = service.choose(jump.id, None, quest_branch_id="finish", source_revision=jump.source_revision)
        assert end.trace[-1].applied_effect_ids == ["before", "after"]
    else:
        assert not jump.step.dialogue.options[0].eligible
    restart = service.restart(jump.id, plan_for(kind, "two").definition, initial_state=initial)
    assert restart.state == jump.state
    assert not restart.trace
    initial.flags["open"] = True
    entered = start("one", "one")
    assert entered.state.applied_effect_ids == ["handover"]
    assert not entered.state.inventory_node_ids
    assert initial.inventory_node_ids == ["key"]
    with pytest.raises(ValueError, match="Invalid draft entry"):
        start("two", "missing")


@pytest.mark.parametrize("kind", ["Quest", "Dialogue"])
@pytest.mark.parametrize("granted", [True, False])
def test_branch_rule_still_applies_when_skipping_entry(kind, granted):
    plan = plan_for(kind, "two")
    quest = kind == "Quest"
    key = "flow-main", "quest_branch" if quest else "dialogue_option", "quest", "finish" if quest else "two-reply"
    plan.slots[key] = SlotPlan((Guard("flags.permit", "use", ("permit",)),), ("handover",))
    # A clone on another flow has a contradictory guard and must not participate.
    plan.slots[("other", *key[1:])] = SlotPlan((Guard("not flags.permit", "other-use"),), ())
    service = PlaybackSessionService()
    initial = PlaybackState(flags={"allowed": True, "open": False, "permit": granted},
                            inventory_node_ids=["key"])
    start = service.start(plan.definition, rules=plan, draft_root="one", initial_state=initial, draft_quest=quest)
    options = start.step.quest_branches if quest else start.step.dialogue.options
    assert options[-1].eligible == granted
    assert not start.state.applied_effect_ids
    if granted:
        selection = {"quest_branch_id":"finish"} if quest else {"dialogue_option_id":"two-reply"}
        end = service.choose(start.id, None, source_revision=start.source_revision, **selection)
        assert not end.state.inventory_node_ids and end.state.applied_effect_ids.count("handover") == 1
        back = service.back(start.id, source_revision=start.source_revision)
        assert back.state == start.state and back.step == start.step


def test_jump_to_final_line_runs_completion_only_and_never_on_inspect():
    plan = plan_for("Dialogue", "two")
    data = plan.definition.model_dump()
    data["canonical_nodes"].append({"project_id": data["project_id"], "id":"speaker",
                                    "type":"Character", "title":"Mara"})
    data["dialogue_documents"]["quest"].update(participants=["speaker"], elements=[
        {"id":"one","kind":"line","speaker_node_id":"speaker","text":"Hello","next_element_id":"two"},
        {"id":"two","kind":"line","speaker_node_id":"speaker","text":"Goodbye"},
    ])
    effect = data["typed_effect_definitions"][0]
    effect.update(owner_kind="dialogue_element", owner_id="two", context_node_id="quest")
    definition = PlaybackDefinition.model_validate(data)
    terminal = "flow-main", "dialogue_element", "quest", "two"
    plan = RulePlan(plan.revision, definition, {**plan.slots, terminal: SlotPlan((), ("handover",))})
    service = PlaybackSessionService()
    initial = PlaybackState(flags={"open":False}, inventory_node_ids=["key"])
    start = service.start(definition, rules=plan, draft_root="one", initial_state=initial)
    assert start.state.applied_effect_ids == ["handover"]
    assert service.inspect(start.id, start.source_revision) == start
