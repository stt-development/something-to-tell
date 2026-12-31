"""Compile validated v1 formulas once per revision, with separate actor snapshots."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterator, Mapping
from dataclasses import dataclass
from fractions import Fraction
from math import ceil, floor
from typing import Literal

from ..schemas.game_system import (
    Attribute, Binary, Calculated, Check, Constant, FieldRef, Formula, GameSystemV1,
    Resource, Skill, Unary,
)

# A check's modifier, its target and a resource's cap are distinct cache entries.
Slot = tuple[str, Literal["value", "target", "maximum"]]
Step = tuple[Formula, tuple[str, ...]]


@dataclass(frozen=True)
class Diagnostic:
    code: str
    field_id: str
    path: tuple[str, ...]


class FormulaError(ValueError):
    """Report the original failing member and token, even through dependent fields."""

    def __init__(self, issue: Diagnostic):
        self.issue = issue
        super().__init__(issue.code, issue.field_id, issue.path)


def _error(code: str, slot: Slot, path: tuple[str, ...] = ()) -> FormulaError:
    return FormulaError(Diagnostic("gameSystem." + code, slot[0], (slot[1], *path)))


def _steps(node: Formula, path: tuple[str, ...] = ()) -> Iterator[Step]:
    # Parentheses are represented by tree shape. Never inline referenced formulas.
    if isinstance(node, Binary):
        yield from _steps(node.left, (*path, "left"))
        yield from _steps(node.right, (*path, "right"))
    elif isinstance(node, Unary):
        yield from _steps(node.operand, (*path, "operand"))
    yield node, path


def _binary(node: Binary, left: Fraction, right: Fraction) -> Fraction:
    match node.op:
        case "add":
            return left + right
        case "subtract":
            return left - right
        case "multiply":
            return left * right
        case "divide":
            return left / right
        case "min":
            return min(left, right)
        case "max":
            return max(left, right)
    raise ValueError("unsupported binary operation")


class FormulaPlan:
    """One validated, immutable system revision; no global ID-based cache."""

    def __init__(self, system: GameSystemV1):
        self.system = system
        self._inputs: dict[str, Attribute | Resource] = {}
        self._skill_offsets: dict[str, int] = {}
        self._programs: dict[Slot, tuple[Step, ...]] = {}
        self._dependents: dict[Slot, set[Slot]] = defaultdict(set)
        for item in system.definitions:
            if isinstance(item, (Attribute, Resource)):
                self._inputs[item.id] = item
            if isinstance(item, Resource):
                self._compile((item.id, "maximum"), item.maximum)
                # Revalidate the live counter when a computed cap changes.
                self._dependents[item.id, "maximum"].add((item.id, "value"))
            elif isinstance(item, Calculated):
                self._compile((item.id, "value"), item.formula)
                if isinstance(item, Skill):
                    self._skill_offsets[item.id] = sum(b.amount for b in item.bonuses if b.enabled)
            elif isinstance(item, Check):
                self._compile((item.id, "value"), item.value)
                if item.target != "caller":
                    self._compile((item.id, "target"), item.target)

    def _compile(self, slot: Slot, formula: Formula) -> None:
        program = tuple(_steps(formula))
        self._programs[slot] = program
        for node, _ in program:
            if isinstance(node, FieldRef):
                self._dependents[node.field_id, "value"].add(slot)

    def preview(self) -> ActorValues:
        """Only explicit previews seed template defaults."""
        return self.actor({
            key: item.default if isinstance(item, Attribute) else item.initial
            for key, item in self._inputs.items()
        })

    def actor(self, inputs: Mapping[str, int | None]) -> ActorValues:
        return ActorValues(self).with_changes(inputs)


class ActorValues:
    """Read-only actor state. Edits fork the snapshot and retain unaffected results."""

    def __init__(self, plan: FormulaPlan):
        self._plan = plan
        self._inputs: dict[str, int] = {}
        self._cache: dict[Slot, int | Diagnostic] = {}

    def with_changes(self, changes: Mapping[str, int | None]) -> ActorValues:
        result = ActorValues(self._plan)
        result._inputs = self._inputs.copy()
        pending: list[Slot] = []
        for key, value in changes.items():
            slot: Slot = (key, "value")
            if key not in self._plan._inputs:
                raise _error("reference", slot)
            if value is not None and type(value) is not int:
                raise _error("integerInput", slot)
            if value is not None and not -(2**31) <= value < 2**31:
                raise _error("overflow", slot)
            if value == self._inputs.get(key):
                continue
            if value is None:
                result._inputs.pop(key)
            else:
                result._inputs[key] = value
            pending.append(slot)

        invalid: set[Slot] = set()
        while pending:
            current = pending.pop()
            if current not in invalid:
                invalid.add(current)
                pending.extend(self._plan._dependents.get(current, ()))
        result._cache = {key: value for key, value in self._cache.items() if key not in invalid}
        return result

    def value(self, field_id: str) -> int:
        """Numeric field or check score/modifier, never a roll or comparison."""
        return self._read((field_id, "value"))

    def skill_score(self, skill_id: str) -> tuple[int, int]:
        """Return the base and final score from the same cached calculation."""
        if skill_id not in self._plan._skill_offsets:
            raise _error("reference", (skill_id, "value"))
        score = self.value(skill_id)
        return score - self._plan._skill_offsets[skill_id], score

    def maximum(self, resource_id: str) -> int:
        return self._read((resource_id, "maximum"))

    def target(self, check_id: str) -> int:
        """Only authored targets are formulas. Caller targets belong to the check request."""
        return self._read((check_id, "target"))

    def _read(self, slot: Slot) -> int:
        program = self._plan._programs.get(slot)
        item = self._plan._inputs.get(slot[0]) if slot[1] == "value" else None
        if program is None and item is None:
            raise _error("reference", slot)
        if slot not in self._cache:
            try:
                if item is not None:
                    value = self._inputs.get(item.id)
                    if value is None:
                        raise _error("missingInput", slot)
                    upper = item.maximum if isinstance(item, Attribute) else self.maximum(item.id)
                    if not item.minimum <= value <= upper:
                        raise _error("bounds", slot)
                else:
                    assert program is not None
                    value = self._execute(slot, program)
                self._cache[slot] = value
            except FormulaError as error:
                # Cache diagnostics, not exceptions with references to stack frames.
                self._cache[slot] = error.issue
        result = self._cache[slot]
        if isinstance(result, Diagnostic):
            raise FormulaError(result)
        return result

    def trace(self, field_id: str, steps: dict[tuple[str, ...], Fraction]) -> int:
        """Trace just the selected formula, retaining partial results on failure."""
        slot: Slot = (field_id, "value")
        return self._execute(slot, self._plan._programs[slot], steps)

    def _execute(self, slot: Slot, program: tuple[Step, ...],
                 trace: dict[tuple[str, ...], Fraction] | None = None) -> int:
        stack: list[Fraction] = []
        for node, path in program:
            if isinstance(node, Constant):
                value = Fraction(node.value)
            elif isinstance(node, FieldRef):
                value = Fraction(self.value(node.field_id))
            elif isinstance(node, Unary):
                operand = stack.pop()
                if node.op == "negate":
                    value = -operand
                else:
                    value = Fraction(floor(operand) if node.op == "floor" else ceil(operand))
            else:
                right, left = stack.pop(), stack.pop()
                if node.op == "divide" and not right:
                    raise _error("divisionByZero", slot, (*path, "right"))
                value = _binary(node, left, right)
            # Fraction normalizes before these limits, including cancellation of large factors.
            if not -(2**63) <= value.numerator < 2**63 or value.denominator >= 2**64:
                raise _error("overflow", slot, path)
            stack.append(value)
            if trace is not None:
                trace[path] = value
        total = stack.pop()
        if total.denominator != 1:
            raise _error("roundingRequired", slot)
        if not -(2**31) <= total.numerator < 2**31:
            raise _error("overflow", slot)
        score = total.numerator + self._plan._skill_offsets.get(slot[0], 0)
        if not -(2**31) <= score < 2**31:
            raise _error("overflow", slot)
        return score
