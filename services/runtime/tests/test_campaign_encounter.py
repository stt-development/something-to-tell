"""An encounter belongs to the pinned run; only authored transitions move the story."""

from uuid import uuid4

import pytest

from services.runtime.stt_runtime.project_session.campaign_commands import (
    change_party, correct_run, create_run, encounter_turn, improvise, resume_run, submit_decision,
)
from services.runtime.stt_runtime.project_session.campaign_view import workspace
from services.runtime.stt_runtime.schemas.project_document import create_project_document
from services.runtime.stt_runtime.tabletop import encounter
from services.runtime.stt_runtime.tabletop.campaign import CampaignError
from services.runtime.tests.test_campaign_identity import keep
from services.runtime.tests.test_campaign_improv import cmd
from services.runtime.tests.test_campaign_party import hp
from services.runtime.tests.test_campaign_progress import choose
from services.runtime.tests.test_campaign_storage import authority, start
from services.runtime.tests.test_campaign_timeline import correction


def turn(step, action, **kwargs):
    return encounter.EncounterCommand(command_id=uuid4(), expected_revision=step.revision,
            session_id=step.run.sessions[-1].id, action=action, **kwargs)


def test_resume_mid_round(authority, monkeypatch):
    registry, sid, doc = authority()
    first = create_run(registry, sid, start(doc))
    key = first.run.id
    seats = [{"actor":"edric","score":20}, {"actor":"lyra","score":20}, {"actor":"torren"}]
    with pytest.raises(CampaignError, match="unavailable"):
        encounter_turn(registry, sid, key, turn(first, "start", seats=seats))
    bridge = improvise(registry, sid, key, cmd(first, "jump", "bridge"), preview=False)
    with pytest.raises(CampaignError, match="unknown_member"):
        encounter_turn(registry, sid, key, turn(bridge, "start", seats=[{"actor":"stone"}]))
    request = turn(bridge, "start", seats=seats, mode="social", sides=6)
    active = encounter_turn(registry, sid, key, request)
    assert [s.actor for s in active.run.encounter.order] == ["edric", "lyra", "torren"]
    assert 1 <= active.run.encounter.order[-1].score <= 6
    monkeypatch.setattr(encounter, "roll", lambda *_: pytest.fail("rerolled"))
    assert encounter_turn(registry, sid, key, request) == active
    with pytest.raises(CampaignError, match="active"):
        improvise(registry, sid, key, cmd(active, "jump", "vault"), preview=False)
    second = encounter_turn(registry, sid, key, turn(active, "next"))
    hurt = change_party(registry, sid, key, hp(second, "decrease", 1), preview=False)
    registry.close_all()
    registry, sid, _ = authority()
    assert resume_run(registry, sid, key) == hurt
    view = workspace(registry, sid, key)
    assert view["encounter"].turn == 1 and view["log"][-2]["encounter"].actor == "lyra"
    third = encounter_turn(registry, sid, key, turn(hurt, "next"))
    again = encounter_turn(registry, sid, key, turn(third, "next"))
    assert again.run.encounter.round == 2 and again.run.encounter.turn == 0
    left = encounter_turn(registry, sid, key, turn(again, "leave"))
    assert not left.run.encounter and left.cursor == bridge.cursor
    back = correct_run(registry, sid, key, correction(left, "undo"))
    assert back.run == again.run
    assert correct_run(registry, sid, key, correction(back, "redo")).run == left.run


@pytest.mark.parametrize("route,target", [("cross","vault"), ("retreat","crypt"), ("talk","shield")])
def test_authored_outcomes(keep, monkeypatch, route, target):
    registry, session, doc = keep
    sid = session.session_id
    data = doc.model_dump()
    bridge = next(n for n in data["nodes"] if n["id"] == "bridge")
    bridge["metadata"]["stt_encounter"] = dict(mode="combat", participants=["lyra","edric"],
        outcomes={"cross":"victory","retreat":"retreat","talk":"negotiation"})
    cross = next(t for t in data["flow_transitions"] if t["id"] == "cross")
    for i, (name, node) in enumerate([("retreat","crypt"), ("talk","shield")], 1):
        data["flow_transitions"].append(dict(cross, id=name, label=name, target_node_id=node, priority=i))
    data["flow_transitions"].sort(key=lambda row: row["id"])
    authored = create_project_document(**data)
    # Pin a three-way variant without changing the shipped single-exit bridge.
    monkeypatch.setattr(registry._require_session(sid), "saved_checksum", authored.checksum)
    monkeypatch.setattr(registry, "_load_document", lambda _: authored)
    first = create_run(registry, sid, start(authored))
    key = first.run.id
    step = improvise(registry, sid, key, cmd(first, "jump", "bridge"), preview=False)
    assert workspace(registry, sid, key)["encounter_template"]["outcomes"][route]
    active = encounter_turn(registry, sid, key, turn(step, "start", seats=[{"actor":"lyra","score":8}]))
    result = submit_decision(registry, sid, key, choose(active, route))
    assert result.cursor.current_node_id == target and not result.run.encounter
    assert correct_run(registry, sid, key, correction(result, "undo")).run == active.run
