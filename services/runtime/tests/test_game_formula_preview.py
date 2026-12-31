"""The editor preview accepts a closed arithmetic language without project state."""

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from services.runtime.stt_runtime.api.routes.game_system import router

app = FastAPI()
app.include_router(router)
client = TestClient(app)


def preview(expression, values=None, alias="ХАР"):
    response = client.post("/game-systems/formulas/preview", json={
        "expression": expression,
        "attributes": [{
            "kind": "attribute", "id": "preview0", "name": {"en": "Charisma", "ru": "Харизма"},
            "abbreviation": alias, "minimum": 0, "maximum": 20, "default": 12,
        }],
        "values": {"preview0": 9} if values is None else values,
    })
    assert response.status_code == 200
    return response.json()


@pytest.mark.parametrize("score,result", [(16, 3), (9, -1)])
def test_shared_formula_and_intermediate_steps(score, result):
    text = "floor(([ХАР] - 10) / 2)"
    reply = preview(text, {"preview0": score})
    assert reply["result"] == result
    assert reply["formula"]["operand"]["left"]["left"] == {"kind": "field", "field_id": "preview0"}
    spans = {text[s["span"]["start"]:s["span"]["end"]]: s["value"] for s in reply["steps"]}
    assert spans["[ХАР]"] == str(score)
    assert spans["[ХАР] - 10"] == str(score - 10)
    assert spans["([ХАР] - 10) / 2"] == ("3" if score == 16 else "-1/2")


def test_precedence_escaping_and_functions():
    assert preview(" min(-1, ceil(max(-4, -5) / 3)) + 2 * 3 ")["result"] == 5
    assert preview("[A]]B]", alias="A]B")["result"] == 9
    assert preview("-2147483648")["result"] == -(2**31)


@pytest.mark.parametrize("text,code,token", [
    ("1 / ([ХАР] - 9)", "divisionByZero", "[ХАР] - 9"),
    ("[ХАР] / 2", "roundingRequired", "[ХАР] / 2"),
    ("5 + [unknown]", "reference", "[unknown]"),
    ("[ХАР] + 2147483648", "overflow", "2147483648"),
])
def test_failure_range(text, code, token):
    reply = preview(text)
    assert reply["error"] == "gameSystem." + code
    assert text[reply["span"]["start"]:reply["span"]["end"]] == token
    assert reply["result"] is None


def test_missing_example_is_not_the_attribute_default():
    reply = preview("[ХАР]", {})
    assert reply["error"] == "gameSystem.missingInput"
    assert reply["span"] == {"start": 0, "end": 5}


@pytest.mark.parametrize("source", ["", "floor(", "min(1)", "max(1,2,3)", "1.5", "1 // 2",
                                     "1 ** 2", "a.b", "random()", "print(2)", "1; 2", "1 + True"])
def test_unrecognized_input_never_gets_a_default(source):
    reply = preview(source)
    assert reply["error"] == "gameSystem.syntax"
    assert reply["formula"] is None


def test_depth_and_size_rejected_before_execution():
    assert preview("-" * 32 + "1")["error"] == "gameSystem.limit"
    assert preview("1" * 200)["error"] == "gameSystem.overflow"
