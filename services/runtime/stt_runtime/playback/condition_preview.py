"""Read-only projection of the Playback grammar for the visual condition editor."""

import json
from collections import defaultdict, deque
from uuid import uuid4
from typing import Literal

from lark import Tree
from lark.exceptions import UnexpectedInput
from pydantic import BaseModel, ConfigDict, model_validator

from ..schemas.narrative_rules import ConditionRule
from ..schemas.playback import PlaybackCondition, PlaybackConditionResult, PlaybackState
from .condition_evaluator import evaluate_playback_condition
from .condition_language import is_supported_playback_state_path, parse_playback_condition, rule_clauses


class PreviewCommand(BaseModel):
    """Neither project identity nor a session is an input to preview."""

    model_config = ConfigDict(extra="forbid")
    condition: PlaybackCondition
    state: PlaybackState
    previous_rule: ConditionRule | None = None

    @model_validator(mode="after")
    def bound_state(self) -> "PreviewCommand":
        if len(self.state.model_dump_json().encode()) > 65536:
            raise ValueError("Temporary state exceeds preview limits")
        return self


class Operand(BaseModel):
    kind: Literal["operand"] = "operand"
    path: str
    operator: str
    literal: str


class Group(BaseModel):
    kind: Literal["and", "or"]
    children: list["Group | Operand"]


class ConditionPreview(BaseModel):
    result: PlaybackConditionResult
    editable: Group | Operand | None
    rule: ConditionRule | None = None


def _draft_rule(source: str, previous: ConditionRule | None) -> ConditionRule:
    # Each occurrence keeps at most one identity, even with repeated predicates.
    existing = defaultdict(deque)
    if previous:
        for text, identity in zip(rule_clauses(previous.expression), previous.clause_ids, strict=True):
            existing[text].append(identity)
    ids = [existing[text].popleft() if existing[text] else uuid4().hex for text in rule_clauses(source)]
    return ConditionRule(version=1, kind="Condition", expression=source, clause_ids=ids)


def _project(node: Tree, source: str) -> Group | Operand | None:
    """All or nothing: never drop part of an unsupported legacy expression."""
    children = [child for child in node.children if isinstance(child, Tree)]
    if node.data == "grouped":
        return _project(children[0], source)
    if node.data in {"boolean_and", "boolean_or"}:
        left, right = (_project(child, source) for child in children)
        if left is None or right is None:
            return None
        return Group(kind="and" if node.data == "boolean_and" else "or", children=[left, right])
    if node.data == "path":
        path = ".".join(map(str, node.children))
        return Operand(path=path, operator="", literal="") if is_supported_playback_state_path(path) else None
    if node.data not in {"comparison", "in_operator", "not_in"}:
        return None
    path_node, literal = children
    operator = str(node.children[1])
    if node.data != "comparison":
        path_node, literal = literal, path_node
        operator = "in" if node.data == "in_operator" else "not in"
    elif operator not in {"==", "!=", "<", "<=", ">", ">="}:
        return None
    if path_node.data != "path" or not literal.data.endswith("_literal"):
        return None
    path = ".".join(map(str, path_node.children))
    if not is_supported_playback_state_path(path):
        return None
    return Operand(path=path, operator=operator, literal=source[literal.meta.start_pos:literal.meta.end_pos])


def preview_condition(command: PreviewCommand) -> ConditionPreview:
    source = command.condition.expression.strip()
    try:
        tree = parse_playback_condition(source)
    except UnexpectedInput:
        tree = None
    if tree is not None:
        # Bound recursion before either the editor projection or the evaluator runs.
        pending = [(tree, 1)]
        count = 0
        while pending:
            node, depth = pending.pop()
            count += 1
            if depth > 24 or count > 256:
                raise ValueError("Expression exceeds preview limits")
            pending.extend((child, depth + 1) for child in node.children if isinstance(child, Tree))
    try:
        result = evaluate_playback_condition(command.condition, command.state)
    except json.JSONDecodeError:
        result = PlaybackConditionResult(
            expression=source, status="invalid", diagnostic_code="malformed_condition",
            message="Invalid string literal.",
        )
        tree = None
    rule = None
    # An explicit null requests a new definition. Ordinary inline previews stay deterministic.
    if tree is not None and "previous_rule" in command.model_fields_set:
        try:
            rule = _draft_rule(source, command.previous_rule)
        except ValueError:
            pass  # Keep the existing expression diagnostic, but do not offer a saveable rule.
    return ConditionPreview(result=result, rule=rule, editable=_project(tree, source) if tree is not None else None)
