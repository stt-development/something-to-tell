"""Run identity and restoration use the same adventure and artwork as the playable walkthrough."""

import os
from pathlib import Path
from uuid import uuid4

import pytest
from pydantic import ValidationError

from services.runtime.stt_runtime.api.crud import update_node
from services.runtime.stt_runtime.images.storage import LocalOriginals
from services.runtime.stt_runtime.project_fixture import import_project_fixture
from services.runtime.stt_runtime.project_session.campaign import prepare_campaign, recover_adventure
from services.runtime.stt_runtime.project_session.service import ProjectSessionRegistry
from services.runtime.stt_runtime.schemas.project_document import create_project_document
from services.runtime.stt_runtime.schemas.resources import NodeUpdate
from services.runtime.stt_runtime.tabletop.campaign import CampaignError, CampaignRun, Party, start_run


@pytest.fixture
def keep(tmp_path, request):
    source = Path(__file__).parents[3] / "fixtures/projects/the-sunken-keep.v1.json"
    path = tmp_path / "Keep.narrative"
    # Command tests start from an empty catalog; integration tests use both sample parties.
    import_project_fixture(source, path, include_parties=getattr(request, 'param', False))
    registry = ProjectSessionRegistry()
    try:
        opened = registry.open(path)
        yield registry, opened.session, opened.document
    finally:
        registry.close_all()


def prepare(keep, media):
    registry, session, doc = keep

    def retain(source, content, data):
        media[source, content.sha256] = data

    return prepare_campaign(registry, session.session_id, expected_checksum=doc.checksum, flow_id="keep",
                            party=Party.create(name="Friday", members=("lyra", "torren")), retain=retain)


def restore(run, snapshot, media, **changes):
    args = dict(project_id="the-sunken-keep", run_id=run.id,
                read=lambda source, content: media.get((source, content.sha256)))
    return recover_adventure(run, snapshot, **(args | changes))


def test_same_adventure_independent_parties_and_numbered_meetings(keep):
    registry, session, doc = keep
    media = {}
    a, pin = prepare(keep, media)
    b, second = prepare(keep, media)
    assert a.source == b.source and pin == second and len(media) == 1
    assert a.id != b.id and a.party.id != b.party.id
    assert a.sessions[0].id != b.sessions[0].id
    assert a.counters["torren"]["hp"] == 12 and a.counters["edric"]["hp"] == 18
    assert "edric" not in a.party.members
    assert "persuasion" not in a.counters["lyra"]
    # Simulate accepted changes; action journaling is a separate transaction boundary.
    a.counters["torren"]["hp"] = 4
    a.state.item_holders["stone"] = a.state.item_holders["stone"].model_copy(
        update={"kind": "character", "node_id": "lyra"})
    resumed = CampaignRun.model_validate_json(a.model_dump_json()).begin_session()
    assert resumed == a
    following = resumed.end_session(a.sessions[0].id).begin_session()
    assert [s.number for s in following.sessions] == [1, 2]
    assert following.sessions[0].ended and not following.sessions[1].ended
    assert following.id == a.id and following.party == a.party
    assert following.counters["torren"]["hp"] == 4 and following.state.item_holders["stone"].node_id == "lyra"
    with pytest.raises(CampaignError, match="inactive"):
        following.end_session(a.sessions[0].id)
    assert b.counters["torren"]["hp"] == 12 and b.state.item_holders["stone"].node_id == "ruins"
    assert registry.inspect(session.session_id).document == doc
    assert restore(following, pin, media) == doc


def test_new_party_requires_current_save_but_old_party_keeps_its_snapshot(keep):
    registry, session, doc = keep
    media = {}
    a, pin = prepare(keep, media)
    sid = session.session_id
    with registry.authoring_unit_of_work(sid, command_kind="update_node", label_key="history.command.updateNode",
                                         expected_history_revision=0) as uow:
        update_node(uow, "bridge", NodeUpdate(project_id=session.project_id, type="Event", title="A new bridge"))
    with pytest.raises(CampaignError, match="revision_stale"):
        prepare(keep, media)
    with pytest.raises(CampaignError, match="save_required"):
        prepare((registry, session, registry.inspect(sid).document), media)
    registry.save(sid, expected_revision=session.saved_revision, reason="manual")
    updated = registry.inspect(sid).document
    b, new_pin = prepare((registry, session, updated), media)
    assert b.source != a.source
    registry.close(sid)
    assert restore(a, pin, media) == doc and restore(b, new_pin, media) == updated
    with pytest.raises(CampaignError, match="revision_mismatch"):
        restore(a, new_pin, media)


