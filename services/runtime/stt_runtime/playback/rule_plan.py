"""Resolve once per accepted snapshot without mutating session state."""

from dataclasses import dataclass
from hashlib import sha256
from types import MappingProxyType
from typing import Mapping, Sequence

from pydantic import TypeAdapter

from ..schemas.check_binding import CheckBinding
from ..schemas.narrative_rules import ConditionRule, ConsequenceRule, read_rule
from ..schemas.playback import (
    PlaybackConditionResult, PlaybackDefinition, PlaybackFact, PlaybackState,
    PlaybackStateChange, PlaybackTypedEffect,
)
from ..schemas.project_document import ProjectDocument, _rule_slots
from ..schemas.rule_bindings import RuleBinding, RuleBindings, RuleSlot
from .condition_evaluator import evaluate_playback_condition
from .effect_application import apply_playback_effects

_EFFECT = TypeAdapter(PlaybackTypedEffect)


@dataclass(frozen=True)
class RuleRevision:
    project_id: str
    saved: int
    history: int
    checksum: str

    @classmethod
    def capture(cls, document: ProjectDocument, history: int) -> "RuleRevision":
        return cls(document.manifest.project_id, document.manifest.saved_revision, history, document.checksum)


@dataclass(frozen=True)
class Guard:
    expression: str
    binding_id: str | None = None
    clause_ids: tuple[str, ...] = ()


@dataclass(frozen=True)
class SlotPlan:
    guards: tuple[Guard, ...]
    effect_ids: tuple[str, ...]
    consequence_binding: str | None = None


@dataclass(frozen=True)
class Trial:
    state: PlaybackState
    checks: tuple[tuple[RuleSlot, Guard, PlaybackConditionResult], ...]
    changes: tuple[PlaybackStateChange, ...] = ()
    failed_slot: RuleSlot | None = None
    facts: tuple[PlaybackFact, ...] = ()

    @property
    def success(self) -> bool:
        return self.failed_slot is None


