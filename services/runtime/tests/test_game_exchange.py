"""Rules travel as data, not library state or sample results."""

import json

import pytest

from services.runtime.stt_runtime.schemas.game_system import MAX_BYTES, parse_game_system
from services.runtime.stt_runtime.tabletop.checks import Trial
from services.runtime.stt_runtime.tabletop.formulas import FormulaPlan
from services.runtime.tests.test_game_checks import D20, post
from services.runtime.tests.test_game_library import URL, client, payload
from services.runtime.tests.test_game_system import CASES, EXAMPLE


def preview(api, content):
    return api.post(URL + "/preview", content=content, headers={"Content-Type": "application/octet-stream"})


def export(api, system):
    return api.get(f"{URL}/{system['system_id']}/{system['revision_id']}/export")


def odds(raw):
    system = parse_game_system(raw)
    actor = FormulaPlan(system).preview()
    check = system.definitions[3]
    return Trial.prepare(actor, check, system.definitions[2], 25).odds()


def dark_city():
    """The same resource-only rules for library exchange and live story tests."""
    sanity = dict(kind="resource", id="san", name=dict(en="Sanity", ru="Рассудок"),
                  minimum=0, maximum=dict(kind="constant", value=100), initial=80)
    dice = dict(D20, sides=100, name=dict(en="Percentile", ru="Процентный"))
    check = dict(kind="check", id="book", name=dict(en="Read the book", ru="Прочесть книгу"),
                 dice_id="d", comparison="<=", value=dict(kind="constant", value=0),
                 target=dict(kind="field", field_id="san"))
    return dict(schema_version=1, semantics_version=1, system_id="city", revision_id="v1",
                  name=dict(en="Dark City", ru="Тёмный город"), definitions=[sanity, dice, check])


def test_dark_city_in_a_clean_profile(tmp_path):
    """A resource-only system keeps its live target, not a frozen threshold or a sample roll."""
    source, target = client(tmp_path / "source"), client(tmp_path / "target")
    system = dark_city()
    saved = source.post(URL, json=dict(action="create", language="en", bilingual=False, system=system))
    saved.raise_for_status()
    content = export(source, saved.json()["system"]).json().encode()
    # Use in project does not require adding a template to the recipient's library.
    rules = preview(target, content).json()["system"]
    for current, face, expected in [(80, 80, True), (80, 81, False), (70, 80, False)]:
        result = post(dict(system=rules, check_id="book", values={"san": current},
                           source="manual", faces=[face]), "roll")
        assert result["success"] is expected
    assert rules["definitions"][0]["initial"] == 80
    assert not (tmp_path / "target").exists()


def test_offline_round_trip_and_collision_review(tmp_path):
    source, target = client(tmp_path / "source"), client(tmp_path / "target")
    data = payload()
    data["system"]["credits"] = [dict(title="Source", version="1", creator="Author",
        source="https://example.org/rules", license="CC BY", changes="Edited", attribution="Author")]
    original = source.post(URL, json=data).json()["system"]
    content = export(source, original).json().encode()
    assert json.loads(content) == original
    assert preview(source, content).json()["version"] == "same"
    review = preview(target, content).json()
    assert review == {"system": original, "same_name": False, "version": None}
    assert not (tmp_path / "target").exists()  # cancelling here writes nothing
    imported = target.post(URL, json=dict(action="copy", language="ru", bilingual=True,
                                          system=review["system"])).json()["system"]
    assert imported["origin"] == {key: original[key] for key in ("system_id", "revision_id")}
    assert imported["system_id"] != original["system_id"]
    assert imported["revision_id"] != original["revision_id"]
    assert imported["credits"] == original["credits"]
    assert odds(content) == odds(export(target, imported).json().encode())
    assert preview(target, content).json()["same_name"]
    assert preview(target, content).json()["version"] == "same"
    changed = original | dict(revision_id="changed", name=dict(en="Changed", ru="Версия"))
    other = preview(target, json.dumps(changed).encode()).json()
    assert other["version"] == "different" and not other["same_name"]
    assert len(target.get(URL).json()) == 1


@pytest.mark.parametrize("path,value,code", CASES)
def test_shared_format_errors_before_review(tmp_path, path, value, code):
    document = json.loads(EXAMPLE)
    *fields, key = path.split(".")
    cursor = document
    for field in fields:
        cursor = cursor[int(field) if field.isdigit() else field]
    cursor[key] = value
    response = preview(client(tmp_path / "target"), json.dumps(document).encode())
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == code
    assert not (tmp_path / "target").exists()


@pytest.mark.parametrize("content", [
    b"\xff", b"{", b"[]", b"PK\x03\x04", b"[" * 2000, EXAMPLE.replace(b'"City"', b'"City","en":"Other"'),
    EXAMPLE.replace(b'"City"', b'"/etc/example"'), EXAMPLE.replace(b'"City"', b'"C:/rules"'),
    EXAMPLE.replace(b'"City"', b'"https://user:pass@example.org/"'),
    *[json.dumps(json.loads(EXAMPLE) | {key: "private"}).encode()
      for key in ("project_id", "actor", "campaign", "credentials", "files", "url")],
])
def test_bad_files_are_rejected_without_writes(tmp_path, content):
    assert preview(client(tmp_path / "bad"), content).status_code == 422
    assert not (tmp_path / "bad").exists()


def test_size_and_formula_failure_before_summary(tmp_path):
    api = client(tmp_path / "bad")
    assert preview(api, EXAMPLE.ljust(MAX_BYTES, b" ")).is_success
    assert preview(api, EXAMPLE.ljust(MAX_BYTES + 1, b" ")).status_code == 413
    system = json.loads(EXAMPLE)
    system["definitions"][1]["formula"] = dict(kind="binary", op="divide",
        left=dict(kind="constant", value=1), right=dict(kind="constant", value=0))
    assert preview(api, json.dumps(system).encode()).json()["detail"]["code"] == "gameSystem.divisionByZero"
    assert not (tmp_path / "bad").exists()
