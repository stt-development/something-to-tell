"""Ruleset v1: exact deterministic math, diagnostics and per-actor invalidation."""

import json
from unittest.mock import patch

import pytest
from pydantic_core import PydanticCustomError

from services.runtime.stt_runtime.schemas.game_system import parse_game_system
from services.runtime.stt_runtime.tabletop.formulas import ActorValues, FormulaError, FormulaPlan

NAME = {"en": "City", "ru": "Город"}


def plan(*members):
    document = dict(schema_version=1, semantics_version=1, system_id="city",
                    revision_id="v1", name=NAME, definitions=members)
    return FormulaPlan(parse_game_system(json.dumps(document).encode()))


def attribute(key, default=14):
    return dict(kind="attribute", id=key, name=NAME, abbreviation=key,
                minimum=0, maximum=20, default=default)


def calc(key, expression, kind="derived"):
    return dict(kind=kind, id=key, name=NAME, formula=expression)


def ref(key):
    return dict(kind="field", field_id=key)


def num(value):
    return dict(kind="constant", value=value)


def unary(op, operand):
    return dict(kind="unary", op=op, operand=operand)


def binary(op, left, right):
    return dict(kind="binary", op=op, left=left, right=right)


def modifier():
    difference = binary("subtract", ref("cha"), num(10))
    return calc("mod", unary("floor", binary("divide", difference, num(2))))


@pytest.mark.parametrize("score,expected", [(16, 3), (9, -1), (10, 0), (0, -5)])
def test_preview_and_actor_use_the_same_grouping_and_rounding(score, expected):
    rules = plan(modifier(), attribute("cha", score))
    assert rules.preview().value("mod") == rules.actor({"cha": score}).value("mod") == expected


def test_exact_reduction_before_rounding_and_limits():
    # The dividend times its reciprocal is exactly one, even beyond float precision.
    large = binary("multiply", num(2**30 + 1), num(2**30 + 1))
    ratio = binary("divide", large, binary("subtract", large, num(1)))
    reciprocal = binary("divide", num(1), ratio)
    negative = unary("negate", binary("divide", num(3), num(2)))
    values = plan(
        calc("up", unary("ceil", ratio)),
        calc("one", binary("multiply", ratio, reciprocal)),
        calc("small", unary("floor", binary("min", negative, num(0)))),
        calc("large", unary("ceil", binary("max", negative, num(-2)))),
    ).preview()
    assert [values.value(key) for key in ("up", "one", "small", "large")] == [2, 1, -2, -1]


@pytest.mark.parametrize("expression,code", [
    (binary("divide", num(1), num(3)), "roundingRequired"),
    (binary("add", num(2**31 - 1), num(1)), "overflow"),
    (unary("negate", num(-(2**31))), "overflow"),
    # A later zero or floor must not hide an oversized intermediate.
    (binary("multiply", binary("multiply", binary("multiply", num(2**30), num(2**30)),
                               num(8)), num(0)), "overflow"),
    (unary("floor", binary("divide", binary("divide", binary("divide", num(1),
                                num(2**30)), num(2**30)), num(16))), "overflow"),
])
def test_rejects_fractional_outputs_and_overflow(expression, code):
    with pytest.raises(FormulaError) as failure:
        plan(calc("x", expression)).preview().value("x")
    assert failure.value.issue.code == "gameSystem." + code


def test_division_error_points_to_the_divisor_and_can_be_repaired():
    fraction = binary("divide", num(8), ref("cha"))
    actor = plan(attribute("cha"), calc("bad", unary("ceil", fraction)),
                 calc("dependent", ref("bad"))).actor({"cha": 0})
    with pytest.raises(FormulaError) as failure:
        actor.value("dependent")
    assert failure.value.issue.code == "gameSystem.divisionByZero"
    assert failure.value.issue.field_id == "bad"
    assert failure.value.issue.path == ("value", "operand", "right")
    assert actor.with_changes({"cha": 3}).value("dependent") == 3


