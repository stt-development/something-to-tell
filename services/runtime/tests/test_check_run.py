"""The rule plan, custody, actor sheet and dice come from one accepted revision."""

from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from unittest.mock import Mock

import pytest

from services.runtime.stt_runtime.playback.check_binding import CheckBinding
from services.runtime.stt_runtime.playback.check_run import BlockedOutcome, CheckRun, Command, Selection
from services.runtime.stt_runtime.playback.rule_plan import Guard, SlotPlan, compile_rules
from services.runtime.stt_runtime.schemas.game_system import ACTORS_KEY, TABLETOP_KEY
from services.runtime.stt_runtime.schemas.playback import PlaybackDefinition, PlaybackState
from services.runtime.stt_runtime.schemas.project_document import create_project_document
from services.runtime.tests.test_project_tabletop import sample
from services.runtime.tests.test_rule_bindings import gate


def setup(gate, kind="Event", condition="", entry="", pool=True, repeatable=False):
    registry, session = gate
    data = registry.inspect(session.session_id).document.model_dump()
    data["manifest"]["settings"]["project_mode"] = "tabletop"
    rules = sample().model_dump(mode="json", exclude_unset=True)
    if not pool:
        rules["system"]["definitions"].append(dict(
            kind="check", id="steady", name={"en": "Steady", "ru": "Стойкость"},
            value={"kind": "field", "field_id": "hp"}, target={"kind": "constant", "value": 8},
            comparison="="))
    data["project_metadata"].update({TABLETOP_KEY: rules, ACTORS_KEY: {
        "lyra": {"version": 1, "overrides": {"hp": 8}}, "torren": {"version": 1, "overrides": {"cha": 8}}}})
    dock = next(n for n in data["nodes"] if n["id"] == "dock")
    for key, node_type in [("lyra", "Character"), ("torren", "Character"), ("ring", "Item")]:
        data["nodes"].append(dict(dock, id=key, type=node_type, title=key))
    data["nodes"].sort(key=lambda node: node["id"])
    dock["type"] = kind
    route = next(r for r in data["flow_transitions"] if r["id"] == "dock-gate")
    route.update(kind="optional", condition=condition)
    if kind == "Dialogue":
        data["dialogues"] = [dict(node_id="dock", document=dict(
            entry_element_id="prompt", participants=["lyra"], elements=[
                dict(kind="choice", id="prompt", prompt="Ask?", options=[dict(id="ask", text="Ask")]),
                dict(kind="line", id="yes", speaker_node_id="lyra", text="Yes")]))]
    if kind == "Quest":
        data["quests"] = [dict(node_id="dock", document=dict(entry_stage_id="first", stages=[
            dict(id="first", title="First", branches=[dict(id="ask", label="Ask")])]))]
        route["metadata"] = {"quest_branch_id": "ask", "quest_stage_id": "first"}
    doc = create_project_document(**data)
    effect_owner = (dict(owner_kind="dialogue_element", owner_id="yes",
                         context_node_id="dock", owner_node_id="dock")
                    if kind == "Dialogue" else dict(owner_transition_id="dock-gate"))
    definition = PlaybackDefinition(
        project_id=session.project_id, source_revision=doc.checksum,
        flow_snapshot={"flow": doc.story_flows[0].model_dump(exclude={"normalized_name"}),
                       "nodes": data["story_flow_nodes"], "transitions": data["flow_transitions"]},
        canonical_nodes=[n.model_dump(exclude={"created_at", "updated_at"}) for n in doc.nodes],
        dialogue_documents={d.node_id: d.document for d in doc.dialogues},
        quest_documents={q.node_id: q.document for q in doc.quests},
        typed_effect_definitions=[dict(id="open-gate", operation="set_flag", payload=dict(flag="open"),
            project_id=session.project_id, explanation="Open", flow_id="main", repeatable=repeatable, **effect_owner)])
    plan = compile_rules(doc, definition, 1)
    if entry:
        slots = dict(plan.slots)
        slots["main", "node_entry", None, "gate"] = SlotPlan((Guard(entry),), ())
        plan = replace(plan, slots=slots)
    return doc, plan


