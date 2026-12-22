"""Preview identifies authored steps, not generated Playback markers."""

from services.runtime.tests.test_playback_api import _definition, client
from services.runtime.tests.test_narrative_rules import STEP


def test_preview_is_atomic_repeatable_and_does_not_create_session(client):
    definition = _definition(transitions=[]).model_dump(mode="json")
    definition["canonical_nodes"].append({
        "id": "key", "project_id": definition["project_id"], "type": "Item", "title": "Key",
    })
    transfer = {**STEP, "id": "take", "operation": "transfer_item", "payload": {
        "item_node_id": "key", "from_holder": {"kind": "player"}, "to_holder": {"kind": "unowned"}}}
    rule = {"version": 1, "kind": "Consequence", "steps": [STEP, transfer]}
    path = "/api/playback/consequences/preview"
    body = {"definition": definition, "rule": rule}
    assert client.post(path, json=body).json() == {
        "changes": [], "problems": [{"step_id": "take", "code": "stale_item_holder"}]}
    definition["initial_state"]["inventory_node_ids"] = ["key"]
    result = client.post(path, json=body).json()
    assert result == client.post(path, json=body).json()
    assert result["problems"] == []
    assert [c["authored_effect_id"] for c in result["changes"]] == ["unlock", "take"]
    assert result["changes"][0]["after"] is True
    rule["steps"].append(STEP)
    assert client.post(path, json=body).status_code == 422
