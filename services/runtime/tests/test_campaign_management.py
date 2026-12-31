"""Private run lifecycle against real project stores, including cross-run retention."""

from uuid import uuid4

import pytest

from services.runtime.stt_runtime.project_session.campaign_commands import (
    Meeting, change_meeting, create_run, resume_run, submit_decision,
)
from services.runtime.stt_runtime.project_session.campaign_management import Manage, Rename, Rewind, manage_run
from services.runtime.stt_runtime.project_session.campaign_store import Journal, local_journal, transaction
from services.runtime.stt_runtime.project_session.campaign_transfer import _copy
from services.runtime.stt_runtime.tabletop.campaign import CampaignError
from services.runtime.tests.test_campaign_identity import keep
from services.runtime.tests.test_campaign_progress import choose
from services.runtime.tests.test_campaign_storage import authority, start


def op(action, rev):
    return Manage(command_id=uuid4(), action=action, expected_revision=rev)


def test_lifecycle(authority):
    registry, sid, doc = authority()
    command = start(doc)
    first = create_run(registry, sid, command)
    key = first.run.id
    oath = submit_decision(registry, sid, key, choose(first, "approach"))
    bridge = submit_decision(registry, sid, key, choose(oath, "persuade", 11))
    for action, rev in (("end", 2), ("begin", 3)):
        second = change_meeting(registry, sid, key, Meeting(command_id=uuid4(), action=action,
                                session_id=first.run.sessions[-1].id, expected_revision=rev))
    submit_decision(registry, sid, key, choose(second, "cross"))
    manage_run(registry, sid, key, Rename(command_id=uuid4(), action="rename", name="New", expected_revision=5))
    rewind = Rewind(command_id=uuid4(), action="rewind", number=2, expected_revision=6)
    copy = manage_run(registry, sid, key, rewind)
    assert manage_run(registry, sid, key, rewind) == copy
    with pytest.raises(CampaignError, match="stale"):
        manage_run(registry, sid, key, op("delete", 6))
    with pytest.raises(CampaignError, match="archived"):
        submit_decision(registry, sid, key, choose(second, "cross"))
    assert resume_run(registry, sid, key).run.archived
    delete = op("delete", 7)
    manage_run(registry, sid, key, delete)
    manage_run(registry, sid, key, delete)
    with pytest.raises(CampaignError, match="deleted"):
        create_run(registry, sid, command)
    registry.close_all()
    registry, sid, _ = authority()
    restored = resume_run(registry, sid, copy)
    assert restored.run.party.name == "New" and restored.cursor.trace == bridge.cursor.trace
    assert restored.run.state == second.run.state and restored.run.sessions[-1].number == 2
    submit_decision(registry, sid, copy, choose(restored, "cross"))
    restart = manage_run(registry, sid, copy, op("restart", 5))
    new = resume_run(registry, sid, restart)
    assert new.run.state == first.run.state and not new.cursor.trace and new.run.sessions[-1].number == 1
    manage_run(registry, sid, copy, op("restore", 6))
    assert not resume_run(registry, sid, copy).run.archived
    manage_run(registry, sid, copy, op("archive", 7))
    assert resume_run(registry, sid, copy).run.archived


def test_delete_propagates_only_verified_history(keep, tmp_path, monkeypatch):
    registry, session, doc = keep
    sid = session.session_id
    key = create_run(registry, sid, start(doc)).run.id
    with transaction(registry, sid) as (_, source), local_journal(tmp_path / "old", source.project_id, create=True) as target:
        _copy(source, target)
    with monkeypatch.context() as patch:
        patch.setattr(Journal, "can_remove", lambda _: False)
        with pytest.raises(CampaignError, match="denied"):
            manage_run(registry, sid, key, op("delete", 0))
    assert resume_run(registry, sid, key)
    manage_run(registry, sid, key, op("delete", 0))
    with transaction(registry, sid) as (_, source), local_journal(tmp_path / "old", source.project_id) as target:
        assert not source.keys("pin:") and not source.keys("art:")
        _copy(source, target)
        assert not target.keys("turn:")
        target.append("unrelated", b"diverged")
        with pytest.raises(CampaignError, match="diverged"):
            _copy(source, target)
