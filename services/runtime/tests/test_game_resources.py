"""Resource proposals are bounded, explicit and independent of durable state."""

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from services.runtime.stt_runtime.api.routes.game_system import router
from services.runtime.stt_runtime.schemas.game_system import Resource
from services.runtime.stt_runtime.tabletop.resources import ResourceAction, ResourceError, propose_change
from services.runtime.tests.test_tabletop_formulas import NAME, attribute, binary, num, plan, ref

app = FastAPI()
app.include_router(router)
client = TestClient(app)
sanity = Resource.model_validate(dict(
    kind="resource", id="sanity", name=NAME, minimum=0, maximum=num(100), initial=80,
    recovery_event=dict(id="sanctuary", name=NAME),
))


@pytest.mark.parametrize("operation,amount,expected", [
    ("increase", 30, 100), ("decrease", 100, 0), ("set", 0, 0), ("increase", 0, 80),
    ("decrease", 10, 70), ("restore", None, 100),
])
def test_relative_changes_report_actual_delta(operation, amount, expected):
    result = propose_change(sanity, 80, 100, ResourceAction(operation=operation, amount=amount))
    assert (result.before, result.after, result.delta) == (80, expected, expected - 80)
    assert sanity.initial == 80


@pytest.mark.parametrize("action", [
    dict(operation="set", amount=101), dict(operation="set", amount=-1),
    dict(operation="increase", amount=-1), dict(operation="decrease"),
    dict(operation="restore", amount=1), dict(operation="recover"),
    dict(operation="recover", event_id="wrong"), dict(operation="set", amount=1, event_id="wrong"),
])
def test_reject_invalid_actions(action):
    with pytest.raises(ResourceError):
        propose_change(sanity, 80, 100, ResourceAction(**action))


def test_recovery_requires_matching_event_and_no_implicit_trigger():
    event = ResourceAction(operation="recover", event_id="sanctuary")
    assert propose_change(sanity, 70, 100, event).after == 100
    with pytest.raises(ResourceError):
        propose_change(sanity.model_copy(update={"recovery_event": None}), 70, 100, event)


def preview(intelligence, operation=None, initial=40):
    mana = dict(kind="resource", id="mana", name=NAME, minimum=0, initial=initial,
                maximum=binary("multiply", ref("int"), num(5)))
    system = plan(attribute("int", 10), mana, sanity.model_dump(mode="json"))
    response = client.post("/game-systems/resources/preview", json={
        "system": system.system.model_dump(mode="json"), "values": {"int": intelligence},
        "resource_id": "mana", "current": 42, "action": operation,
    })
    assert response.status_code == 200
    assert response.json()["sanity"]["change"] is None
    return response.json()["mana"]


def test_reduced_maximum_requires_explicit_correction():
    row = preview(6)
    assert row["maximum"] == 30
    assert row["template_maximum"] == 50
    assert row["change"] is None
    assert preview(6, dict(operation="decrease", amount=1))["error"] == "gameSystem.resourceCurrent"
    assert preview(6, dict(operation="restore"))["change"] == {"before": 42, "after": 30, "delta": -12}
    assert preview(6, dict(operation="set", amount=20))["change"]["after"] == 20
    assert preview(6, dict(operation="set", amount=31))["error"] == "gameSystem.resourceAmount"


def test_sample_cannot_hide_invalid_initial_value():
    row = preview(20, initial=60)
    assert row["template_error"] == "gameSystem.resourceInitial"
    assert row["maximum"] == 100
    assert row["template_maximum"] == 50
