"""Exercise runtime command, snapshot and active playback boundaries together."""

from pathlib import Path

from fastapi.testclient import TestClient

from services.runtime.stt_runtime.app import create_app
from services.runtime.tests.test_rule_bindings import ROUTE, gate
from services.runtime.tests.test_rule_plan import ACTION, setup_plan


def test_binding_and_playback_share_one_revision(gate):
    registry, state = gate
    app = create_app()
    app.state.project_sessions = registry
    source = setup_plan(gate, []).definition
    endpoint = f"/api/narrative-state/projects/{state.project_id}"
    with TestClient(app, headers={"X-Project-Session-Id": state.session_id}) as client:
        def edit(action, binding, revision):
            return client.post(endpoint + "/rules", json={
                "binding": binding.model_dump(), "revision": revision, "action": action})

        def prepare():
            result = client.post("/api/playback/prepare", json={
                "snapshot": source.flow_snapshot.model_dump(mode="json"),
                "canonical_nodes": [node.model_dump(mode="json") for node in source.canonical_nodes],
                "source_revision": "ui-hash"})
            assert result.status_code == 200 and result.json()["definition"], result.text
            return result.json()["definition"]

        old = prepare()
        assert edit("link", ROUTE, 0).status_code == 200
        assert edit("link", ACTION, 0).status_code == 409
        assert edit("link", ACTION, 1).status_code == 200
        assert len(client.get(endpoint).json()["rule_bindings"]) == 2
        path = "/api/playback/sessions"
        assert client.post(path, json={"definition": old}).status_code == 409
        definition = prepare()
        assert definition["source_revision"] == "ui-hash"
        assert client.post(path, json={"definition": definition, "draft_root": "x"}).status_code == 422
        blocked = client.post(path, json={"definition": definition})
        assert blocked.status_code == 201, blocked.text
        assert not next(c for c in blocked.json()["step"]["choices"] if c["transition_id"] == "dock-gate")["eligible"]
        payload = {"definition": definition, "initial_state": {"flags": {"permit": True}}}
        started = client.post(path, json=payload)
        assert started.status_code == 201, started.text
        session = path + "/" + started.json()["id"]
        moved = client.post(session + "/choices", json={"transition_id": "dock-gate", "source_revision": "ui-hash"})
        assert moved.json()["state"]["flags"]["open"]
        assert client.post(session + "/restart", json=payload).status_code == 200
        assert edit("detach", ROUTE, 2).status_code == 200
        assert client.post(path, json=payload).status_code == 409
        assert edit("unlink", ROUTE, 3).status_code == 409
        replacement = {"kind": "Consequence", "version": 1, "steps": [
            {"id": "test", "explanation": "Open", "operation": "set_flag", "payload": {"flag": "changed"}}]}
        command = {"binding": ACTION.model_dump(), "revision": 3, "action": "editShared", "replacement": replacement}
        assert client.post(endpoint + "/rules", json=command).status_code == 200
        assert client.post(endpoint + "/rules", json=command).status_code == 409
        doc = registry.inspect(state.session_id).document
        assert next(n for n in doc.nodes if n.id == "open").metadata["narrative_rule"] == replacement

        # Shared edits, independent guards and their stable identities survive history and disk.
        registry.undo_history(state.session_id, expected_history_revision=4)
        assert registry.inspect(state.session_id).document.checksum != doc.checksum
        registry.redo_history(state.session_id, expected_history_revision=5)
        registry.save(state.session_id, expected_revision=state.saved_revision, reason="manual")
        registry.close(state.session_id)
        reopened = registry.open(Path(state.project_path)).document
        assert reopened.project_metadata == doc.project_metadata
        assert next(n for n in reopened.nodes if n.id == "open").metadata["narrative_rule"] == replacement
