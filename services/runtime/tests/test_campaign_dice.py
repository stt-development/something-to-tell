"""Independent dice share the GM revision fence but never the story trace."""

from uuid import uuid4

import pytest
from pydantic import ValidationError

from services.runtime.stt_runtime.project_session import campaign_commands as commands
from services.runtime.stt_runtime.project_session.campaign_management import Manage, Rewind, manage_run
from services.runtime.stt_runtime.project_session.campaign_view import workspace
from services.runtime.stt_runtime.tabletop.campaign import CampaignError
from services.runtime.tests.test_campaign_identity import keep
from services.runtime.tests.test_campaign_progress import choose
from services.runtime.tests.test_campaign_storage import authority, start


def request(mode="highest", faces=(4, 17), count=2, sides=20, bonus=-2):
    dice = dict(id="gm", kind="dice", name=dict(en="GM", ru="GM"), manual_allowed=True,
                mode=mode, count=count, sides=sides, bonus=bonus)
    return dict(dice=dice, source="virtual" if faces is None else "manual", faces=faces)


def command(progress, **options):
    return commands.FreeRoll(command_id=uuid4(), expected_revision=progress.revision,
                             session_id=progress.run.sessions[-1].id, request=request(**options))


def test_free_roll_restore_retry_and_rewind(authority, monkeypatch):
    registry, sid, doc = authority()
    first = commands.create_run(registry, sid, start(doc))
    key = first.run.id
    manual = commands.roll_dice(registry, sid, key, command(first))
    assert manual.cursor == first.cursor and manual.run == first.run
    oath = commands.submit_decision(registry, sid, key, choose(manual, "approach"))
    virtual = command(oath, faces=None, mode="lowest")
    draws = []
    original = commands.roll

    def draw(req):
        draws.append(req)
        return original(req, draw=lambda *_: 9)

    monkeypatch.setattr(commands, "roll", draw)
    rolled = commands.roll_dice(registry, sid, key, virtual)
    assert rolled.cursor == oath.cursor
    registry.close_all()
    registry, sid, _ = authority()
    assert commands.roll_dice(registry, sid, key, virtual) == rolled
    with pytest.raises(CampaignError, match="stale"):
        commands.roll_dice(registry, sid, key, command(oath, faces=None))
    log = workspace(registry, sid, key)["log"]
    assert log[0]["dice"].roll.total == 15 and log[1]["action"]
    assert log[2]["dice"].roll.kept_indices == (0,) and log[2]["dice"].meeting == 1
    assert draws == [virtual.request]
    for action in ("end", "begin"):
        rolled = commands.change_meeting(registry, sid, key, commands.Meeting(
            command_id=uuid4(), expected_revision=rolled.revision, session_id=virtual.session_id, action=action))
        if action == "end":
            with pytest.raises(CampaignError, match="inactive"):
                commands.roll_dice(registry, sid, key, command(rolled))
    last = commands.roll_dice(registry, sid, key, command(rolled, mode="sum", sides=100, faces=(1, 100)))
    event = workspace(registry, sid, key)["log"][-1]["dice"]
    assert event.meeting == 2 and event.roll.total == 99
    fork = manage_run(registry, sid, key, Rewind(action="rewind", number=2, command_id=uuid4(),
                                                expected_revision=last.revision))
    with pytest.raises(CampaignError, match="inactive"):
        commands.roll_dice(registry, sid, key, command(commands.resume_run(registry, sid, key)))
    manage_run(registry, sid, key, Manage(action="delete", command_id=uuid4(), expected_revision=last.revision+1))
    assert workspace(registry, sid, fork)["log"] == log


@pytest.mark.parametrize("options", [dict(count=3, faces=None), dict(mode="sum", count=21, faces=None),
                                    dict(sides=7), dict(faces=(0, 5)), dict(faces=(1, 21)),
                                    dict(faces=(True, 4)), dict(faces=(1,)), dict(bonus=2**31)])
def test_invalid_roll_inputs(options):
    with pytest.raises(ValidationError):
        commands.FreeRoll(command_id=uuid4(), session_id=uuid4(), expected_revision=0, request=request(**options))
