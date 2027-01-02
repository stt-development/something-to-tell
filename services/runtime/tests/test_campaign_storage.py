"""Recovery at the public command boundary with disposable projects and real databases."""

import os
from contextlib import ExitStack
from pathlib import Path
from uuid import uuid4

import pytest

from services.runtime.scripts.benchmark_storage import disposable_database, _profile
from services.runtime.stt_runtime.project_session.campaign_commands import (
    Correct, Meeting, Start, change_meeting, correct_run, create_run, resume_run, submit_decision,
)
from services.runtime.stt_runtime.project_session.campaign_store import Journal
from services.runtime.stt_runtime.project_session.campaign_transfer import backup_campaigns, restore_campaigns
from services.runtime.stt_runtime.project_session.service import ProjectSessionRegistry
from services.runtime.stt_runtime.storage_profiles import StorageProfileRegistry
from services.runtime.stt_runtime.tabletop.campaign import Party, CampaignError
from services.runtime.tests.test_campaign_identity import keep
from services.runtime.tests.test_campaign_progress import choose


@pytest.fixture(params=["local_sqlite", pytest.param("postgresql", marks=pytest.mark.skipif(
    not os.getenv("STT_TEST_POSTGRES_URL"), reason="Disposable PostgreSQL required"))])
def authority(keep, request):
    registry, session, _ = keep
    path = Path(session.project_path)
    registry.close_all()
    with ExitStack() as stack:
        profiles = None
        if request.param == "postgresql":
            profiles = StorageProfileRegistry([_profile(stack.enter_context(disposable_database()))])
            remote = ProjectSessionRegistry(profiles)
            stack.callback(remote.close_all)
            state = remote.open(path).session
            remote.migrate_storage(state.session_id, expected_revision=state.saved_revision,
                                   target_mode="postgresql", target_profile_id="scale-test")
            remote.close_all()

        def reopen():
            instance = ProjectSessionRegistry(profiles)
            stack.callback(instance.close_all)
            project = instance.open(path)
            return instance, project.session.session_id, project.document
        yield reopen


def start(doc):
    return Start(command_id=uuid4(), party=Party.create("A", ("lyra", "torren")),
                 expected_checksum=doc.checksum, flow_id="keep")


def test_restart_retry_and_rollback(authority, monkeypatch):
    registry, sid, doc = authority()
    command = start(doc)
    first = create_run(registry, sid, command)
    assert create_run(registry, sid, command) == first
    key = first.run.id
    oath = submit_decision(registry, sid, key, choose(first, "approach"))
    roll = choose(oath, "persuade", 11)
    registry.close_all()

    registry, sid, _ = authority()
    assert resume_run(registry, sid, key) == oath
    append = Journal.append
    def fail_last(self, name, data):
        if name.startswith("request:"):
            raise OSError("disk full")
        append(self, name, data)

    with monkeypatch.context() as patch:
        patch.setattr(Journal, "append", fail_last)
        with pytest.raises(OSError):
            submit_decision(registry, sid, key, roll)
    assert resume_run(registry, sid, key) == oath
    bridge = submit_decision(registry, sid, key, roll)
    reward = submit_decision(registry, sid, key, choose(bridge, "cross"))
    registry.close_all()

    registry, sid, restored = authority()
    assert doc == restored
    assert resume_run(registry, sid, key) == reward
    assert reward.run.state.item_holders["stone"].node_id == "lyra"
    # Lost response: return the original result, even after the cursor moved.
    assert submit_decision(registry, sid, key, roll) == bridge
    with pytest.raises(CampaignError, match="conflict"):
        submit_decision(registry, sid, key, roll.model_copy(update={"owner_id": "search"}))
    with pytest.raises(CampaignError, match="stale"):
        submit_decision(registry, sid, key, roll.model_copy(update={"command_id": uuid4()}))
    assert resume_run(registry, sid, key) == reward
    other = create_run(registry, sid, start(restored))
    assert other.run.state.item_holders["stone"].node_id == "ruins"


