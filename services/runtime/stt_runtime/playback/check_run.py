"""Run-local check authority. No sampling in preparation or branch enumeration."""

from collections.abc import Callable, Iterable
from copy import deepcopy
from dataclasses import dataclass
from threading import Lock
from typing import Literal
from uuid import uuid4

from pydantic import Field

from ..schemas.game_system import (
    ACTORS_KEY, ActorSheet, Attribute, Check, DefinitionData, Derived, Number, Resource, Skill, Text,
)
from ..schemas.playback import PlaybackState, PlaybackStateChange
from ..schemas.project_document import ProjectDocument
from ..schemas.rule_bindings import RuleSlot
from ..tabletop.actors import defaults
from ..tabletop.checks import COMPARISONS, Outcome, Trial
from ..tabletop.dice import RollRequest, roll
from ..tabletop.resources import ResourceChange, propose_change
from ..schemas.check_binding import CheckBinding, Destination, FieldTest, PartyTest
from .check_binding import compile_decision
from .condition_evaluator import evaluate_playback_condition
from .rule_plan import RulePlan, RuleRevision


class Visit(DefinitionData):
    run_id: Text
    frame: Text
    number: int
    flow: Text
    node: Text
    child: Text | None = None


class Selection(DefinitionData):
    visit: Visit
    slot: RuleSlot
    actor_id: Text


class Command(Selection):
    command_id: Text
    source: Literal["manual", "virtual"] | None = None
    faces: tuple[Number, ...] | None = Field(default=None, max_length=20)


class Receipt(DefinitionData):
    command: Command
    revision: Text
    check_id: Text
    modifier: Number
    target: Number
    outcome: Outcome
    destination: Destination


@dataclass(frozen=True)
class Applied:
    receipt: Receipt
    resources: tuple[tuple[str, ResourceChange], ...]
    changes: tuple[PlaybackStateChange, ...]


class BlockedOutcome(ValueError):
    """The draw stands even when later effects cannot commit."""

    def __init__(self, receipt: Receipt):
        self.receipt = receipt
        super().__init__("Blocked check outcome")


