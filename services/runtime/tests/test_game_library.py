"""Exercise the actual SQLite and HTTP boundary with isolated offline stores."""

import json

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from services.runtime.stt_runtime.api.routes.game_library import router
from services.runtime.stt_runtime.tabletop.library import TemplateLibrary
from services.runtime.tests.test_game_system import EXAMPLE

URL = "/game-systems/library"


def client(path):
    app = FastAPI()
    app.include_router(router)
    app.state.game_library = TemplateLibrary(path)
    return TestClient(app)


def payload():
    return dict(action="copy", system=json.loads(EXAMPLE), language="ru", bilingual=True)


def test_offline_restart_lineage_and_stale_writer(tmp_path):
    path = tmp_path / "home" / "systems.db"
    api = client(path)
    assert api.get(URL).json() == [] and not path.exists()
    assert api.post(URL, json=payload() | {"action": "revise"}).status_code == 409
    original = api.post(URL, json=payload()).json()
    system = original["system"]
    assert system["origin"] == dict(system_id="sys-7", revision_id="rev-2")
    assert system["system_id"] != "sys-7" and system["parent_revision_id"] is None
    assert system["definitions"] == payload()["system"]["definitions"]
    edit = original | dict(action="revise", system=system | {"name": {"en": "Village", "ru": "Деревня"}})
    newer = client(path).post(URL, json=edit).json()["system"]
    assert newer["parent_revision_id"] == system["revision_id"]
    assert newer["origin"] == system["origin"]
    assert api.post(URL, json=edit).status_code == 409
    reopened = client(path)
    key = system["system_id"]
    assert reopened.get(f"{URL}/{key}/{system['revision_id']}").json() == original
    assert reopened.get(f"{URL}/{key}/{newer['revision_id']}").json()["system"] == newer
    assert reopened.get(URL).json() == [dict(system_id=key, revision_id=newer["revision_id"],
                                             name=newer["name"], number=2, archived=False)]


def test_search_uses_primary_name_when_translation_is_hidden(tmp_path):
    api = client(tmp_path / "systems.db")
    data = payload() | dict(bilingual=False)
    api.post(URL, json=data)
    assert api.get(URL).json()[0]["name"] == {"en": "Город", "ru": "Город"}


def test_archive_is_not_deletion_or_a_project_link(tmp_path):
    api = client(tmp_path / "systems.db")
    original = api.post(URL, json=payload() | dict(action="create")).json()
    copy = api.post(URL, json=original | dict(action="copy")).json()
    system = original["system"]
    identity = {k: system[k] for k in ("system_id", "revision_id")}
    assert copy["system"]["origin"] == identity
    assert api.post(URL + "/archive", json=identity | dict(archived=True)).is_success
    assert api.post(URL, json=original | dict(action="revise")).status_code == 409
    assert [row["archived"] for row in api.get(URL).json()] == [False, True]
    other = copy["system"]
    assert api.get(f"{URL}/{other['system_id']}/{other['revision_id']}").json() == copy
    assert api.post(URL + "/archive", json=identity | dict(archived=False)).is_success
    assert api.post(URL, json=original | dict(action="revise")).is_success


@pytest.mark.parametrize("key", ["actors", "gm_notes", "samples", "rolls", "project"])
def test_only_definitions_enter_the_library(tmp_path, key):
    api = client(tmp_path / "systems.db")
    assert api.post(URL, json=payload() | {key: "private"}).status_code == 422
    invalid = payload()
    invalid["system"][key] = "private"
    assert api.post(URL, json=invalid).status_code == 422
    assert api.get(URL).json() == []


def test_invalid_dynamic_cap_writes_nothing(tmp_path):
    api = client(tmp_path / "systems.db")
    data = payload()
    data["system"]["definitions"].append(dict(id="mana", kind="resource", name=data["system"]["name"],
        minimum=0, initial=18, maximum=dict(kind="field", field_id="a")))
    assert api.post(URL, json=data).status_code == 422
    assert api.get(URL).json() == []