def binding(**options):
    return CheckBinding.model_validate(dict(
        flow_id="main", owner_kind="flow_transition", owner_id="dock-gate",
        actor_id="lyra", check_id="check-persuasion", target=15,
        success=dict(kind="node", id="gate"),
        failure=dict(kind="end", effects=[dict(resource_id="hp", operation="decrease", amount=2)])) | options)


def command(visit, use, **options):
    return Command.model_validate(dict(visit=visit, slot=use.slot, actor_id="lyra",
                                       command_id="first", source="virtual") | options)


def test_one_roll_per_visit_and_recovery_before_stale_check(gate):
    doc, plan = setup(gate)
    use = binding()
    draw = Mock(side_effect=[10, 11])
    run = CheckRun(doc, plan, [use], draw=draw)
    visit = run.enter("main", "dock", PlaybackState(), frame="root")
    # Inspect/cancel/reopen does not reserve a roll or apply route effects.
    selection = Selection(visit=visit, slot=use.slot, actor_id="lyra")
    assert run.prepare(selection).value == run.prepare(selection).value == 4
    assert run.snapshot() == (PlaybackState(), {})
    with pytest.raises(ValueError):
        run.submit(command(visit, use, source="manual", faces=[21]))
    draw.assert_not_called()
    cmd = command(visit, use)
    with ThreadPoolExecutor(max_workers=2) as workers:
        first, retry = workers.map(run.submit, [cmd, cmd])
    assert first == retry and not first.receipt.outcome.success
    assert first.receipt.destination.kind == "end" and first.resources[0][1].before == 8
    assert run.snapshot()[1] == {"lyra": {"hp": 6}}
    assert draw.call_count == 1
    with pytest.raises(ValueError):
        run.submit(command(visit, use, command_id="other"))
    with pytest.raises(ValueError, match="conflict"):
        run.submit(command(visit, use, source="manual", faces=[11]))
    new = run.enter("main", "dock", PlaybackState(), frame="nested")
    assert run.submit(cmd) == first
    with pytest.raises(ValueError):
        run.submit(command(visit, use, command_id="stale"))
    result = run.submit(command(new, use, command_id="second"))
    assert result.receipt.outcome.total == 15 and result.receipt.outcome.success
    assert result.receipt.destination.id == "gate" and draw.call_count == 2
    assert doc.project_metadata[ACTORS_KEY]["lyra"]["overrides"]["hp"] == 8


@pytest.mark.parametrize("entry", ["flags.locked", ""])
def test_failed_arrival_or_effect_rolls_everything_back_and_pins_draw(gate, entry):
    doc, plan = setup(gate, entry=entry)
    steps = [dict(resource_id="hp", operation="increase", amount=1)]
    if not entry:
        steps.append(dict(resource_id="hp", operation="set", amount=99))
    use = binding(success=dict(kind="node", id="gate", effects=steps))
    draw = Mock(return_value=11)
    run = CheckRun(doc, plan, [use], draw=draw)
    visit = run.enter("main", "dock", PlaybackState(), frame="root")
    for _ in range(2):
        with pytest.raises(BlockedOutcome) as error:
            run.submit(command(visit, use))
        assert error.value.receipt.outcome.total == 15
        assert run.snapshot() == (PlaybackState(), {})
    with pytest.raises(ValueError, match="Pending"):
        run.submit(command(visit, use, command_id="replace"))
    draw.assert_called_once()


def test_actor_resource_party_and_equipment_requirements_are_read_only(gate):
    doc, plan = setup(gate, condition="flags.ready", pool=False)
    use = binding(actor_id=None, check_id="steady", target=None, requires=[
        dict(kind="field", field_id="hp", comparison=">=", value=8),
        dict(kind="field", field_id="persuasion", comparison="=", value=4),
        dict(kind="party", member=True), dict(kind="item", item_id="ring", custody="equipped")])
    draw = Mock()
    run = CheckRun(doc, plan, [use], party=["lyra"], draw=draw)
    for ready, equipped in [(False, True), (True, False), (True, True)]:
        state = PlaybackState(flags={"ready": ready}, item_holders={
            "ring": dict(kind="character", node_id="lyra", equipped=equipped)})
        visit = run.enter("main", "dock", state, frame="root")
        for actor in ["torren", "unknown"]:
            with pytest.raises(ValueError):
                run.prepare(Selection(slot=use.slot, visit=visit, actor_id=actor))
        if not (ready and equipped):
            with pytest.raises(ValueError, match="requirement"):
                run.submit(command(visit, use, source=None))
    with pytest.raises(ValueError, match="Deterministic"):
        run.submit(command(visit, use))
    result = run.submit(command(visit, use, source=None))
    assert result.receipt.outcome.success and result.receipt.outcome.roll is None
    assert run.snapshot()[0].flags["open"] and "open" not in state.flags
    draw.assert_not_called()


