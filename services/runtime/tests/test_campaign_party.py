"""Private rewards, equipment and GM corrections must stay scoped to one pinned run."""

from uuid import uuid4

import pytest

from services.runtime.stt_runtime.playback.party_changes import PartyCommand
from services.runtime.stt_runtime.project_session.campaign_commands import (
    Meeting, change_meeting, change_party, create_run, resume_run, submit_decision,
)
from services.runtime.stt_runtime.project_session.campaign_view import workspace
from services.runtime.stt_runtime.tabletop.campaign import CampaignError
from services.runtime.tests.test_campaign_identity import keep
from services.runtime.tests.test_campaign_progress import choose
from services.runtime.tests.test_campaign_storage import authority, start


def command(current, **edit):
    return PartyCommand(command_id=uuid4(), session_id=current.run.sessions[-1].id,
                        expected_revision=current.revision, edit=edit)


def hp(current, operation, amount, actor="lyra"):
    return command(current, kind="resource", actor_id=actor, resource_id="hp",
                   action={"operation": operation, "amount": amount})


def test_confirm_resume_and_isolate(authority):
    registry, sid, doc = authority()
    first = create_run(registry, sid, start(doc))
    other = create_run(registry, sid, start(doc))
    key = first.run.id
    damage = hp(first, "decrease", 4)
    review = change_party(registry, sid, key, damage, preview=True)
    assert (review.before, review.after) == (10, 6)
    assert resume_run(registry, sid, key) == first
    wounded = change_party(registry, sid, key, damage, preview=False)
    assert change_party(registry, sid, key, damage, preview=False) == wounded
    assert change_party(registry, sid, key, hp(wounded, "increase", 9), preview=True).after == 10
    with pytest.raises(CampaignError, match="stale"):
        change_party(registry, sid, key, hp(first, "set", 9), preview=False)
    speaker = command(wounded, kind="speaker", actor_id="edric")
    speaking = change_party(registry, sid, key, speaker, preview=False)
    before = speaking.run.counters["edric"]["hp"]
    npc = change_party(registry, sid, key, hp(speaking, "decrease", 1, "edric"), preview=False)
    assert npc.run.counters["edric"]["hp"] == before - 1
    grant = command(npc, kind="item", item_id="ring", holder={"kind":"character","node_id":"lyra","equipped":True})
    awarded = change_party(registry, sid, key, grant, preview=False)
    assert awarded.run.state.item_holders["ring"].equipped
    registry.close_all()
    registry, sid, reopened = authority()
    assert reopened == doc and resume_run(registry, sid, other.run.id) == other
    assert change_party(registry, sid, key, grant, preview=False) == awarded
    view = workspace(registry, sid, key)
    assert view["active_actor"] == "edric" and view["members"][0]["resources"][0]["value"] == 6
    assert len(view["log"]) == 4 and view["trace_count"] == 0
    party = command(awarded, kind="item", item_id="ring", holder={"kind":"party"})
    shared = change_party(registry, sid, key, party, preview=False)
    assert not shared.run.state.item_holders["ring"].equipped
    assert shared.run.state.inventory_node_ids.count("ring") == 1
    with pytest.raises(CampaignError, match="no_change"):
        change_party(registry, sid, key, command(shared, **party.edit.model_dump()), preview=False)


def test_current_actions_respond_without_entry_replay(keep):
    registry, session, doc = keep
    sid = session.session_id
    first = create_run(registry, sid, start(doc))
    key = first.run.id
    oath = submit_decision(registry, sid, key, choose(first, "approach"))
    shield = submit_decision(registry, sid, key, choose(oath, "search"))
    given = submit_decision(registry, sid, key, choose(shield, "give"))
    assert any(c.eligible and c.transition_id == "salute" for c in given.cursor.step.choices)
    handoff = command(given, kind="item", item_id="ring", holder={"kind":"character","node_id":"lyra"})
    updated = change_party(registry, sid, key, handoff, preview=False)
    assert updated.cursor.trace == given.cursor.trace
    assert updated.cursor.state.applied_effect_ids == given.cursor.state.applied_effect_ids
    assert not any(c.eligible and "Torren shows" in c.label for c in updated.cursor.step.choices)
    assert any(c.eligible and "Lyra shows" in c.label for c in updated.cursor.step.choices)
    for invalid in [hp(updated, "set", 99), command(updated, kind="speaker",actor_id="ring"),
                    command(updated, kind="item", item_id="ring",holder={"kind":"character","node_id":"ruins"})]:
        with pytest.raises(CampaignError):
            change_party(registry, sid, key, invalid, preview=False)
    ended = change_meeting(registry, sid, key, Meeting(command_id=uuid4(), session_id=handoff.session_id,
                            action="end", expected_revision=updated.revision))
    with pytest.raises(CampaignError, match="inactive"):
        change_party(registry, sid, key, hp(ended, "set", 3), preview=True)


def test_rewind_keeps_previous_meeting_rewards_in_order(keep):
    from services.runtime.stt_runtime.project_session.campaign_commands import roll_dice
    from services.runtime.stt_runtime.project_session.campaign_management import Rewind, manage_run
    from services.runtime.tests.test_campaign_dice import command as dice

    registry, session, doc = keep
    sid = session.session_id
    current = create_run(registry, sid, start(doc))
    key = current.run.id
    current = change_party(registry, sid, key, hp(current, "decrease", 5), preview=False)
    current = roll_dice(registry, sid, key, dice(current))
    current = change_party(registry, sid, key, hp(current, "increase", 2), preview=False)
    for action in ("end", "begin"):
        current = change_meeting(registry, sid, key, Meeting(command_id=uuid4(), action=action,
                                 expected_revision=current.revision, session_id=current.run.sessions[-1].id))
    current = change_party(registry, sid, key, hp(current, "set", 1), preview=False)
    fork = manage_run(registry, sid, key, Rewind(action="rewind", number=2, command_id=uuid4(),
                                                expected_revision=current.revision))
    log = workspace(registry, sid, fork)["log"]
    assert len(log) == 3 and log[0]["party"].after == 5 and log[1]["dice"].roll.total == 15
    assert log[2]["party"].after == resume_run(registry, sid, fork).run.counters["lyra"]["hp"] == 7


@pytest.mark.parametrize("key", ["xp", "gold"])
def test_profile_defined_rewards(keep, key):
    from services.runtime.stt_runtime.playback.campaign import first_step
    from services.runtime.stt_runtime.playback.party_changes import propose_party_change
    from services.runtime.stt_runtime.schemas.project_document import create_project_document
    from services.runtime.stt_runtime.tabletop.campaign import Party, start_run

    data = keep[2].model_dump(mode="json")
    data["project_metadata"]["stt_tabletop"]["system"]["definitions"].append(dict(
        id=key, name=dict(en=key, ru=key), kind="resource", minimum=0, initial=0,
        maximum=dict(kind="constant", value=1000)))
    doc = create_project_document(**data)
    initial = first_step(doc, start_run(doc, Party.create("One", ("lyra",)), "keep"))
    reward = command(initial, kind="resource", actor_id="lyra", resource_id=key,
                     action=dict(operation="increase", amount=50))
    updated, event = propose_party_change(doc, initial, reward)
    assert event.after == updated.run.counters["lyra"][key] == 50
    assert initial.run.counters["lyra"][key] == updated.run.counters["torren"][key] == 0