@dataclass(frozen=True)
class RulePlan:
    revision: RuleRevision
    definition: PlaybackDefinition
    slots: Mapping[RuleSlot, SlotPlan]
    # Internal snapshot only; never put the authoring document on the wire.
    check_document: ProjectDocument | None = None
    checks: tuple[CheckBinding, ...] = ()
    isolated: bool = False

    def child_guard(self, key: RuleSlot, state: PlaybackState, inline: PlaybackConditionResult | None):
        """Keep unsaved inline edits; only add named predicates at this exact child."""
        if inline and inline.status != "true":
            return inline
        for guard in self.slots.get(key, SlotPlan((), ())).guards:
            if guard.binding_id is not None:
                return evaluate_playback_condition({"condition_version": 2, "expression": guard.expression}, state)
        return inline

    def child_effects(self, key: RuleSlot) -> tuple[str, ...]:
        """Do not resolve effects from a sibling flow or another document with the same option ID."""
        slot = self.slots.get(key)
        if slot is not None:
            return slot.effect_ids
        # Some draft-only owners have inline effects but no legal named slot.
        return tuple(effect.id for effect in sorted(self.definition.typed_effect_definitions,
                     key=lambda item: (item.application_order, item.id))
                     if (effect.flow_id, effect.owner_kind, effect.context_node_id, effect.owner_id) == key)

    def _arrival_path(self, entry: RuleSlot) -> list[RuleSlot]:
        """Only an uninterrupted line chain completes automatically on arrival."""
        dialogue = self.definition.dialogue_documents.get(entry[3])
        if not dialogue:
            return []
        return self.dialogue_arrival(entry[0], entry[3], dialogue.entry_element_id)

    def dialogue_arrival(self, flow: str, node: str, current: str | None) -> list[RuleSlot]:
        """A checked reply may start its line chain at either authored continuation."""
        dialogue = self.definition.dialogue_documents[node]
        elements = {element.id: element for element in dialogue.elements}
        seen = set()
        while current and current not in seen:
            seen.add(current)
            element = elements[current]
            if element.kind != "line":
                break
            if element.next_element_id is None:
                key = flow, "dialogue_element", node, current
                return [key] if key in self.slots else []
            current = element.next_element_id
        return []

    def start_trial(self, state: PlaybackState, *, draft_root: str | None = None) -> Trial:
        """Only an isolated draft can substitute its original child entry."""
        snapshot = self.definition.flow_snapshot
        entry = snapshot.flow.entry_node_id
        if not entry:
            raise ValueError("Missing rule entry")
        key = snapshot.flow.id, "node_entry", None, entry
        if draft_root is not None:
            dialogue = self.definition.dialogue_documents.get(entry)
            quest = self.definition.quest_documents.get(entry)
            if (len(snapshot.nodes) != 1 or snapshot.transitions or self.definition.composition
                    or not (dialogue or quest)):
                raise ValueError("Expected an isolated draft")
            original_ids = ({e.id for e in dialogue.elements} if dialogue else {s.id for s in quest.stages})
            selected = dialogue.entry_element_id if dialogue else quest.entry_stage_id
            if draft_root not in original_ids or selected not in original_ids:
                raise ValueError("Invalid draft entry")
            if selected != draft_root:
                terminal = self._arrival_path(key)
                if terminal:
                    return self.trial(self.revision, state, terminal)
                return Trial(state.model_copy(deep=True), ())
        trial = self.trial(self.revision, state, [key])
        if trial.success or trial.facts:
            return trial
        facts = tuple(PlaybackFact(
            code="invalid_entry", level="error", node_id=entry, flow_id=key[0],
            message=f"Entry requires: {guard.expression}",
            action="Check the entry condition and initial state.",
        ) for _, guard, result in trial.checks if result.status != "true")
        return Trial(trial.state, trial.checks, failed_slot=key, facts=facts)

    def trial(self, revision: RuleRevision, state: PlaybackState, path: Sequence[RuleSlot]) -> Trial:
        """Both preview and execution consume this pure result. Publish only successful steps."""
        if revision != self.revision:
            raise ValueError("Stale rule plan")
        if path and path[-1][1] == "node_entry":
            path = [*path, *self._arrival_path(path[-1])]
        if not path or any(key not in self.slots for key in path):
            raise ValueError("Unknown rule boundary")
        current = state.model_copy(deep=True)
        checks, changes = [], []
        # A quest branch and its outgoing route form one decision: neither guard
        # can be satisfied by effects from the decision it is authorizing.
        decision = None
        for key in path:
            if key[1] == "quest_branch":
                decision = current
            guard_state = decision if key[1] == "flow_transition" and decision is not None else current
            if key[1] not in {"quest_branch", "quest_outcome"}:
                decision = None
            slot = self.slots[key]
            allowed = True
            for guard in slot.guards:
                result = evaluate_playback_condition(
                    {"condition_version": 2, "expression": guard.expression}, guard_state,
                )
                checks.append((key, guard, result))
                allowed &= result.status == "true"
            if not allowed:
                return Trial(state.model_copy(deep=True), tuple(checks), failed_slot=key)
            if slot.effect_ids:
                batch = apply_playback_effects(self.definition, current, slot.effect_ids)
                if not batch.success:
                    return Trial(state.model_copy(deep=True), tuple(checks), failed_slot=key,
                                 facts=tuple(batch.facts))
                current = batch.state_after
                changes.extend(batch.changes)
            # Match traversal: record the reply after its effects, before terminal effects.
            if key[1] == "dialogue_option":
                recorded = current.dialogue_choice_ids.setdefault(key[2], [])
                if key[3] not in recorded:
                    recorded.append(key[3])
        return Trial(current, tuple(checks), tuple(changes))


def named_effects(use: RuleBinding, rule: ConsequenceRule, project: str):
    flow, kind, context, owner = use.slot
    node = context or (owner if kind == "node_entry" else None)
    for position, step in enumerate(rule.effects(project)):
        # Repeat history belongs to this use, independent of title, order or sibling uses.
        identity = sha256(f"{use.id}\0{step.id}".encode()).hexdigest()
        yield _EFFECT.validate_python({
            "id": f"rule:{identity}", "authored_effect_id": step.id,
            "flow_id": flow, "project_id": project, "application_order": position,
            "owner_kind": kind, "owner_id": owner, "context_node_id": context,
            "owner_node_id": node, "owner_transition_id": None if node else owner,
            "operation": step.operation, "payload": step.payload.model_dump(),
            "repeatable": step.repeat_policy == "per_visit", "explanation": step.explanation,
        })