def test_private_copy_meetings_and_author_discard(keep, tmp_path):
    registry, session, doc = keep
    sid = session.session_id
    first = create_run(registry, sid, start(doc))
    key = first.run.id
    path = Path(session.project_path)
    step = submit_decision(registry, sid, key, choose(first, "approach"))
    backup = tmp_path / "private.sqlite"
    backup_campaigns(registry, sid, backup)
    destination = tmp_path / "Other.narrative"
    registry.save_as(sid, destination=destination, expected_revision=session.saved_revision,
                     identity="regenerate", replace_existing=False)
    assert not (destination / "campaigns.sqlite").exists()
    registry.close_all()
    (path / "campaigns.sqlite").rename(tmp_path / "original.sqlite")
    sid = registry.open(path).session.session_id
    restore_campaigns(registry, sid, backup)
    assert resume_run(registry, sid, key) == step
    end = Meeting(command_id=uuid4(), action="end", expected_revision=1, session_id=step.run.sessions[-1].id)
    closed = change_meeting(registry, sid, key, end)
    with pytest.raises(CampaignError, match="inactive"):
        submit_decision(registry, sid, key, choose(closed, "search"))
    begin = end.model_copy(update={"command_id": uuid4(), "action": "begin", "expected_revision": 2})
    following = change_meeting(registry, sid, key, begin)
    assert following.run.sessions[-1].number == 2
    assert following.cursor == step.cursor
    with pytest.raises(CampaignError, match="diverged"):
        restore_campaigns(registry, sid, backup)
    registry.discard(sid)
    assert resume_run(registry, sid, key) == following
    registry.close_all()
    other = registry.open(destination)
    with pytest.raises(CampaignError, match="backup_invalid"):
        restore_campaigns(registry, other.session.session_id, backup)


def test_lost_local_lock_rolls_back(keep, monkeypatch):
    registry, session, doc = keep
    sid = session.session_id
    first = create_run(registry, sid, start(doc))
    read = registry._read_lock
    calls = []
    def lose_lock(path):
        calls.append(path)
        return read(path) if len(calls) == 1 else {}
    with monkeypatch.context() as patch:
        patch.setattr(registry, "_read_lock", lose_lock)
        with pytest.raises(CampaignError, match="owner_mismatch"):
            submit_decision(registry, sid, first.run.id, choose(first, "approach"))
    assert resume_run(registry, sid, first.run.id) == first


@pytest.mark.skipif(not os.getenv("STT_TEST_POSTGRES_URL"), reason="Disposable PostgreSQL required")
def test_migration_transfers_only_same_project_and_rejects_lost_lease(keep, tmp_path):
    from services.runtime.stt_runtime.project_session.remote_ownership import lease_for
    from services.runtime.stt_runtime.project_session.errors import ProjectSessionError

    local, session, doc = keep
    path = Path(session.project_path)
    first = create_run(local, session.session_id, start(doc))
    local.close_all()
    with disposable_database() as url:
        profiles = StorageProfileRegistry([_profile(url)])
        registry = ProjectSessionRegistry(profiles)
        try:
            state = registry.open(path).session
            registry.migrate_storage(state.session_id, expected_revision=state.saved_revision,
                                     target_mode="postgresql", target_profile_id="scale-test")
            registry.close_all()
            (path / "campaigns.sqlite").rename(tmp_path / "offline.sqlite")
            state = registry.open(path).session
            sid = state.session_id
            assert resume_run(registry, sid, first.run.id) == first
            second = submit_decision(registry, sid, first.run.id, choose(first, "approach"))
            backup_campaigns(registry, sid, tmp_path / "remote-backup.sqlite")
            lease = lease_for(registry._require_session(sid).session_factory)
            with pytest.MonkeyPatch.context() as patch:
                patch.setattr(lease.lost, "is_set", lambda: True)
                with pytest.raises(ProjectSessionError):
                    submit_decision(registry, sid, first.run.id, choose(second, "search"))
            registry.migrate_storage(sid, expected_revision=state.saved_revision,
                                     target_mode="local_sqlite", target_profile_id=None)
            registry.close_all()
            reopened = registry.open(path)
            assert resume_run(registry, reopened.session.session_id, first.run.id) == second
        finally:
            registry.close_all()


