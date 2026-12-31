"""Standalone tabletop definitions. No project, actor state or executable code."""

from __future__ import annotations

import json
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, ValidationError, model_validator
from pydantic_core import PydanticCustomError

MAX_BYTES = 1024 * 1024
MAX_DEPTH = 32
Identifier = Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]{1,128}$")]
Text = Annotated[str, Field(pattern=r"\S")]
Number = Annotated[StrictInt, Field(ge=-(2**31), lt=2**31)]


class DefinitionData(BaseModel):
    """Reject extensions rather than silently dropping future rules on save."""

    model_config = ConfigDict(extra="forbid", frozen=True)


class Labels(DefinitionData):
    en: Text
    ru: Text


class Origin(DefinitionData):
    system_id: Identifier
    revision_id: Identifier


class Attribution(DefinitionData):
    title: Text
    version: Text
    creator: Text
    source: Text
    license: Text
    changes: Text
    attribution: Text


class Constant(DefinitionData):
    kind: Literal["constant"]
    value: Number


class FieldRef(DefinitionData):
    kind: Literal["field"]
    field_id: Identifier


class Unary(DefinitionData):
    kind: Literal["unary"]
    op: Literal["negate", "floor", "ceil"]
    operand: Formula


class Binary(DefinitionData):
    kind: Literal["binary"]
    op: Literal["add", "subtract", "multiply", "divide", "min", "max"]
    left: Formula
    right: Formula


Formula = Annotated[Constant | FieldRef | Unary | Binary, Field(discriminator="kind")]


class Member(DefinitionData):
    id: Identifier
    name: Labels


class Attribute(Member):
    kind: Literal["attribute"]
    abbreviation: Text
    minimum: Number
    maximum: Number
    default: Number


class Calculated(Member):
    formula: Formula


class Derived(Calculated):
    kind: Literal["derived"]


class SkillBonus(Member):
    """Local to a skill; disabling a source preserves its signed amount."""

    amount: Number
    enabled: StrictBool


class Skill(Calculated):
    kind: Literal["skill"]
    bonuses: tuple[SkillBonus, ...] = ()
    default_check_id: Identifier | None = None


class Resource(Member):
    kind: Literal["resource"]
    minimum: Number
    initial: Number
    maximum: Formula
    # Local, authored trigger. No implicit rest, turn or graph event.
    recovery_event: Member | None = None


class Dice(Member):
    kind: Literal["dice"]
    count: Annotated[StrictInt, Field(ge=1, le=20)]
    sides: StrictInt
    mode: Literal["sum", "highest", "lowest"]
    manual_allowed: StrictBool
    bonus: Number = 0

    @model_validator(mode="after")
    def validate_pool(self) -> Self:
        # Standalone test rolls and embedded definitions must enforce the same limits.
        if self.sides not in (4, 6, 8, 10, 12, 20, 100):
            raise _issue("faces", self.id)
        if self.bonus + self.sides * (self.count if self.mode == "sum" else 1) >= 2**31:
            raise _issue("bounds", self.id)
        return self


class Check(Member):
    """Value is the entire score without dice, otherwise the additive modifier."""

    kind: Literal["check"]
    value: Formula
    dice_id: Identifier | None = None
    comparison: Literal[">=", "<=", ">", "<", "="]
    target: Formula | Literal["caller"]
    success_faces: tuple[Number, ...] = ()
    failure_faces: tuple[Number, ...] = ()


Definition = Annotated[
    Attribute | Derived | Skill | Resource | Dice | Check, Field(discriminator="kind")
]


def _issue(code: str, *path: str) -> PydanticCustomError:
    return PydanticCustomError("gameSystem." + code, "{path}", {"path": " -> ".join(path)})


def _references(owner: str, formula: Formula) -> list[str]:
    """Bound each AST independently; count repeated operands, not only unique IDs."""
    pending = [(formula, 1)]
    refs = []
    count = 0
    while pending:
        node, depth = pending.pop()
        count += 1
        if depth > MAX_DEPTH or count > 256:
            raise _issue("limit", owner)
        if isinstance(node, FieldRef):
            refs.append(node.field_id)
        elif isinstance(node, Unary):
            pending.append((node.operand, depth + 1))
        elif isinstance(node, Binary):
            pending.extend([(node.right, depth + 1), (node.left, depth + 1)])
    return refs


