"""Resolve authored rule sources once per snapshot for Canon and Impact."""

import json
from collections import defaultdict
from collections.abc import Iterator
from dataclasses import dataclass

from .narrative_rules import RULE_KEY, ConditionRule, ConsequenceRule, read_rule
from .project_document import ProjectDocument
from .check_binding import CheckBinding
from .rule_bindings import BINDINGS_KEY, RuleBinding, RuleBindings


@dataclass(frozen=True)
class Reference:
    part: str
    node: str
    kinds: tuple[str, ...] = ()
    option: str | None = None


@dataclass(frozen=True)
class Usage:
    rule: ConditionRule | ConsequenceRule
    definition: str | None
    consumers: tuple[RuleBinding, ...]
    path: str
    references: tuple[Reference, ...]


def usages(doc: ProjectDocument) -> Iterator[Usage]:
    """Local copies still read their own inputs, never the former definition."""
    project = doc.manifest.project_id
    by_id = defaultdict(list)
    for binding in RuleBindings.read(doc.project_metadata).bindings:
        if binding.local_rule:
            yield Usage(binding.local_rule, None, (binding,),
                        f"{BINDINGS_KEY}.{binding.id}.local_rule",
                        tuple(_references(binding.local_rule, project)))
        else:
            by_id[binding.definition_id].append(binding)
    for node in doc.nodes:
        if RULE_KEY not in node.metadata:
            continue
        rule = read_rule(project, node.type, node.metadata)
        if rule:
            yield Usage(rule, node.id, tuple(by_id[node.id]), f"metadata.{RULE_KEY}",
                        tuple(_references(rule, project)))


def parent_ids(doc: ProjectDocument) -> dict[tuple[str, str, str], str]:
    parents = {(d.node_id, "dialogue_option", o.id): e.id for d in doc.dialogues
               for e in d.document.elements if e.kind == "choice" for o in e.options}
    parents.update({(q.node_id, "quest_branch", b.id): s.id for q in doc.quests
                    for s in q.document.stages for b in s.branches})
    return parents


def owner_parts(binding: RuleBinding | CheckBinding, parents: dict, *, impact: bool) -> tuple:
    """Impact indexes flow records in flow context; Canon uses their unique ids."""
    flow, kind, node, key = binding.slot
    if kind == "node_entry":
        return "node", key, None, None
    if kind == "dialogue_element":
        return kind, key, "node", node
    if node:
        kind = "quest_branch" if kind == "quest_outcome" else kind
        parent = "quest_stage" if kind == "quest_branch" else "dialogue_element"
        return kind, key, parent, parents[node, kind, key]
    return (kind, key, "flow", flow) if impact else (kind, key, None, None)


def _references(rule, project: str) -> Iterator[Reference]:
    if isinstance(rule, ConsequenceRule):
        for effect in rule.effects(project):
            payload = effect.payload
            if effect.operation == "transfer_item":
                yield Reference(effect.id, payload.item_node_id, ("Item",))
                for holder in (payload.from_holder, payload.to_holder):
                    if holder.node_id:
                        yield Reference(effect.id, holder.node_id, (holder.kind.title(),))
            elif effect.operation == "set_quest_status":
                yield Reference(effect.id, payload.quest_node_id, ("Quest",))
            elif effect.operation == "record_dialogue_choice":
                yield Reference(effect.id, payload.dialogue_node_id, ("Dialogue",), payload.choice_id)
        return

    from ..playback.condition_language import parse_playback_condition, rule_clauses

    kinds = {"inventory": ("Item",), "items": ("Item",), "quests": ("Quest",),
             "dialogue": ("Dialogue",), "visited": ()}
    for key, clause in zip(rule.clause_ids, rule_clauses(rule.expression), strict=True):
        tree = parse_playback_condition(clause)
        for path in tree.find_data("path"):
            namespace, node, *tail = map(str, path.children)
            if namespace in kinds:
                yield Reference(key, node, kinds[namespace])
        # Only direct string operands denote ids, never an arbitrary literal in the tree.
        for comparison in tree.find_data("comparison"):
            left, _, right = comparison.children
            for path, literal in ((left, right), (right, left)):
                if path.data == "path" and literal.data == "string_literal" and path.children[-2:] == ["holder", "node_id"]:
                    yield Reference(key, json.loads(literal.children[0]), ("Character", "Location", "Faction"))
                if path.data == "path" and literal.data == "string_literal" and path.children[-2:] == ["holder", "equipped_by"]:
                    yield Reference(key, json.loads(literal.children[0]), ("Character",))
        for op in ("in_operator", "not_in"):
            for comparison in tree.find_data(op):
                literal, path = comparison.children[0], comparison.children[-1]
                if path.data == "path" and path.children[0] == "dialogue" and literal.data == "string_literal":
                    yield Reference(key, str(path.children[1]), ("Dialogue",), json.loads(literal.children[0]))