def test_pins_fail_closed_without_silent_substitution(keep):
    _, session, doc = keep
    media = {}
    run, pin = prepare(keep, media)
    with pytest.raises(CampaignError, match="owner_mismatch"):
        restore(run, pin, media, run_id=uuid4())
    with pytest.raises(CampaignError, match="owner_mismatch"):
        restore(run, pin, media, project_id="other")
    with pytest.raises(CampaignError, match="snapshot_unreadable"):
        restore(run, pin[:-5], media)
    newer = run.source.model_copy(update={"semantics_version": 2})
    with pytest.raises(CampaignError, match="unsupported_semantics"):
        restore(run.model_copy(update={"source": newer}), pin, media)
    changed = doc.model_dump()
    changed["project_metadata"]["stt_tabletop"]["system"]["revision_id"] = "v2"
    with pytest.raises(CampaignError, match="revision_mismatch"):
        restore(run, create_project_document(**changed).model_dump_json().encode(), media)
    # Removing a template original never destroys the party's retained copy.
    LocalOriginals(Path(session.project_path), session.project_id).collect(set())
    with pytest.raises(CampaignError, match="media_unavailable"):
        prepare(keep, {})
    assert restore(run, pin, media) == doc
    for damaged in ({}, dict.fromkeys(media, b"wrong bytes")):
        with pytest.raises(CampaignError, match="media_unavailable"):
            restore(run, pin, damaged)


def test_narrative_control_has_no_campaign(tmp_path):
    registry = ProjectSessionRegistry()
    try:
        project = registry.create(tmp_path / "Story.narrative", "Story")
        with pytest.raises(CampaignError, match="tabletop_required"):
            start_run(project.document, Party.create("Friday", ("lyra",)), "keep")
    finally:
        registry.close_all()


def test_invalid_rosters_entries_and_session_order(keep):
    _, _, doc = keep
    with pytest.raises(ValidationError):
        Party.create(name="A", members=("lyra", "lyra"))
    with pytest.raises(CampaignError, match="unknown_member"):
        start_run(doc, Party.create(name="A", members=("stone",)), "keep")
    party = Party.create(name="A", members=("lyra",))
    with pytest.raises(CampaignError, match="entry_required"):
        start_run(doc, party, "other")
    run = start_run(doc, party, "keep")
    with pytest.raises(ValidationError, match="session_order"):
        CampaignRun.model_validate(run.model_dump() | {"sessions": [run.sessions[0], run.sessions[0]]})


def test_restore_never_replaces_ids_or_resets_counters(keep):
    media = {}
    run, pin = prepare(keep, media)
    for record in ((), ("party",), ("sessions", 0)):
        raw = run.model_dump()
        owner = raw
        for key in record:
            owner = owner[key]
        del owner["id"]
        with pytest.raises(ValidationError):
            CampaignRun.model_validate(raw)
    run.counters["torren"]["hp"] = 100
    with pytest.raises(CampaignError, match="invalid_counters"):
        restore(run, pin, media)
    del run.counters["torren"]
    with pytest.raises(CampaignError, match="invalid_counters"):
        restore(run, pin, media)


@pytest.mark.skipif(not os.getenv("STT_TEST_POSTGRES_URL"), reason="Disposable PostgreSQL required")
def test_pin_remote_adventure_without_local_media(keep):
    from services.runtime.scripts.benchmark_storage import disposable_database, _profile
    from services.runtime.stt_runtime.storage_profiles import StorageProfileRegistry

    local, session, _ = keep
    path = Path(session.project_path)
    local.close_all()
    with disposable_database() as url:
        registry = ProjectSessionRegistry(StorageProfileRegistry([_profile(url)]))
        try:
            state = registry.open(path).session
            registry.migrate_storage(state.session_id, expected_revision=state.saved_revision,
                                     target_mode="postgresql", target_profile_id="scale-test")
            registry.close_all()
            LocalOriginals(path, session.project_id).collect(set())
            remote = registry.open(path)
            media = {}
            run, pin = prepare((registry, remote.session, remote.document), media)
            assert len(media) == 1
            assert restore(run, pin, media) == remote.document
        finally:
            registry.close_all()
