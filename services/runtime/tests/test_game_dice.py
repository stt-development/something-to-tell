"""Cross-check actual face selection against exact independent distributions."""

from collections import Counter
from itertools import product

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from services.runtime.stt_runtime.api.routes.game_system import router
from services.runtime.stt_runtime.schemas.game_system import Dice
from services.runtime.stt_runtime.tabletop.dice import RollRequest, raw_distribution, resolve, roll

app = FastAPI()
app.include_router(router)
client = TestClient(app)
URL = "/game-systems/dice/roll"
POOL = dict(id="pool", kind="dice", name={"en": "Test", "ru": "Тест"},
            count=2, sides=6, mode="sum", manual_allowed=True)


@pytest.mark.parametrize("mode,indices,total", [
    ("sum", [0, 1], 6), ("highest", [1], 4), ("lowest", [0], 0),
])
def test_physical_roll(mode, indices, total):
    payload = dict(dice=dict(POOL, mode=mode, bonus=-2), source="manual", faces=[2, 6])
    response = client.post(URL, json=payload)
    assert response.status_code == 200
    assert response.json() == dict(dice_id="pool", source="manual", faces=[2, 6],
                                   kept_indices=indices, kept=[payload["faces"][i] for i in indices],
                                   bonus=-2, total=total)


@pytest.mark.parametrize("sides", [4, 6, 8, 10, 12, 20, 100])
def test_virtual_source_and_replay(sides):
    calls = []

    def draw(low, high):
        calls.append((low, high))
        return high

    dice = Dice(**dict(POOL, mode="highest", sides=sides, bonus=3, manual_allowed=False))
    result = roll(RollRequest(dice=dice, source="virtual"), draw)
    assert result.kept_indices == (0,)
    assert result.total == sides + 3
    assert resolve(dice, result.source, result.faces) == result
    assert calls == [(1, sides)] * 2


@pytest.mark.parametrize("faces", [None, [], [5], [2, 1, 5], [0, 2], [7, 3], [1.5, 1],
                                   [True, 1], ["1", 1], 6, "3 3"])
def test_reject_bad_manual_input(faces):
    assert client.post(URL, json=dict(dice=POOL, source="manual", faces=faces)).status_code == 422


@pytest.mark.parametrize("patch", [dict(count=0), dict(count=21), dict(sides=7),
                                    dict(manual_allowed=False), dict(bonus=2**31 - 1)])
def test_reject_invalid_configuration(patch):
    assert client.post(URL, json=dict(dice=POOL | patch, source="manual", faces=[2, 3])).status_code == 422


def test_no_seed_or_virtual_faces_and_no_implicit_draw():
    for patch in [dict(source="virtual", faces=[3, 5]), dict(source="virtual", seed=1), {}]:
        assert client.post(URL, json=dict(dice=POOL, **patch)).status_code == 422
    d100 = Dice(**dict(POOL, count=1, sides=100))
    for value in (1, 100):
        request = RollRequest(dice=d100, source="manual", faces=(value,))
        assert roll(request, lambda *_: pytest.fail("unexpected draw")).total == value


@pytest.mark.parametrize("mode", ["sum", "highest", "lowest"])
@pytest.mark.parametrize("count,sides", [(1, 20), (2, 6), (2, 20), (3, 4)])
def test_raw_distribution_matches_exhaustive_resolution(mode, count, sides):
    dice = Dice(**dict(POOL, count=count, sides=sides, mode=mode, bonus=4))
    totals = Counter(resolve(dice, "manual", faces).total - 4
                     for faces in product(range(1, sides + 1), repeat=count))
    assert raw_distribution(dice) == totals
