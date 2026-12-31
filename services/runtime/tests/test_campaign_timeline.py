"""Private history replays committed cursors, not author commands or rolls."""

from uuid import uuid4

import pytest

from services.runtime.stt_runtime.playback import check_run
from services.runtime.stt_runtime.project_session.campaign_commands import (
    Correct, Meeting, change_meeting, change_party, correct_run, create_run, improvise,
    private_notes, resume_run, submit_decision,
)
from services.runtime.stt_runtime.project_session.campaign_view import workspace
from services.runtime.stt_runtime.tabletop.campaign import CampaignError
from services.runtime.tests.test_campaign_identity import keep
from services.runtime.tests.test_campaign_improv import cmd
from services.runtime.tests.test_campaign_party import hp
from services.runtime.tests.test_campaign_progress import choose
from services.runtime.tests.test_campaign_storage import authority, start


def correction(progress, action):
    return Correct(command_id=uuid4(), session_id=progress.run.sessions[-1].id,
                   expected_revision=progress.revision, action=action)


def test_reward_retry_and_divergence(authority, monkeypatch):
    registry, sid, doc = authority()
    first = create_run(registry, sid, start(doc))
    key = first.run.id
    oath = submit_decision(registry, sid, key, choose(first, "approach"))
    bridge = submit_decision(registry, sid, key, choose(oath, "persuade", 11))
    vault = submit_decision(registry, sid, key, choose(bridge, "cross"))
    undo = correction(vault, "undo")
    back = correct_run(registry, sid, key, undo)
    assert back.run == bridge.run and back.cursor == bridge.cursor
    registry.close_all()
    registry, sid, _ = authority()
    assert correct_run(registry, sid, key, undo) == back
    assert len(workspace(registry, sid, key)["log"]) == 4
    with pytest.raises(CampaignError, match="stale"):
        correct_run(registry, sid, key, correction(vault, "undo"))
    plain = correct_run(registry, sid, key, correction(back, "undo"))
    assert plain.cursor == oath.cursor
    note = improvise(registry, sid, key, cmd(plain, "note", None, "secret"), preview=False)
    monkeypatch.setattr(check_run, "roll", lambda *_: pytest.fail("rerolled"))
    restored = correct_run(registry, sid, key, correction(note, "redo"))
    assert restored.cursor == bridge.cursor
    rewarded = correct_run(registry, sid, key, correction(restored, "redo"))
    assert rewarded.run == vault.run and rewarded.cursor == vault.cursor
    assert private_notes(registry, sid, key)[0].text == "secret"
    back = correct_run(registry, sid, key, correction(rewarded, "undo"))
    branch = change_party(registry, sid, key, hp(back, "decrease", 1), preview=False)
    with pytest.raises(CampaignError, match="unavailable"):
        correct_run(registry, sid, key, correction(branch, "redo"))
    again = submit_decision(registry, sid, key, choose(branch, "cross"))
    assert resume_run(registry, sid, key).cursor.trace == again.cursor.trace
    view = workspace(registry, sid, key)
    assert view["redo"] is None and view["log"][2]["cancelled"]
    assert view["log"][-1]["changes"] and "secret" not in str(view)
    assert registry.inspect(sid).document.checksum == doc.checksum


def test_history_stops_at_meeting_boundary(keep):
    registry, session, doc = keep
    sid = session.session_id
    first = create_run(registry, sid, start(doc))
    key = first.run.id
    current = submit_decision(registry, sid, key, choose(first, "approach"))
    for action in ("end", "begin"):
        current = change_meeting(registry, sid, key, Meeting(command_id=uuid4(), action=action,
                                 expected_revision=current.revision, session_id=current.run.sessions[-1].id))
        assert workspace(registry, sid, key)["undo"] is None
        with pytest.raises(CampaignError, match="unavailable"):
            correct_run(registry, sid, key, correction(current, "undo"))
    hurt = change_party(registry, sid, key, hp(current, "decrease", 2), preview=False)
    restored = correct_run(registry, sid, key, correction(hurt, "undo"))
    assert restored.run == current.run
    view = workspace(registry, sid, key)
    assert [row["meeting"] for row in view["log"]] == [1, 2, 2]
    assert view["undo"] is None and view["redo"] == current.revision
