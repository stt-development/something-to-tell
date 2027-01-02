"""The test bench is stateless and uses identical rules for odds and rolls."""

from unittest.mock import patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from services.runtime.stt_runtime.api.routes.game_system import router
from services.runtime.tests.test_tabletop_formulas import NAME, attribute, num, ref

app = FastAPI()
app.include_router(router)
client = TestClient(app)
URL = "/game-systems/checks/"
D20 = dict(kind="dice", id="d", name=NAME, count=1, sides=20, manual_allowed=True, mode="sum")


def sample(dice=D20, **options):
    check = dict(kind="check", id="c", name=NAME, value=num(4), target=num(15),
                 comparison=">=", dice_id="d" if dice else None) | options
    sanity = dict(kind="resource", id="san", name=NAME, minimum=0, maximum=num(100), initial=80)
    members = [attribute("strength"), sanity, check] + ([dice] if dice else [])
    return dict(check_id="c", values={"strength": 15, "san": 80},
                system=dict(schema_version=1, semantics_version=1, system_id="test", revision_id="v1",
                            name=NAME, definitions=members))


def post(data, action="preview", status=200):
    response = client.post(URL + action, json=data)
    assert response.status_code == status, response.text
    return response.json()


@pytest.mark.parametrize("data,expected", [
    (sample(), (10, 20)),
    (sample(dict(D20, sides=100), comparison="<=", value=num(0), target=ref("san")), (80, 100)),
    (sample(dict(D20, sides=6, count=2), value=num(0), target=num(10)), (6, 36)),
    (sample(dict(D20, count=2, mode="highest")), (300, 400)),
    (sample(target=num(99)), (0, 20)),
    (sample(target="caller") | {"caller": 15}, (10, 20)),
])
def test_exact_preview_does_not_draw(data, expected):
    with patch("services.runtime.stt_runtime.api.routes.game_system.roll", side_effect=AssertionError):
        result = post(data)
    assert result["outcome"] is None
    assert result["odds"] == dict(favorable=str(expected[0]), possible=str(expected[1]))


@pytest.mark.parametrize("comparison,passed", [(">=", True), ("=", True), ("<=", True),
                                                (">", False), ("<", False)])
def test_fixed_strength_tie_has_no_roll_prompt(comparison, passed):
    data = sample(None, value=ref("strength"), comparison=comparison)
    result = post(data)
    assert result["outcome"] == dict(total=15, success=passed, overridden=False, roll=None)
    post(data | {"source": "virtual"}, "roll", 422)


def test_overrides_on_kept_face_are_local_and_match_probability():
    data = sample(dict(D20, mode="highest", count=2, bonus=1), success_faces=[2], failure_faces=[20])
    # Normally 10..20 pass: 319 pairs, minus 39 whose max is 20, plus 3 whose max is 2.
    assert post(data)["odds"]["favorable"] == "283"
    for faces, total, success in [([1, 2], 7, True), ([20, 2], 25, False), ([10, 10], 15, True)]:
        result = post(data | dict(source="manual", faces=faces), "roll")
        assert (result["total"], result["success"], result["overridden"]) == (total, success, total != 15)
    assert post(sample())["odds"]["favorable"] == "10"


def test_invalid_or_ambiguous_request_never_draws():
    with patch("services.runtime.stt_runtime.api.routes.game_system.roll", side_effect=AssertionError):
        post(sample(success_faces=[1], failure_faces=[1]), status=422)
        post(sample(dict(D20, count=2), success_faces=[1]), status=422)
        post(sample() | dict(source="virtual"), status=422)
        for data in [sample(target="caller"), sample() | {"caller": 2}, sample(value=num(2**31 - 1)),
                     sample() | {"check_id": "missing"}, sample(None, value=ref("strength")) | {"values": {}}]:
            assert post(data)["error"]
            post(data | dict(source="virtual"), "roll", 422)
        post(sample() | dict(source="manual", faces=[21]), "roll", 422)


def test_unavailable_odds_do_not_prevent_testing():
    with patch("services.runtime.stt_runtime.tabletop.checks._weights", side_effect=NotImplementedError):
        assert post(sample())["odds"] is None
        assert post(sample() | dict(source="manual", faces=[11]), "roll")["success"]
