"""Run the actual example across process-style reopen boundaries, not a synthetic graph."""

from uuid import uuid4

import pytest

from services.runtime.stt_runtime.project_session.campaign_commands import (
    Meeting, change_meeting, correct_run, encounter_turn, improvise, private_notes,
    resume_run, submit_decision, table_action,
)
from services.runtime.stt_runtime.project_session.campaign_view import catalog, workspace
from services.runtime.tests.test_campaign_identity import keep
from services.runtime.tests.test_campaign_storage import authority
from services.runtime.tests.test_campaign_encounter import turn
from services.runtime.tests.test_campaign_improv import cmd
from services.runtime.tests.test_campaign_progress import choose
from services.runtime.tests.test_campaign_tables import action
from services.runtime.tests.test_campaign_timeline import correction


@pytest.mark.parametrize("exit_route", ["mill-grate", "mill-ladder"])
@pytest.mark.parametrize("keep", [True], indirect=True, ids=["seeded"])
def test_two_parties_across_restarts(authority, exit_route):
    # Reopen through the selected authority after migrating the complete sample.
    registry, sid, document = authority()

    def reopen():
        nonlocal registry
        registry.close_all()
        registry, session_id, reopened = authority()
        assert document == reopened
        return session_id

    def go(step, route, face=None):
        return submit_decision(registry, sid, step.run.id, choose(step, route, face))

    try:
        parties = {p["name"]:p["id"] for p in catalog(registry, sid)["parties"]}
        assert set(parties) == {"Bell Wardens", "Lantern Guard"}
        a, b = parties["Bell Wardens"], parties["Lantern Guard"]
        clue, = private_notes(registry, sid, a)
        assert "copper wire" in clue.text and not private_notes(registry, sid, b)
        assert clue.text not in document.model_dump_json()
        assert clue.text not in str(workspace(registry, sid, a))

        # A roll of 11 succeeds; a repeated reward request must not run twice.
        first = go(go(resume_run(registry, sid, a), "approach"), "persuade", 11)
        reward = choose(first, "cross")
        vault = submit_decision(registry, sid, a, reward)
        second = resume_run(registry, sid, b)
        assert second.cursor.current_node_id == "chapel"
        assert second.run.state.item_holders["stone"].node_id == "ruins"
        crypt = go(go(second, "approach"), "persuade", 10)
        draw = action(crypt, "table")
        rolled = table_action(registry, sid, b, draw)
        inside = go(rolled, "enter-millrace")
        assert inside.cursor.current_flow_id == "millrace"
        assert workspace(registry, sid, b)["log"][-1]["action"] == "Open the brass hatch"

        sid = reopen()
        assert submit_decision(registry, sid, a, reward) == vault == resume_run(registry, sid, a)
        assert vault.run.state.item_holders["stone"].node_id == "lyra"
        assert table_action(registry, sid, b, draw) == rolled
        assert resume_run(registry, sid, b) == inside
        assert private_notes(registry, sid, a) == [clue] and not private_notes(registry, sid, b)
        undone = correct_run(registry, sid, a, correction(vault, "undo"))
        assert undone.run.state.item_holders["stone"].node_id == "ruins"
        recovered = correct_run(registry, sid, a, correction(undone, "redo"))
        assert recovered.run == vault.run
        returned = go(inside, exit_route)
        assert returned.cursor.current_flow_id == "keep" and not returned.cursor.call_stack
        if exit_route == "mill-grate":
            assert returned.cursor.current_node_id == "trap"
            seen = table_action(registry, sid, b, action(returned, "detect", 20))
            injured = table_action(registry, sid, b, action(seen, "disarm", 1))
            assert injured.run.counters["lyra"]["hp"] == 6
            assert recovered.run.counters["lyra"]["hp"] == 10
            order = turn(injured, "start", seats=[{"actor":"torren","score":12},{"actor":"lyra","score":9}])
            started = encounter_turn(registry, sid, b, order)
            active = encounter_turn(registry, sid, b, turn(started, "next"))
            sid = reopen()
            assert resume_run(registry, sid, b) == active and active.run.encounter.turn == 1
            returned = go(active, "escape")
        assert returned.cursor.current_node_id == "vault" and not returned.run.encounter
        # A cancelled preview never creates a bookmark or an accepted decision.
        tunnel = cmd(returned, "jump", "crypt", "Follow a passage behind the basin")
        improvise(registry, sid, b, tunnel, preview=True)
        assert resume_run(registry, sid, b) == returned
        detour = improvise(registry, sid, b, tunnel, preview=False)
        back = improvise(registry, sid, b, cmd(detour, "return"), preview=False)
        for step in (recovered, back):
            done = go(step, "return")
            assert done.run.state.item_holders["stone"].node_id == "village"
            change_meeting(registry, sid, step.run.id, Meeting(command_id=uuid4(), action="end",
                           expected_revision=done.revision, session_id=done.run.sessions[-1].id))
        sid = reopen()
        assert all(p["meeting"].ended for p in catalog(registry, sid)["parties"])
    finally:
        registry.close_all()