@pytest.mark.parametrize("kind,owner,child,destination", [
    ("Dialogue", "dialogue_option", "prompt", dict(kind="element", id="yes")),
    ("Quest", "quest_branch", "first", dict(kind="route", id="dock-gate")),
])
def test_child_decision_is_scoped_and_uses_one_accepted_roll(gate, kind, owner, child, destination):
    doc, plan = setup(gate, kind)
    use = binding(owner_kind=owner, owner_id="ask", context_node_id="dock", success=destination)
    run = CheckRun(doc, plan, [use])
    visit = run.enter("main", "dock", PlaybackState(), frame="root", child=child)
    result = run.submit(command(visit, use, source="manual", faces=[11]))
    assert result.receipt.destination == use.success
    assert result.receipt.outcome.roll.kept_indices == (0,)
    state, _ = run.snapshot()
    assert state.flags["open"] and state.applied_effect_ids == ["open-gate"]
    if kind == "Dialogue":
        assert state.dialogue_choice_ids == {"dock": ["ask"]}
    else:
        with pytest.raises(ValueError):
            CheckRun(doc, plan, [use, binding()])


@pytest.mark.parametrize("repeatable", [True, False])
def test_revisit_uses_spent_resources_but_a_new_run_uses_the_sheet(gate, repeatable):
    doc, plan = setup(gate, pool=False, repeatable=repeatable)
    use = binding(check_id="steady", target=None, success=dict(
        kind="node", id="gate", effects=[dict(resource_id="hp", operation="decrease", amount=2)]))
    run = CheckRun(doc, plan, [use])
    first = run.enter("main", "dock", PlaybackState(), frame="root")
    assert run.submit(command(first, use, source=None)).receipt.outcome.success
    state, counters = run.snapshot()
    counters["lyra"]["hp"] = 8
    # Revisiting even in the same frame uses a fresh occurrence and the actual remaining HP.
    second = run.enter("main", "dock", state, frame="root")
    again = command(second, use, command_id="again", source=None)
    if repeatable:
        receipt = run.submit(again).receipt
        assert run.snapshot()[1]["lyra"]["hp"] == 4
    else:
        with pytest.raises(BlockedOutcome) as error:
            run.submit(again)
        receipt = error.value.receipt
        assert run.snapshot()[1]["lyra"]["hp"] == 6
    assert receipt.outcome.total == 6 and not receipt.outcome.success
    fresh = CheckRun(doc, plan, [use])
    new = fresh.enter("main", "dock", PlaybackState(), frame="root")
    assert fresh.prepare(Selection(slot=use.slot, visit=new, actor_id="lyra")).value == 8


def test_invalid_references_never_roll(gate):
    doc, plan = setup(gate)
    for uses in [[binding(), binding()], [binding(owner_id="dock-seal")],
                 [binding(failure=dict(kind="node", id="outside"))]]:
        with pytest.raises(ValueError):
            CheckRun(doc, plan, uses)
    draw = Mock()
    for step in [dict(operation="decrease", amount=-1), dict(operation="set"),
                 dict(operation="recover"), dict(operation="restore", amount=1)]:
        with pytest.raises(ValueError):
            binding(success=dict(kind="end", effects=[dict(resource_id="hp", **step)]))
    for use in [binding(actor_id="missing"), binding(check_id="missing"), binding(target=None),
                binding(success=dict(kind="end", effects=[dict(operation="recover", resource_id="hp", event_id="fake")])),
                binding(failure=dict(kind="end", effects=[dict(operation="restore", resource_id="persuasion")]))]:
        run = CheckRun(doc, plan, [use], draw=draw)
        visit = run.enter("main", "dock", PlaybackState(), frame="root")
        with pytest.raises(ValueError):
            run.submit(command(visit, use, actor_id=use.actor_id))
    draw.assert_not_called()