def _validate_dependencies(members: dict[str, Definition], edges: dict[str, list[str]]) -> None:
    # Remember subtree height even when the dependency was visited before its owner.
    cache: dict[str, tuple[int, bool]] = {}

    def visit(key: str, path: tuple[str, ...]) -> tuple[int, bool]:
        if key in path:
            raise _issue("cycle", *path, key)
        if len(path) >= MAX_DEPTH:
            raise _issue("limit", *path, key)
        if key not in cache:
            children = [visit(child, (*path, key)) for child in edges[key]]
            uses_resource = any(resource for _, resource in children)
            resource = isinstance(members[key], Resource)
            if resource and uses_resource:
                raise _issue("reference", key)
            height = 1 + max((depth for depth, _ in children), default=0)
            cache[key] = height, resource or uses_resource
        if len(path) + cache[key][0] > MAX_DEPTH:
            raise _issue("limit", *path, key)
        return cache[key]

    for key in members:
        visit(key, ())


def _validate_check(check: Check, members: dict[str, Definition]) -> None:
    dice = members.get(check.dice_id) if check.dice_id else None
    if check.dice_id and not isinstance(dice, Dice):
        raise _issue("reference", check.id, check.dice_id)
    faces = check.success_faces + check.failure_faces
    if faces and (
        not isinstance(dice, Dice)
        or (dice.mode == "sum" and dice.count != 1)
        or len(set(faces)) != len(faces)
        or any(not 1 <= face <= dice.sides for face in faces)
    ):
        raise _issue("faces", check.id)


class GameSystemV1(DefinitionData):
    """Array order controls presentation only. All references are local to this copy."""

    schema_version: Literal[1]
    semantics_version: Literal[1]
    system_id: Identifier
    revision_id: Identifier
    parent_revision_id: Identifier | None = None
    origin: Origin | None = None
    edition: Text | None = None
    credits: tuple[Attribution, ...] = ()
    name: Labels
    definitions: tuple[Definition, ...] = Field(max_length=256)

    @model_validator(mode="before")
    @classmethod
    def supported_versions(cls, data: object) -> object:
        if isinstance(data, dict):
            for key in ("schema_version", "semantics_version"):
                if key in data and (type(data[key]) is not int or data[key] != 1):
                    raise _issue("version", key)
        return data

    @model_validator(mode="after")
    def validate_system(self) -> Self:
        if len(self.model_dump_json(exclude_unset=True).encode()) > MAX_BYTES:
            raise _issue("limit", self.system_id)
        if self.parent_revision_id == self.revision_id or (
            self.origin and self.origin.system_id == self.system_id
        ):
            raise _issue("lineage", self.system_id)

        members: dict[str, Definition] = {}
        for member in self.definitions:
            if member.id in members:
                raise _issue("duplicateId", member.id)
            members[member.id] = member

        abbreviations = set()
        edges: dict[str, list[str]] = {}
        for key, item in members.items():
            formulas: list[Formula] = []
            if isinstance(item, Attribute):
                abbreviation = item.abbreviation.strip().casefold()
                if abbreviation in abbreviations:
                    raise _issue("abbreviation", key)
                abbreviations.add(abbreviation)
                if not item.minimum <= item.default <= item.maximum:
                    raise _issue("bounds", key)
            elif isinstance(item, Calculated):
                formulas.append(item.formula)
                if isinstance(item, Skill):
                    if len({bonus.id for bonus in item.bonuses}) != len(item.bonuses):
                        raise _issue("duplicateId", key)
                    # A default check can use this skill. It is not a numeric dependency.
                    if item.default_check_id and not isinstance(members.get(item.default_check_id), Check):
                        raise _issue("reference", key, item.default_check_id)
            elif isinstance(item, Resource):
                if item.initial < item.minimum or (
                    isinstance(item.maximum, Constant) and item.initial > item.maximum.value
                ):
                    raise _issue("bounds", key)
                formulas.append(item.maximum)
            elif isinstance(item, Check):
                _validate_check(item, members)
                formulas.append(item.value)
                if item.target != "caller":
                    formulas.append(item.target)
            edges[key] = [ref for formula in formulas for ref in _references(key, formula)]
            for ref in edges[key]:
                if not isinstance(members.get(ref), (Attribute, Calculated, Resource)):
                    raise _issue("reference", key, ref)
        _validate_dependencies(members, edges)
        return self


