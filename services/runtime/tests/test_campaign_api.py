"""The GM API owns a journal independently of the author's working tree."""

from types import SimpleNamespace
from uuid import uuid4

from fastapi.testclient import TestClient

from services.runtime.stt_runtime.app import create_app
from services.runtime.stt_runtime.project_session.campaign_view import _log
from services.runtime.tests.test_campaign_identity import keep
from services.runtime.tests.test_campaign_storage import authority, start


def test_private_workspace(authority):
    registry, sid, doc = authority()
    app = create_app()
    app.state.project_sessions = registry
    client = TestClient(app)
    path = "/api/campaigns"
    assert client.get(path).status_code >= 400
    client.headers.update({"X-Project-Session-Id": sid, "X-Remote-Storage-Version": "1"})
    catalog = client.get(path).json()
    assert catalog["parties"] == [] and catalog["checksum"] == doc.checksum
    command = start(doc).model_dump(mode="json")
    run = client.post(path, json=command).json()
    assert client.post(path, json=command).json() == run
    url = path + "/" + run["id"]
    view = client.get(url).json()
    assert view["meeting"]["number"] == 1 and len(view["members"]) == 2
    assert view["art"] and "manifest" not in view
    assert client.get(url + "/art", params={"asset_id": view["art"]}).headers["content-type"].startswith("image/")
    assert client.get(url + "/art?asset_id=other").status_code == 409
    decision = dict(command_id=str(uuid4()), session_id=view["meeting"]["id"], expected_revision=0,
                    kind="transition", owner_id="approach")
    assert client.post(url + "/decisions", json=decision).json() == run
    assert client.post(url + "/decisions", json=decision).json() == run
    assert client.post(url + "/decisions", json={**decision, "command_id": str(uuid4())}).status_code == 409
    # Rebuild the runtime and project session; the party and meeting must survive both.
    registry.close_all()
    registry, sid, _ = authority()
    app = create_app()
    app.state.project_sessions = registry
    client = TestClient(app, headers={"X-Project-Session-Id": sid, "X-Remote-Storage-Version": "1"})
    assert len(client.get(url).json()["log"]) == 1
    assert len(client.get(path).json()["parties"]) == 1
    for revision, action in enumerate(("end", "begin"), 1):
        meeting = dict(action=action, command_id=str(uuid4()), expected_revision=revision, session_id=decision["session_id"])
        assert client.post(url + "/meetings", json=meeting).json() == run
    resumed = client.get(url).json()
    assert resumed["meeting"]["number"] == 2 and resumed["log"][0]["action"]
    assert registry.inspect(sid).document.checksum == doc.checksum


def test_log_uses_the_speaking_dialogue_not_a_global_option_id():
    def dialogue(key):
        option = SimpleNamespace(id="reply", text="Reply to " + key)
        return SimpleNamespace(node_id=key, document=SimpleNamespace(elements=[SimpleNamespace(options=[option])]))

    doc = SimpleNamespace(dialogues=[dialogue("guard"), dialogue("prince")], flow_transitions=[])
    event = SimpleNamespace(node_id="guard", dialogue_option_id="reply", transition_id=None,
                            timestamp=None, check_result=None)
    entries = _log(doc, {"guard": SimpleNamespace(title="Guard")}, [event])
    assert entries[0]["action"] == "Reply to guard"
