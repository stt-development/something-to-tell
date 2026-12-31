"""Versioned project-owned checks, independent of the playback service."""

from typing import Annotated, Literal

from pydantic import Field, model_validator

from .game_system import DefinitionData, Identifier, Number, Text
from ..tabletop.resources import ResourceAction


class FieldTest(DefinitionData):
    kind: Literal["field"]
    field_id: Identifier
    comparison: Literal["<", "<=", "=", ">=", ">"]
    value: Number


class ItemTest(DefinitionData):
    kind: Literal["item"]
    item_id: Text
    custody: Literal["held", "equipped", "party"]


class PartyTest(DefinitionData):
    kind: Literal["party"]
    member: bool = Field(strict=True)


Predicate = Annotated[FieldTest | ItemTest | PartyTest, Field(discriminator="kind")]


class ResourceStep(ResourceAction):
    resource_id: Identifier
    recorded: bool = Field(default=False, strict=True)

    @model_validator(mode="after")
    def validate_inputs(self):
        # Reject malformed inputs before any draw. Actual counter bounds are run-dependent.
        if (self.operation == "recover") != (self.event_id is not None):
            raise ValueError("Only recovery requires an event")
        if self.recorded:
            if self.amount is not None or self.operation not in ("increase", "decrease", "set"):
                raise ValueError("Choose either a fixed amount or the recorded roll")
            return self
        if (self.operation in ("set", "increase", "decrease")) != (self.amount is not None):
            raise ValueError("Unexpected or missing amount")
        if self.operation in ("increase", "decrease") and self.amount < 0:
            raise ValueError("Expected a non-negative amount")
        return self


class Destination(DefinitionData):
    kind: Literal["node", "element", "route", "end"]
    id: Text | None = None
    effects: tuple[ResourceStep, ...] = Field(default=(), max_length=64)

    @model_validator(mode="after")
    def explicit_end(self):
        if (self.kind == "end") != (self.id is None):
            raise ValueError("Only an explicit ending omits its destination")
        return self


class CheckBinding(DefinitionData):
    version: Literal[1] = 1
    flow_id: Text
    owner_kind: Literal["flow_transition", "dialogue_option", "quest_branch"]
    owner_id: Text
    context_node_id: Text | None = None
    check_id: Identifier
    # None means the operator must select a current party member.
    actor_id: Text | None = None
    target: Number | None = None
    requires: tuple[Predicate, ...] = Field(default=(), max_length=64)
    success: Destination
    failure: Destination

    @property
    def slot(self) -> tuple[str, str, str | None, str]:
        return self.flow_id, self.owner_kind, self.context_node_id, self.owner_id


def resolve_scope(binding: CheckBinding, members, routes, dialogues, quests) -> tuple[str, str | None]:
    """Apply identical temporal boundaries to project authoring and rehearsal snapshots."""
    _, kind, context, owner = binding.slot
    children = set()
    child = None
    if kind == "flow_transition":
        route = routes.get(owner)
        if (context is not None or not route or route.is_default or route.kind not in ("optional", "branch")
                or route.metadata.get("quest_branch_id") or route.metadata.get("automatic")):
            raise ValueError("Expected a deliberate transition")
        source = route.source_node_id
    else:
        if context not in members:
            raise ValueError("Missing canonical context")
        source = context
        if kind == "dialogue_option":
            dialogue = dialogues.get(context)
            elements = dialogue.elements if dialogue else []
            children = {element.id for element in elements}
            child = next((e.id for e in elements if e.kind == "choice"
                          and any(option.id == owner for option in e.options)), None)
        else:
            quest = quests.get(context)
            child = next((s.id for s in quest.stages if any(b.id == owner for b in s.branches)), None) if quest else None
            if not any(r.source_node_id == source and r.metadata.get("quest_stage_id") == child
                       and r.metadata.get("quest_branch_id") == owner and not r.is_default
                       and r.kind != "return" and not r.metadata.get("automatic") for r in routes.values()):
                raise ValueError("Quest branch has no playable route")
        if child is None:
            raise ValueError("Missing decision context")

    for dest in (binding.success, binding.failure):
        if dest.kind == "end":
            continue
        if kind == "flow_transition" and dest.kind == "node" and dest.id in members:
            continue
        if kind == "dialogue_option" and dest.kind == "element" and dest.id in children:
            continue
        if kind == "quest_branch" and dest.kind == "route":
            route = routes.get(dest.id)
            if (route and route.source_node_id == source and not route.is_default and route.kind != "return"
                    and not route.metadata.get("automatic") and route.metadata.get("quest_stage_id") == child
                    and route.metadata.get("quest_branch_id") == owner):
                continue
        raise InvalidOutcome("Invalid outcome destination")
    return source, child


class MissingActor(ValueError):
    """The assigned character no longer exists."""


class InvalidOutcome(ValueError):
    """A destination or resource operation must be repaired."""


def validate_check(document, binding: CheckBinding) -> None:
    """Only writes require all external IDs to resolve; stale references remain repairable."""
    rules = document.tabletop
    if not rules:
        raise ValueError("No project system")
    members = {d.id: d for d in rules.system.definitions}
    nodes = {n.id: n.type for n in document.nodes}
    check = members.get(binding.check_id)
    if not check or check.kind != "check" or (check.target == "caller") != (binding.target is not None):
        raise ValueError("Invalid check or threshold")
    if binding.actor_id is not None and nodes.get(binding.actor_id) != "Character":
        raise MissingActor("Missing actor")
    for test in binding.requires:
        if isinstance(test, FieldTest):
            field = members.get(test.field_id)
            if not field or field.kind not in ("attribute", "derived", "skill", "resource"):
                raise ValueError("Invalid field")
        if isinstance(test, ItemTest) and nodes.get(test.item_id) != "Item":
            raise ValueError("Missing item")
    for dest in (binding.success, binding.failure):
        for step in dest.effects:
            resource = members.get(step.resource_id)
            if not resource or resource.kind != "resource" or (step.recorded and not check.dice_id):
                raise InvalidOutcome("Invalid resource change")
            if step.operation == "recover" and (
                not resource.recovery_event or resource.recovery_event.id != step.event_id
            ):
                raise InvalidOutcome("Missing recovery event")
    resolve_scope(binding, {n.node_id for n in document.story_flow_nodes if n.flow_id == binding.flow_id},
                  {r.id: r for r in document.flow_transitions if r.flow_id == binding.flow_id},
                  {d.node_id: d.document for d in document.dialogues},
                  {q.node_id: q.document for q in document.quests})