def test_actor_inputs_never_fall_back_to_preview_or_mutate_a_prior_snapshot():
    rules = plan(attribute("cha"), modifier())
    raw = {"cha": 8}
    actor = rules.actor(raw)
    raw["cha"] = 20
    for missing in (rules.actor({}), actor.with_changes({"cha": None})):
        with pytest.raises(FormulaError) as failure:
            missing.value("mod")
        assert failure.value.issue.code == "gameSystem.missingInput"
        assert failure.value.issue.field_id == "cha"
    assert actor.value("mod") == -1
    assert rules.preview().value("mod") == 2


@pytest.mark.parametrize("key,value,code", [
    ("cha", True, "integerInput"), ("cha", 3.0, "integerInput"),
    ("cha", "9", "integerInput"), ("cha", 21, "bounds"), ("cha", 2**31, "overflow"),
    ("mod", 2, "reference"), ("unknown", 1, "reference"),
])
def test_inputs_are_strict(key, value, code):
    with pytest.raises(FormulaError) as failure:
        plan(attribute("cha"), modifier()).actor({key: value}).value("mod")
    assert failure.value.issue.code == "gameSystem." + code


def test_shared_subgraph_and_check_target_have_independent_caches():
    rules = plan(
        attribute("cha"), attribute("dc", 15), modifier(),
        calc("skill", binary("add", ref("mod"), num(2)), "skill"),
        dict(kind="dice", id="d20", name=NAME, count=1, sides=20, mode="sum", manual_allowed=True),
        dict(kind="check", id="gate", name=NAME, dice_id="d20", value=ref("skill"),
             comparison=">=", target=ref("dc")),
        calc("other", ref("mod")),
    )
    # Count executions, not just results: a full recomputation gives the same numbers.
    with patch.object(ActorValues, "_execute", autospec=True, side_effect=ActorValues._execute) as run:
        actor = rules.preview()
        assert actor.value("gate") == 4
        assert actor.value("other") == 2
        assert actor.target("gate") == 15
        assert run.call_count == 5
        edited = actor.with_changes({"dc": 16, "cha": 14})
        assert edited.target("gate") == 16
        assert edited.value("gate") == 4
        assert run.call_count == 6
        changed = edited.with_changes({"cha": 9})
        assert changed.value("gate") == 1
        assert changed.value("other") == -1
        assert changed.target("gate") == 16
        assert run.call_count == 10
    with pytest.raises(FormulaError):
        actor.value("d20")


def test_resource_value_and_computed_cap_are_distinct():
    rules = plan(attribute("int", 10),
                 dict(kind="resource", id="mana", name=NAME, initial=40, minimum=0,
                      maximum=binary("multiply", ref("int"), num(5))),
                 calc("available", ref("mana")))
    actor = rules.preview()
    assert actor.maximum("mana") == 50
    assert actor.value("available") == 40
    reduced = actor.with_changes({"int": 7})
    assert reduced.maximum("mana") == 35
    with pytest.raises(FormulaError, match="gameSystem.bounds"):
        reduced.value("available")
    assert reduced.with_changes({"mana": 30}).value("available") == 30


def test_validation_precedes_compilation():
    with pytest.raises(PydanticCustomError) as cycle:
        plan(calc("a", ref("b")), calc("b", ref("a")))
    assert cycle.value.context["path"] == "a -> b -> a"
    with pytest.raises(PydanticCustomError) as missing:
        plan(calc("a", ref("missing")))
    assert missing.value.context["path"] == "a -> missing"
    with pytest.raises(PydanticCustomError):
        plan(calc("a", unary("random", num(1))))


def test_long_shared_chain_does_not_expand_into_a_tree():
    definitions = [attribute("a0", 1)]
    for i in range(1, 32):
        previous = ref(f"a{i - 1}")
        definitions.append(calc(f"a{i}", binary("max", previous, previous)))
    assert plan(*definitions).preview().value("a31") == 1
    with pytest.raises(PydanticCustomError) as failure:
        plan(*definitions, calc("a32", ref("a31")))
    assert failure.value.type == "gameSystem.limit"