def _unique_keys(pairs: list[tuple[str, object]]) -> dict[str, object]:
    result = dict(pairs)
    if len(result) != len(pairs):
        raise _issue("duplicateKey")
    return result


TABLETOP_KEY = "stt_tabletop"
ACTORS_KEY = "stt_actors"


class RollBand(DefinitionData):
    low: StrictInt
    high: StrictInt
    text: Text = Field(max_length=1000)


class RollTable(DefinitionData):
    sides: Literal[4, 6, 8, 10, 12, 20, 100]
    rows: tuple[RollBand, ...] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def coverage(self):
        expected = 1
        for row in self.rows:
            if row.low != expected or row.high < row.low:
                raise ValueError("Invalid roll interval: gap, overlap or reversed range")
            expected = row.high + 1
        if expected != self.sides + 1:
            raise ValueError("Roll table must cover the entire die")
        return self


class TrapTest(DefinitionData):
    check: Identifier
    target: Number | None = None


class Trap(DefinitionData):
    detect: TrapTest
    disarm: TrapTest
    resource: Identifier
    loss: Number = Field(gt=0)


class EncounterTemplate(DefinitionData):
    """Pinned Event defaults refer to canonical characters and existing Flow transitions."""
    mode: Literal["combat", "social"]
    participants: tuple[Text, ...] = Field(max_length=100)
    outcomes: dict[Text, Literal["victory", "retreat", "negotiation"]]


class ItemDetails(DefinitionData):
    """Optional item properties; units and rarity names belong to the author."""
    value: float | None = Field(default=None, strict=True, ge=0, allow_inf_nan=False)
    weight: float | None = Field(default=None, strict=True, ge=0, allow_inf_nan=False)
    rarity: str = Field(default="", max_length=80)
    properties: str = Field(default="", max_length=2000)


def validate_tabletop_metadata(kind: str, metadata: dict) -> None:
    for key, schema in (("stt_table", RollTable), ("stt_trap", Trap)):
        if key in metadata:
            if kind != "Event":
                raise ValueError("Tabletop preset requires an Event")
            schema.model_validate(metadata[key])
    if "stt_encounter" in metadata:
        if kind != "Event":
            raise ValueError("Encounter requires an Event")
        EncounterTemplate.model_validate(metadata["stt_encounter"])
    if "stt_item" in metadata:
        if kind != "Item":
            raise ValueError("Only an Item can have tabletop properties")
        ItemDetails.model_validate(metadata["stt_item"])


class ActorSheet(DefinitionData):
    """Only explicit character choices, never a copy of rules or ongoing play."""
    version: Literal[1] = 1
    level: Annotated[StrictInt, Field(ge=1, le=2147483647)] | None = None
    character_class: str = Field(default="", max_length=255)
    ancestry: str = Field(default="", max_length=255)
    overrides: dict[Identifier, Number] = Field(default_factory=dict, max_length=256)


class ActorEdit(DefinitionData):
    revision_id: Identifier
    sheet: ActorSheet


class ProjectTabletop(DefinitionData):
    """Project-scoped rules, never a pointer into a user's template library."""

    version: Literal[1]
    system: GameSystemV1
    language: Literal["en", "ru"]
    bilingual: StrictBool


def parse_game_system(raw: bytes) -> GameSystemV1:
    """Check original bytes before parsing; never let duplicate JSON keys overwrite rules."""
    if len(raw) > MAX_BYTES:
        raise _issue("limit")
    try:
        data = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique_keys)
        return GameSystemV1.model_validate(data)
    except PydanticCustomError:
        raise
    except ValidationError as error:
        # Structural failures use a stable fallback, never a library error string in UI.
        first = error.errors(include_input=False, include_url=False)[0]
        code = first["type"]
        if code.startswith("gameSystem."):
            raise PydanticCustomError(code, "{path}", first["ctx"]) from error
        issue = "limit" if code == "too_long" else "invalid"
        raise _issue(issue, *map(str, first["loc"])) from error
    except (ValueError, RecursionError, OverflowError) as error:
        raise _issue("invalid") from error