class CheckRun:
    """One trusted traversal owns visits. Clients can submit selections, never state or totals."""

    def __init__(self, document: ProjectDocument, plan: RulePlan, bindings: Iterable[CheckBinding],
                 *, party: Iterable[str] = (), draw: Callable[[int, int], int] | None = None):
        rules = document.tabletop
        if not rules or plan.revision != RuleRevision.capture(document, plan.revision.history):
            raise ValueError("Missing or stale project rules")
        self._plan = plan
        self._system = rules.system
        self._members = {item.id: item for item in rules.system.definitions}
        self._items = {node.id for node in document.nodes if node.type == "Item"}
        sheets = document.project_metadata.get(ACTORS_KEY, {})
        self._actors = {node.id: ActorSheet.model_validate(sheets.get(node.id, {}))
                        for node in document.nodes if node.type == "Character"}
        self._party = frozenset(party)
        if self._party - self._actors.keys():
            raise ValueError("Unknown party member")
        self._decisions = {}
        for binding in bindings:
            if binding.slot in self._decisions:
                raise ValueError("Duplicate check")
            self._decisions[binding.slot] = compile_decision(plan, binding)
        self._lock = Lock()
        self._draw = draw
        self._id = str(uuid4())
        self._visit: Visit | None = None
        self._state = PlaybackState()
        self._resources: dict[str, dict[str, int]] = {}
        self._pending: Receipt | None = None
        self._completed: dict[str, Applied] = {}
        self._spent = False

    def enter(self, flow: str, node: str, state: PlaybackState, *, frame: str, child: str | None = None,
              counters: dict[str, dict[str, int]] | None = None) -> Visit:
        """Called only by traversal on actual arrival, not when refreshing the current step."""
        with self._lock:
            if self._pending:
                raise ValueError("Pending check")
            visit = Visit(run_id=self._id, number=self._visit.number + 1 if self._visit else 1,
                          frame=frame, flow=flow, node=node, child=child)
            if counters is not None:
                self._resources = deepcopy(counters)
            self._visit = visit
            self._state = state.model_copy(deep=True)
            self._spent = False
            return visit

    def snapshot(self):
        with self._lock:
            return self._state.model_copy(deep=True), {k: v.copy() for k, v in self._resources.items()}

    def _values(self, key: str):
        sheet = self._actors.get(key)
        if sheet is None:
            raise ValueError("Missing actor")
        return defaults(self._system).with_changes(sheet.overrides).with_changes(self._resources.get(key, {}))

    def _eligible(self, binding: CheckBinding, actor: str, values) -> bool:
        for predicate in binding.requires:
            if isinstance(predicate, FieldTest):
                if not isinstance(self._members.get(predicate.field_id), (Attribute, Derived, Skill, Resource)):
                    raise ValueError("Unknown field")
                allowed = COMPARISONS[predicate.comparison](values.value(predicate.field_id), predicate.value)
            elif isinstance(predicate, PartyTest):
                allowed = (actor in self._party) == predicate.member
            else:
                key = predicate.item_id
                if key not in self._items:
                    raise ValueError("Unknown item")
                holder = self._state.item_holders.get(key)
                if predicate.custody == "party":
                    allowed = holder.kind in {"party", "player"} if holder else key in self._state.inventory_node_ids
                else:
                    allowed = (holder and holder.kind == "character" and holder.node_id == actor
                               and (predicate.custody == "held" or holder.equipped))
            if not allowed:
                return False
        return all(evaluate_playback_condition({"condition_version": 2, "expression": guard.expression},
                                                self._state).status == "true"
                   for guard in self._plan.slots[binding.slot].guards)

    def prepare(self, selection: Selection) -> Trial:
        """A cancelled prompt simply drops this read-only preview; there is no reservation."""
        with self._lock:
            return self._prepare(selection)

    def _prepare(self, selection: Selection) -> Trial:
        visit, actor = selection.visit, selection.actor_id
        decision = self._decisions.get(selection.slot)
        if (visit != self._visit or self._spent or self._pending or not decision
                or (visit.flow, visit.node, visit.child) != (selection.slot[0], decision.source, decision.child)):
            raise ValueError("Stale or unavailable decision")
        binding = decision.binding
        eligible = actor == binding.actor_id if binding.actor_id is not None else actor in self._party
        if not eligible:
            raise ValueError("Ineligible actor")
        check = self._members.get(binding.check_id)
        if not isinstance(check, Check):
            raise ValueError("Missing check")
        values = self._values(actor)
        if not self._eligible(binding, actor, values):
            raise ValueError("Blocked requirement")
        for destination in (binding.success, binding.failure):
            for effect in destination.effects:
                resource = self._members.get(effect.resource_id)
                if not isinstance(resource, Resource):
                    raise ValueError("Not a writable resource")
                if effect.recorded and not check.dice_id:
                    raise ValueError("No recorded roll")
                if effect.operation == "recover" and (
                    not resource.recovery_event or resource.recovery_event.id != effect.event_id
                ):
                    raise ValueError("Unknown recovery event")
        return Trial.prepare(values, check, self._members.get(check.dice_id), binding.target)

    def _resolve(self, command: Command) -> Receipt:
        trial = self._prepare(command)
        result = None
        if trial.dice:
            request = RollRequest(dice=trial.dice, source=command.source, faces=command.faces)
            result = roll(request, self._draw) if self._draw is not None else roll(request)
        elif command.source is not None or command.faces is not None:
            raise ValueError("Deterministic check takes no dice")
        outcome = trial.outcome(result)
        binding = self._decisions[command.slot].binding
        return Receipt(command=command, revision=self._system.revision_id, check_id=binding.check_id,
                       modifier=trial.value, target=trial.target, outcome=outcome,
                       destination=binding.success if outcome.success else binding.failure)

    def submit(self, command: Command) -> Applied:
        """Look up retries before cursor validation. A pending roll excludes competing commands."""
        with self._lock:
            prior = self._completed.get(command.command_id)
            if prior:
                if prior.receipt.command != command:
                    raise ValueError("Command conflict")
                return deepcopy(prior)
            if self._pending and self._pending.command != command:
                raise ValueError("Pending check")
            if not self._pending:
                self._pending = self._resolve(command)
            receipt = self._pending
            path = self._decisions[command.slot].paths[receipt.destination]
            trial = self._plan.trial(self._plan.revision, self._state, path)
            if not trial.success:
                raise BlockedOutcome(receipt)

            # Stage all resource writes alongside the narrative trial. Publish neither on failure.
            actor = command.actor_id
            values = self._values(actor)
            counters = self._resources.get(actor, {}).copy()
            changes = []
            try:
                for step in receipt.destination.effects:
                    key = step.resource_id
                    # Use the dice subtotal already in the receipt, never sample for an effect.
                    if step.recorded:
                        step = step.model_copy(update={"amount": receipt.outcome.roll.total})
                    change = propose_change(self._members[key], values.value(key), values.maximum(key), step)
                    counters[key] = change.after
                    values = values.with_changes({key: change.after})
                    changes.append((key, change))
            except ValueError as exc:
                raise BlockedOutcome(receipt) from exc
            applied = Applied(receipt, tuple(changes), trial.changes)
            self._state = trial.state
            if changes:
                self._resources[actor] = counters
            # Playback changes may contain mutable before/after payloads.
            self._completed[command.command_id] = deepcopy(applied)
            self._spent = True
            self._pending = None
            return applied
