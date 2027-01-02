"""Private detours change navigation, never the authored copy or past dice."""

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from services.runtime.stt_runtime.app import create_app
from services.runtime.stt_runtime.playback.campaign import advance, first_step
from services.runtime.stt_runtime.playback.improvisation import ImprovCommand, propose
from services.runtime.stt_runtime.project_session.campaign_commands import (
    create_run, improvise, private_notes, resume_run, submit_decision,
)
from services.runtime.stt_runtime.project_session.campaign_store import transaction
from services.runtime.stt_runtime.project_session.campaign_view import workspace
from services.runtime.stt_runtime.tabletop.campaign import CampaignError, start_run
from services.runtime.tests.test_campaign_identity import keep
from services.runtime.tests.test_campaign_progress import choose, with_call
from services.runtime.tests.test_campaign_storage import authority, start


def cmd(current, action, target=None, text="A secret passage"):
    return ImprovCommand(command_id=uuid4(), session_id=current.run.sessions[-1].id,
                         expected_revision=current.revision, action=action, target=target,
                         text=None if action == "return" else text)


def test_detour_resume_preserves_rewards(authority):
    registry, sid, doc = authority()
    first = create_run(registry, sid, start(doc))
    key = first.run.id
    oath = submit_decision(registry, sid, key, choose(first, "approach"))
    jump = cmd(oath, "jump", "vault")
    review = improvise(registry, sid, key, jump, preview=True)
    assert review.effects and review.skipped and resume_run(registry, sid, key) == oath
    vault = improvise(registry, sid, key, jump, preview=False)
    assert vault.cursor.current_node_id == "vault"
    assert improvise(registry, sid, key, jump, preview=False) == vault
    secret = "Only the GM knows this."
    note = cmd(vault, "note", text=secret)
    saved = improvise(registry, sid, key, note, preview=False)
    assert saved.cursor == vault.cursor
    registry.close_all()
    registry, sid, reopened = authority()
    assert reopened == doc
    assert private_notes(registry, sid, key)[0].text == secret
    back = improvise(registry, sid, key, cmd(saved, "return"), preview=False)
    assert back.cursor.current_node_id == "oath" and back.run.detour_revision is None
    assert back.run.state.item_holders["stone"].node_id == "lyra"
    assert back.cursor.trace == oath.cursor.trace
    assert len(workspace(registry, sid, key)["log"]) == 3
    with pytest.raises(CampaignError, match="stale"):
        improvise(registry, sid, key, cmd(oath, "action"), preview=False)


def test_skip_blocked_only_and_keep_custody_guards(keep):
    registry, session, doc = keep
    first = create_run(registry, session.session_id, start(doc))
    oath = advance(doc, first, choose(first, "approach"))
    shield = advance(doc, oath, choose(oath, "search"))
    handoff = advance(doc, shield, choose(shield, "give"))
    with pytest.raises(ValidationError):
        cmd(handoff, "override", "retry", "  ")
    with pytest.raises(CampaignError):
        propose(doc, handoff, cmd(handoff, "override", "salute"))
    with pytest.raises(CampaignError):
        propose(doc, handoff, cmd(handoff, "jump", "lyra"))
    forced, event = propose(doc, handoff, cmd(handoff, "override", "retry"))
    assert event.skipped and forced.cursor.current_node_id == "bridge"
    assert forced.run.state.item_holders["ring"].node_id == "torren"
    assert handoff.cursor.current_node_id == "handoff"


def test_named_exit_and_detour_return(keep):
    doc = with_call(keep[2])
    first = first_step(doc, start_run(doc, start(doc).party, "keep"))
    inside = advance(doc, first, choose(first, "call"))
    jumped, review = propose(doc, inside, cmd(inside, "jump", "trap"))
    assert review.frames_before == ["Side"] and review.frames_after == []
    assert jumped.cursor.current_node_id == "bridge"
    back, event = propose(doc, jumped, cmd(jumped, "return"), inside)
    assert back.cursor.current_node_id == "crypt" and event.frames_after == ["Side"]


def test_private_text_is_not_in_workspace_receipts_export_or_logs(keep, caplog):
    from services.runtime.stt_runtime.export.projection import ExportProjectionService
    from services.runtime.stt_runtime.schemas.export import ExportOptionsV1

    registry, session, doc = keep
    sid = session.session_id
    first = create_run(registry, sid, start(doc))
    key = first.run.id
    app = create_app()
    app.state.project_sessions = registry
    client = TestClient(app, headers={"X-Project-Session-Id":sid})
    url = f"/api/campaigns/{key}"
    secret = "private-" + uuid4().hex
    payload = cmd(first, "note", text=secret).model_dump(mode="json")
    for route in ["/improvise/preview", "/improvise", "/improvise"]:
        response = client.post(url + route, json=payload)
        assert response.status_code == (409 if route.endswith("preview") else 200)
        assert secret not in response.text
    result = client.get(url + "/notes")
    assert result.headers["cache-control"] == "private, no-store"
    assert [row["text"] for row in result.json()] == [secret]
    assert secret not in client.get(url).text and secret not in caplog.text
    with transaction(registry, sid) as (_, journal):
        assert all(secret.encode() not in journal.get(k) for k in journal.keys() if not k.startswith("note:"))
    options = ExportOptionsV1(format="json",scope="whole_project",engine_tag_target="generic")
    document = registry.inspect(sid).document
    assert document == doc and secret not in ExportProjectionService().build(document, options).projection.model_dump_json()
