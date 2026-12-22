"""Prove conflicts only between terms required on every successful path."""

from ..playback.condition_language import parse_playback_condition
from ..schemas.narrative_rules import ConditionRule


def conflicting_parts(rule: ConditionRule) -> set[str]:
    clauses = iter(rule.clause_ids)
    required = {}
    conflicts = set()

    def walk(tree, negative=False, mandatory=True):
        if tree.data == "grouped":
            walk(tree.children[0], negative, mandatory)
        elif tree.data == "boolean_not":
            walk(tree.children[-1], not negative, mandatory)
        elif tree.data in ("boolean_and", "boolean_or"):
            # De Morgan: NOT (A OR B) requires both negative terms.
            both = mandatory and (negative == (tree.data == "boolean_or"))
            walk(tree.children[0], negative, both)
            walk(tree.children[-1], negative, both)
        else:
            part = next(clauses)
            if not mandatory:
                return
            if tree.data == "comparison":
                left, op, right = tree.children
                if op in ("==", "!=") and right.data in ("true_literal", "false_literal"):
                    negative ^= (op == "!=") ^ (right.data == "false_literal")
                    tree = left
            signs = required.setdefault(tree, {True: [], False: []})
            signs[negative].append(part)
            if signs[not negative]:
                conflicts.update(signs[not negative])
                conflicts.add(part)

    walk(parse_playback_condition(rule.expression))
    return conflicts
