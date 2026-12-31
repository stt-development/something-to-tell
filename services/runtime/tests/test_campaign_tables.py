"""Reusable table boundaries and once-only trap consequences across restart and correction."""

from uuid import uuid4

import pytest

from services.runtime.stt_runtime.playback import table_events
from services.runtime.stt_runtime.project_session.campaign_commands import (
    correct_run, create_run, improvise, resume_run, table_action,
)
from services.runtime.stt_runtime.project_session.campaign_view import workspace
from services.runtime.stt_runtime.schemas.game_system import RollTable
from services.runtime.tests.test_campaign_identity import keep
from services.runtime.stt_runtime.tabletop.campaign import CampaignError
from services.runtime.tests.test_campaign_improv import cmd
from services.runtime.tests.test_campaign_storage import authority, start
from services.runtime.tests.test_campaign_timeline import correction


def bands(low=4, high=6):
    return dict(sides=6, rows=[dict(low=1, high=3, text="Calm"), dict(low=low, high=high, text="Storm")])


@pytest.mark.parametrize("low,high", [(3,6), (5,6), (4,5), (4,7), (4,2)])
def test_bad_intervals(low, high):
    with pytest.raises(ValueError):
        RollTable.model_validate(bands(low, high))


def action(step, kind, face=None):
    return table_events.TableCommand(command_id=uuid4(), session_id=step.run.sessions[-1].id,
        expected_revision=step.revision, action=kind, actor=None if kind=="table" else "lyra",
        node_id="crypt" if kind == "table" else "trap", faces=None if face is None else [face])


def test_table_and_failed_disarm(keep):
    registry, session, doc = keep
    sid = session.session_id
    step = create_run(registry, sid, start(doc))
    key = step.run.id
    # The table is reusable from the chapel; a trap can only fire on its own Event.
    with pytest.raises(CampaignError):
        table_action(registry, sid, key, action(step, "detect", 20))
    for face, expected in [(1,"The water"), (2,"The water"), (3,"A wave"), (4,"A wave"), (5,"Bones"), (6,"Bones")]:
        step = table_action(registry, sid, key, action(step, "table", face))
        assert workspace(registry, sid, key)["log"][-1]["table"].text.startswith(expected)
    step = improvise(registry, sid, key, cmd(step, "jump", "trap"), preview=False)
    with pytest.raises(CampaignError):
        table_action(registry, sid, key, action(step, "disarm", 1))
    seen = table_action(registry, sid, key, action(step, "detect", 20))
    assert seen.run.traps["trap"] == "detected"
    failed = table_action(registry, sid, key, action(seen, "disarm", 1))
    assert failed.run.counters["lyra"]["hp"] == 6 and failed.run.traps["trap"] == "triggered"
    with pytest.raises(CampaignError):
        table_action(registry, sid, key, action(failed, "disarm", 1))
    back = correct_run(registry, sid, key, correction(failed, "undo"))
    assert back.run == seen.run
    passed = table_action(registry, sid, key, action(back, "disarm", 20))
    assert passed.run.traps["trap"] == "disarmed" and passed.run.counters["lyra"]["hp"] == 10


def test_restore_no_second_draw(authority, monkeypatch):
    registry, sid, doc = authority()
    step = create_run(registry, sid, start(doc))
    key = step.run.id
    request = action(step, "table")
    result = table_action(registry, sid, key, request)
    original = workspace(registry, sid, key)["log"][-1]["table"]
    registry.close_all()
    registry, sid, _ = authority()
    monkeypatch.setattr(table_events, "roll", lambda *_: pytest.fail("second draw"))
    assert resume_run(registry, sid, key) == result == table_action(registry, sid, key, request)
    undone = correct_run(registry, sid, key, correction(result, "undo"))
    correct_run(registry, sid, key, correction(undone, "redo"))
    assert workspace(registry, sid, key)["log"][0]["table"] == original
