"""Cross-client examples and adversarial inputs for the standalone v1 contract."""

import json
from pathlib import Path

import pytest
from pydantic_core import PydanticCustomError

from services.runtime.stt_runtime.schemas.game_system import MAX_BYTES, parse_game_system

FIXTURES = Path(__file__).resolve().parents[3] / "packages/contracts/fixtures"
EXAMPLE = (FIXTURES / "game-system-v1.json").read_bytes()
CASES = json.loads((FIXTURES / "game-system-errors.json").read_bytes())


def parse(document):
    return parse_game_system(json.dumps(document, ensure_ascii=False).encode())


def reject(document, code):
    with pytest.raises(PydanticCustomError) as error:
        parse(document)
    assert error.value.type == code
    return error.value.context["path"]


def test_blank_copy_and_definition_limit():
    document = json.loads(EXAMPLE)
    dice = document["definitions"][2]
    document["definitions"] = []
    document["origin"] = {"system_id": "template", "revision_id": "v1"}
    assert parse(document).definitions == ()
    document["definitions"] = [dict(dice, id=str(i)) for i in range(256)]
    assert len(parse(document).definitions) == 256
    document["definitions"].append(dice)
    reject(document, "gameSystem.limit")


def test_round_trip_and_identity():
    system = parse_game_system(EXAMPLE)
    document = json.loads(system.model_dump_json(exclude_unset=True))
    assert document == json.loads(EXAMPLE)
    document["definitions"][0]["name"]["ru"] = "Харизма"
    document["definitions"].reverse()
    edited = parse(document)
    assert edited.definitions[-1].id == "a"
    assert edited.definitions[-1].default == 14
    assert edited.definitions[-2].formula == system.definitions[1].formula
    assert edited.definitions[0] == system.definitions[-1]


@pytest.mark.parametrize("path,value,code", CASES)
def test_shared_errors(path, value, code):
    document = json.loads(EXAMPLE)
    target = document
    *parents, key = path.split(".")
    for step in parents:
        target = target[int(step) if step.isdigit() else step]
    target[key] = value
    reject(document, code)


@pytest.mark.parametrize("raw,code", [
    (b'{"name":{"ru":"A","ru":"B"}}', "duplicateKey"),
    (b" " * MAX_BYTES + EXAMPLE, "limit"),
    (b"\xff", "invalid"),
    (b"[]", "invalid"),
])
def test_wire_rejection(raw, code):
    with pytest.raises(PydanticCustomError) as error:
        parse_game_system(raw)
    assert error.value.type == "gameSystem." + code


def test_resource_bounds_and_indirect_cycles():
    document = json.loads(EXAMPLE)
    members = document["definitions"]
    resource = dict(kind="resource", id="r", name=document["name"], minimum=0,
                    initial=3, maximum={"kind": "field", "field_id": "b"})
    members.append(resource)
    parse(document)
    resource["maximum"] = {"kind": "constant", "value": 2}
    reject(document, "gameSystem.bounds")
    resource["maximum"] = {"kind": "field", "field_id": "b"}
    members[1]["formula"]["field_id"] = "r"
    assert reject(document, "gameSystem.cycle") == "b -> r -> b"
    members.append(dict(resource, id="s", maximum={"kind": "constant", "value": 5}))
    members[1]["formula"]["field_id"] = "s"
    reject(document, "gameSystem.reference")


def test_abbreviation_and_face_conflicts():
    document = json.loads(EXAMPLE)
    members = document["definitions"]
    members.append(dict(members[0], id="new", abbreviation=" cha "))
    reject(document, "gameSystem.abbreviation")
    members.pop()
    members[3].update(success_faces=[20], failure_faces=[1])
    parse(document)
    members[2]["count"] = 2
    reject(document, "gameSystem.faces")
    members[2]["mode"] = "highest"
    parse(document)
    members[3]["failure_faces"] = [20]
    reject(document, "gameSystem.faces")


@pytest.mark.parametrize("reverse", [True, False])
def test_dependency_depth_is_order_independent(reverse):
    document = json.loads(EXAMPLE)
    members = document["definitions"]
    chain = [dict(members[0], id="0")]
    for index in range(1, 33):
        chain.append(dict(members[1], id=str(index), kind="derived",
                          formula={"kind": "field", "field_id": str(index - 1)}))
    document["definitions"] = chain[:-1][::-1 if reverse else 1]
    parse(document)
    document["definitions"] = chain[::-1 if reverse else 1]
    reject(document, "gameSystem.limit")


@pytest.mark.parametrize("wide", [False, True])
def test_formula_depth_and_node_budget(wide):
    document = json.loads(EXAMPLE)
    skill = document["definitions"][1]
    formula = skill["formula"]
    # Seven binary levels yield 255 occurrences including repeated leaves.
    for _ in range(7 if wide else 0):
        formula = dict(kind="binary", op="add", left=formula, right=formula)
    for _ in range(1 if wide else 31):
        formula = dict(kind="unary", op="floor", operand=formula)
    skill["formula"] = formula
    parse(document)
    skill["formula"] = dict(kind="unary", op="ceil", operand=formula)
    reject(document, "gameSystem.limit")
