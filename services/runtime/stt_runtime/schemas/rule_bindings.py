"""Project-relative references: the containing document supplies the only project scope."""

from graphlib import TopologicalSorter
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .check_binding import CheckBinding
from .narrative_rules import ConditionRule, ConsequenceRule, LocalId
from .narrative_state import NarrativeEffectOwnerRef

RuleSlot = tuple[str, str, str | None, str]

BINDINGS_KEY = "narrative_rule_bindings"


class RuleBinding(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    id: LocalId
    definition_id: str | None = Field(default=None, min_length=1)
    local_rule: ConditionRule | ConsequenceRule | None = None
    kind: Literal["Condition", "Consequence"]
    flow_id: str = Field(min_length=1)
    owner: NarrativeEffectOwnerRef

    @model_validator(mode="after")
    def check_source(self) -> "RuleBinding":
        if (self.definition_id is None) == (self.local_rule is None):
            raise ValueError("Choose exactly one rule source")
        if self.local_rule and self.local_rule.kind != self.kind:
            raise ValueError("Local rule kind mismatch")
        if isinstance(self.local_rule, ConsequenceRule):
            self.local_rule.effects("local")
        return self

    @property
    def slot(self) -> RuleSlot:
        return (self.flow_id, self.owner.owner_kind, self.owner.context_node_id, self.owner.owner_id)


class RuleBindings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: Literal[1]
    bindings: list[RuleBinding]
    checks: list[CheckBinding] = Field(default_factory=list, exclude_if=lambda rows: not rows)

    @classmethod
    def read(cls, metadata: dict) -> "RuleBindings":
        if BINDINGS_KEY not in metadata:
            return cls(version=1, bindings=[])
        return cls.model_validate(metadata[BINDINGS_KEY])

    def usages(self, definition_id: str) -> list[RuleBinding]:
        return [use for use in self.bindings if use.definition_id == definition_id]

    def validate_owners(self, definitions: dict[str, str], slots: dict[RuleSlot, bool]) -> None:
        """Only explicit temporal slots are legal. Never resolve a reference by title."""
        # A missing destination or actor may be repaired, but never lose the source editor.
        if len({check.slot for check in self.checks}) != len(self.checks) or any(
            check.slot not in slots for check in self.checks
        ):
            raise ValueError("Duplicate or unknown check owner")
        used, ids = set(), set()
        dependencies = TopologicalSorter()
        for use in self.bindings:
            if use.id in ids or (use.slot, use.kind) in used:
                raise ValueError("Duplicate rule binding or occupied slot")
            if use.definition_id is not None and definitions.get(use.definition_id) != use.kind:
                raise ValueError("Missing or incompatible rule definition")
            if use.slot not in slots or (use.kind == "Condition" and not slots[use.slot]):
                raise ValueError("Rule owner missing or unsupported in this flow")
            if use.definition_id is not None and use.owner.owner_kind == "node_entry" and use.owner.owner_id in definitions:
                dependencies.add(use.owner.owner_id, use.definition_id)
            ids.add(use.id)
            used.add((use.slot, use.kind))
        # Includes self-bindings and indirect cycles between rule nodes.
        dependencies.prepare()
