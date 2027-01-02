"""Skill totals share formula resolution with checks and report each independent result."""

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest
from pydantic_core import PydanticCustomError

from services.runtime.stt_runtime.api.routes.game_system import router
from services.runtime.tests.test_tabletop_formulas import NAME, attribute, calc, modifier, num, plan, ref

app = FastAPI()
app.include_router(router)
client = TestClient(app)


def skill(enabled=True):
    return dict(calc("persuade", ref("mod"), "skill"), default_check_id="gate", bonuses=[
        dict(id="training", name=NAME, amount=2, enabled=enabled),
        dict(id="gear", name=NAME, amount=-1, enabled=False),
    ])


def rules(item):
    return plan(attribute("cha"), attribute("agi", 8), modifier(), item,
                calc("sneak", ref("agi"), "skill"),
                dict(kind="check", id="gate", name=NAME, value=ref("persuade"),
                     comparison=">=", target="caller"))


@pytest.mark.parametrize("enabled,total", [(True, 4), (False, 2)])
def test_check_reads_the_same_skill_total_without_double_counting(enabled, total):
    actor = rules(skill(enabled)).preview()
    assert actor.skill_score("persuade") == (2, total)
    assert actor.value("gate") == total
    assert actor.value("sneak") == 8


def test_each_bonus_is_independent_and_signed():
    item = skill(False)
    item["bonuses"][1]["enabled"] = True
    assert rules(item).preview().skill_score("persuade") == (2, 1)


def test_missing_base_or_check_identifies_the_skill():
    for item in (dict(skill(), formula=ref("gone")), dict(skill(), default_check_id="gone")):
        with pytest.raises(PydanticCustomError) as failure:
            rules(item)
        assert failure.value.context["path"] == "persuade -> gone"
    with pytest.raises(PydanticCustomError, match="persuade"):
        rules(dict(skill(), default_check_id="agi"))


def test_duplicate_bonus_and_invalid_amount_are_rejected():
    item = skill()
    item["bonuses"][1]["id"] = "training"
    with pytest.raises(PydanticCustomError) as failure:
        rules(item)
    assert failure.value.type == "gameSystem.duplicateId"
    with pytest.raises(PydanticCustomError):
        rules(dict(skill(), bonuses=[dict(id="x", name=NAME, amount=True, enabled=True)]))


def test_preview_isolates_input_and_overflow_errors():
    for expression, values, failure in [
        (num(2**31 - 1), {"agi": 6}, "overflow"),
        (ref("mod"), {"agi": 6}, "missingInput"),
        (ref("mod"), {"agi": 6, "cha": 14}, None),
    ]:
        system = rules(dict(skill(), formula=expression)).system
        response = client.post("/game-systems/skills/preview", json={
            "system": system.model_dump(mode="json"), "values": values,
        })
        assert response.status_code == 200
        scores = response.json()
        assert scores["sneak"]["total"] == 6
        if failure:
            assert scores["persuade"]["error"] == "gameSystem." + failure
        else:
            assert scores["persuade"] == {"base": 2, "total": 4, "error": None}