def test_blocked_virtual_roll_survives_restart_without_a_second_draw(keep, monkeypatch):
    from services.runtime.stt_runtime.playback import check_run
    from services.runtime.stt_runtime.project_session.rule_commands import edit_rule_binding
    from services.runtime.stt_runtime.schemas.rule_bindings import RuleBinding
    from services.runtime.stt_runtime.tabletop.dice import roll

    registry, session, _ = keep
    sid = session.session_id
    gate = RuleBinding(id="closed", flow_id="keep", kind="Condition",
                       owner=dict(owner_kind="node_entry", owner_id="bridge"),
                       local_rule=dict(version=1, kind="Condition", expression="flags.closed", clause_ids=["closed"]))
    edit_rule_binding(registry, sid, project_id=session.project_id, revision=0, binding=gate)
    saved = registry.save(sid, expected_revision=session.saved_revision, reason="manual")
    first = create_run(registry, sid, start(saved.document))
    key = first.run.id
    step = submit_decision(registry, sid, key, choose(first, "approach"))
    manual = choose(step, "persuade", 11)
    virtual = manual.model_copy(update={"check": manual.check.model_copy(update={"source": "virtual", "faces": None})})
    draws = []
    def sample(request):
        draws.append(request)
        return roll(request, lambda low, high: 11)
    monkeypatch.setattr(check_run, "roll", sample)
    blocked = submit_decision(registry, sid, key, virtual)
    assert blocked.cursor.pending_check.outcome.success
    assert blocked.run.state == step.run.state
    registry.close_all()
    sid = registry.open(Path(session.project_path)).session.session_id
    assert resume_run(registry, sid, key) == blocked
    assert submit_decision(registry, sid, key, virtual) == blocked
    with pytest.raises(CampaignError, match="pending_check"):
        submit_decision(registry, sid, key, choose(blocked, "search"))
    # A pending result is reversible even though it never added a traversal step.
    restored = correct_run(registry, sid, key, Correct(command_id=uuid4(), action="undo",
                           session_id=virtual.session_id, expected_revision=blocked.revision))
    assert restored.cursor == step.cursor
    replayed = correct_run(registry, sid, key, Correct(command_id=uuid4(), action="redo",
                           session_id=virtual.session_id, expected_revision=restored.revision))
    assert replayed.cursor == blocked.cursor
    assert len(draws) == 1


def test_private_progress_never_reaches_export_projection(keep):
    from services.runtime.stt_runtime.export.projection import ExportProjectionService
    from services.runtime.stt_runtime.schemas.export import ExportOptionsV1

    registry, session, doc = keep
    sid = session.session_id
    def export():
        options = ExportOptionsV1(format="json", scope="whole_project", engine_tag_target="generic")
        current = registry.inspect(sid).document
        return ExportProjectionService().build(current, options).projection.model_dump_json()

    before = export()
    first = create_run(registry, sid, start(doc))
    submit_decision(registry, sid, first.run.id, choose(first, "approach"))
    assert export() == before
    assert str(first.run.id) not in before and str(first.run.party.id) not in before


def test_corrupt_backup_fails_without_partial_publication(keep, tmp_path):
    import sqlite3

    registry, session, doc = keep
    sid = session.session_id
    first = create_run(registry, sid, start(doc))
    backup = tmp_path / "private.sqlite"
    backup_campaigns(registry, sid, backup)
    with sqlite3.connect(backup) as db:
        db.execute("DELETE FROM project_campaign_records WHERE id LIKE 'request:%'")
    registry.close_all()
    path = Path(session.project_path)
    (path / "campaigns.sqlite").rename(tmp_path / "original.sqlite")
    sid = registry.open(path).session.session_id
    with pytest.raises(CampaignError, match="backup_corrupt"):
        restore_campaigns(registry, sid, backup)
    with pytest.raises(CampaignError, match="not_found"):
        resume_run(registry, sid, first.run.id)
