"""An actor is a canonical Character plus sparse overrides in the same history entry."""

from fastapi.testclient import TestClient
import pytest

from services.runtime.stt_runtime.app import create_app
from services.runtime.stt_runtime.schemas.resources import NodeUpdate
from services.runtime.stt_runtime.tabletop.actors import scores
from services.runtime.stt_runtime.tabletop.exchange import builtin_profiles
from services.runtime.tests.test_project_tabletop import sample


def test_equipment_metadata_is_optional_and_validated_even_when_clearing_a_rule():
    def item(kind="Item", **values):
        return NodeUpdate(project_id="p", type=kind, title="Signet",
                          metadata={"stt_item": values, "narrative_rule": None})

    details = dict(weight=0.25, value=0, rarity="Rare", properties="Silver")
    assert item(**details).metadata["stt_item"] == details
    for invalid in [dict(weight=-1), dict(value=True), dict(weight=float("inf")), dict(rarity="x"*81),
                    dict(equipped=True), dict(kind="Character", value=1)]:
        with pytest.raises(ValueError):
            item(**invalid)


def test_independent_actors_and_temporary_resources():
    system = builtin_profiles()[1]
    hero = scores(system, {"cha": 18}, {"hp": 2})
    assert hero["persuasion"]["value"] == 6 and hero["hp"]["value"] == 2
    assert scores(system, {"cha": 8})["persuasion"]["value"] == 1
    assert scores(system, {})["hp"]["value"] == 10
    assert scores(system, {"maxhp": 4})["hp"]["error"] == "gameSystem.bounds"
    with pytest.raises(ValueError):
        scores(system, {"persuasion": 3})
    with pytest.raises(ValueError):
        scores(system, {}, {"cha": 3})


def test_project_sheet_history_storage_and_cap_resolution(tmp_path):
    path = str(tmp_path / "Party.narrative")
    with TestClient(create_app()) as api:
        created = api.post("/api/project-sessions/create", json={
            "path": path, "name": "Party", "settings": {"project_mode": "tabletop"},
            "tabletop": sample().model_dump(mode="json", exclude_unset=True)}).json()
        sid = created["session"]["session_id"]
        url = "/api/project-sessions/" + sid
        headers = {"X-Project-Session-Id": sid}
        rules = created["document"]["project_metadata"]["stt_tabletop"]
        node = dict(project_id=created["session"]["project_id"], type="Character", title="Hero", body="Biography")
        key = api.post("/api/nodes", headers=headers, json=node).json()["id"]
        edit = dict(revision_id=rules["system"]["revision_id"], sheet=dict(level=3, overrides={"cha": 18}))
        def update(actor):
            return api.put("/api/nodes/" + key, headers=headers, json={**node, "actor": actor})

        assert update(dict(edit, revision_id="old")).status_code == 409
        assert update(dict(edit, sheet={"overrides": {"cha": 40}})).status_code == 409
        assert update(edit).status_code == 200
        def snapshot():
            return api.get(url).json()["document"]

        assert snapshot()["project_metadata"]["stt_actors"][key]["level"] == 3
        assert "stt_actors" not in api.post(url + "/history/undo", json={
            "expected_history_revision": 2}).json()["project"]["document"]["project_metadata"]
        api.post(url + "/history/redo", json={"expected_history_revision": 3}).raise_for_status()
        next(d for d in rules["system"]["definitions"] if d["id"] == "cha")["maximum"] = 16
        choices = {"decisions": {"cha": "incoming"}}
        def review():
            return api.post(url + "/rules-preview", json={"draft": rules, **choices}).json()

        blocked = review()
        assert blocked["fingerprint"] is None and blocked["actors"][0]["id"] == key
        assert snapshot()["project_metadata"]["stt_actors"][key]["overrides"] == {"cha": 18}
        # Restoring inheritance is an explicit choice, distinct from a numeric replacement.
        choices["actor_values"] = {key: {"cha": None}}
        inherited = review()
        assert inherited["fingerprint"]
        assert next(row for row in inherited["actors"][0]["rows"] if row["id"] == "cha")["result"] == next(
            field["default"] for field in rules["system"]["definitions"] if field["id"] == "cha")
        choices["actor_values"] = {key: {"cha": 15}}
        fixed = review()
        assert fixed["fingerprint"] and fixed["fingerprint"] != inherited["fingerprint"]
        api.put(url + "/settings", json={
            "name": "Party", "description": "", "settings": created["document"]["manifest"]["settings"],
            "tabletop": rules, "migration": {**choices, "fingerprint": fixed["fingerprint"]},
            "expected_history_revision": 4}).raise_for_status()
        assert snapshot()["project_metadata"]["stt_actors"][key]["overrides"] == {"cha": 15}
        api.post(url + "/history/undo", json={"expected_history_revision": 5}).raise_for_status()
        assert snapshot()["project_metadata"]["stt_actors"][key]["overrides"] == {"cha": 18}
        api.post(url + "/save", json={"expected_revision": created["session"]["saved_revision"],
                                     "reason": "manual"}).raise_for_status()
        api.post(url + "/close", json={}).raise_for_status()
        reopened = api.post("/api/project-sessions/open", json={"path": path}).json()
        assert reopened["document"]["project_metadata"]["stt_actors"][key]["overrides"] == {"cha": 18}
        assert reopened["document"]["nodes"][0]["body"] == "Biography"
        headers["X-Project-Session-Id"] = reopened["session"]["session_id"]
        api.delete("/api/nodes/" + key, headers=headers).raise_for_status()
        url = "/api/project-sessions/" + reopened["session"]["session_id"]
        assert "stt_actors" not in snapshot()["project_metadata"]
