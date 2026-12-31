"""Bundled examples must work through the same public APIs as author rules."""

import json

import pytest

from services.runtime.stt_runtime.tabletop.exchange import portable_system
from services.runtime.stt_runtime.tabletop.formulas import FormulaPlan
from services.runtime.tests.test_game_checks import client, post
from services.runtime.tests.test_game_library import URL, client as library

PATH = "/game-systems/presets"


def parse(data):
    return portable_system(json.dumps(data).encode())


def test_profiles_have_independent_fields_and_shared_proficiency():
    basic, fifth = map(parse, client.get(PATH).json())
    assert basic.name.en == "Basic d20" and not {"hp", "ac"} & {d.id for d in basic.definitions}
    assert fifth.edition == "2024"
    assert all(d.name.en and d.name.ru for d in fifth.definitions)
    assert sum(d.kind == "skill" for d in fifth.definitions) == 18 + 6 + 6
    actor = FormulaPlan(fifth).preview()
    assert actor.value("hp") == actor.value("ac") == 10
    assert actor.value("mod-wis") == -1
    assert actor.value("persuasion") == actor.value("save-cha") == 4
    changed = actor.with_changes({"pb": 3})
    assert changed.value("persuasion") == changed.value("save-cha") == 5
    assert changed.value("stealth") == actor.value("stealth") == 0


@pytest.mark.parametrize("pool,dc,hits", [
    ("d20", 15, "10"), ("adv", 15, "300"), ("dis", 15, "100"),
    ("d20", 25, "0"), ("d20", 5, "20"),
])
def test_pool_odds_include_ties_without_automatic_faces(pool, dc, hits):
    system = client.get(PATH).json()[1]
    check = next(d for d in system["definitions"] if d["id"] == "check-persuasion")
    check["dice_id"] = pool
    values = {d["id"]: d["default"] for d in system["definitions"] if d["kind"] == "attribute"}
    result = post(dict(system=system, check_id=check["id"], values=values, caller=dc))
    assert result["odds"]["favorable"] == hits


def test_copy_preserves_credit_without_overwriting_builtin(tmp_path):
    system = client.get(PATH).json()[1]
    api = library(tmp_path / "systems.db")
    entry = dict(system=system, language="ru", bilingual=False)
    assert api.post(URL, json=dict(entry, action="revise")).status_code == 409
    copy = api.post(URL, json=dict(entry, action="copy")).json()["system"]
    assert copy["origin"] == dict(system_id=system["system_id"], revision_id="v1")
    export = api.get(f"{URL}/{copy['system_id']}/{copy['revision_id']}/export").json()
    assert portable_system(export.encode()).credits == parse(system).credits
    system["credits"][0]["attribution"] += " https://user:pass@example.org"
    with pytest.raises(ValueError, match="gameSystem.invalid"):
        parse(system)