def _inline_guards(doc: ProjectDocument) -> dict[RuleSlot, str]:
    guards = {(r.flow_id, "flow_transition", None, r.id): r.condition for r in doc.flow_transitions}
    guards.update({(r.source_flow_id, "flow_invocation", None, r.id): r.condition for r in doc.flow_invocations})
    by_context = {}
    for item in doc.dialogues:
        for element in item.document.elements:
            for option in getattr(element, "options", []):
                by_context.setdefault(item.node_id, []).append(("dialogue_option", option.id, option.condition))
    for quest in doc.quests:
        for stage in quest.document.stages:
            for branch in stage.branches:
                by_context.setdefault(quest.node_id, []).append(("quest_branch", branch.id, branch.condition))
    for member in doc.story_flow_nodes:
        for kind, owner, expression in by_context.get(member.node_id, []):
            guards[member.flow_id, kind, member.node_id, owner] = expression
    return guards


def compile_rules(doc: ProjectDocument, definition: PlaybackDefinition, history: int,
                  *, isolated: tuple[str, str] | None = None) -> RulePlan:
    """Augment a scoped Playback projection without replacing its reviewed inline effects."""
    revision = RuleRevision.capture(doc, history)
    if revision.project_id != definition.project_id or revision.checksum != definition.source_revision:
        raise ValueError("Playback and rules require the same project snapshot")
    bindings = RuleBindings.read(doc.project_metadata)
    doc.validate_rule_bindings(bindings)
    flows = {s.flow.id for s in definition.flow_snapshots or [definition.flow_snapshot]}
    inline = _inline_guards(doc)
    slots = {key: SlotPlan((Guard(inline[key]),) if inline.get(key, "").strip() else (), ())
             for key in _rule_slots(doc) if key[0] in flows}
    effects = list(definition.typed_effect_definitions)
    grouped = {}
    for effect in sorted(effects, key=lambda e: (e.application_order, e.id)):
        kind = effect.owner_kind or ("node_entry" if effect.owner_node_id else "flow_transition")
        key = effect.flow_id, kind, effect.context_node_id, effect.owner_id or effect.owner_node_id or effect.owner_transition_id
        grouped.setdefault(key, []).append(effect.id)
    for key, ids in grouped.items():
        if key in slots:
            slots[key] = SlotPlan(slots[key].guards, tuple(ids))

    # Resolve each shared source once, even when used across different flows.
    nodes = {node.id: node for node in doc.nodes}
    rules = {}
    for use in bindings.bindings:
        if use.flow_id not in flows:
            continue
        if isolated and (use.flow_id, use.owner.context_node_id or (
                use.owner.owner_id if use.owner.owner_kind == "node_entry" else None)) != isolated:
            continue
        rule = use.local_rule
        if use.definition_id is not None:
            if use.definition_id not in rules:
                node = nodes[use.definition_id]
                rules[node.id] = read_rule(node.project_id, node.type, node.metadata)
            rule = rules[use.definition_id]
        slot = slots[use.slot]
        if isinstance(rule, ConditionRule):
            guard = Guard(rule.expression, use.id, tuple(rule.clause_ids))
            slots[use.slot] = SlotPlan((*slot.guards, guard), slot.effect_ids, slot.consequence_binding)
        elif isinstance(rule, ConsequenceRule):
            added = tuple(named_effects(use, rule, revision.project_id))
            effects.extend(added)
            slots[use.slot] = SlotPlan(slot.guards, slot.effect_ids + tuple(e.id for e in added), use.id)
        else:
            raise ValueError("Unresolved rule definition")
    resolved = PlaybackDefinition.model_validate({
        **definition.model_dump(), "typed_effect_definitions": [e.model_dump() for e in effects],
    })
    checks = tuple(c for c in bindings.checks if c.flow_id in flows
                   and (not isolated or isolated == (c.flow_id, c.context_node_id)))
    if checks and isolated:
        # The unsaved draft owns inline conditions, including a cleared expression.
        for key, slot in list(slots.items()):
            if (key[0], key[2]) == isolated:
                slots[key] = SlotPlan(tuple(g for g in slot.guards if g.binding_id), slot.effect_ids, slot.consequence_binding)
    return RulePlan(revision, resolved, MappingProxyType(slots), doc if checks else None, checks, bool(isolated))
