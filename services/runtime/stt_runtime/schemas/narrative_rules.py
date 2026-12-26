"""Versioned, inert definitions owned by a canonical node, never by a placement."""

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, model_validator

from .narrative_state import NarrativeEffectDefinition

RULE_KEY = "narrative_rule"
LocalId = Annotated[str, Field(min_length=1, max_length=128, pattern=r"^[a-zA-Z0-9_-]+$")]
_EFFECT = TypeAdapter(NarrativeEffectDefinition)


class RuleRecord(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    version: Literal[1]


class ConditionRule(RuleRecord):
    kind: Literal["Condition"]
    expression: str = Field(min_length=1, max_length=2048)
    clause_ids: list[LocalId] = Field(min_length=1, max_length=128)

    @model_validator(mode="after")
    def check_expression(self) -> "ConditionRule":
        # Import the grammar only for projects that actually contain rules.
        from ..playback.condition_language import validate_rule_expression

        if len(set(self.clause_ids)) != len(self.clause_ids):
            raise ValueError("Duplicate condition clause id")
        if validate_rule_expression(self.expression) != len(self.clause_ids):
            raise ValueError("Each condition leaf requires one stable id")
        return self


class ConsequenceRule(RuleRecord):
    kind: Literal["Consequence"]
    steps: list[dict[str, Any]] = Field(min_length=1, max_length=128)

    def effects(self, project_id: str) -> list[NarrativeEffectDefinition]:
        """Inherit project identity so a portable copy never references the source project."""
        result = []
        seen = set()
        for step in self.steps:
            if "project_id" in step:
                raise ValueError("Effect projects are inherited from the rule node")
            effect = _EFFECT.validate_python({**step, "project_id": project_id}, strict=True)
            if effect.id in seen:
                raise ValueError("Duplicate consequence step id")
            seen.add(effect.id)
            result.append(effect)
        return result


_RULE = TypeAdapter(Annotated[ConditionRule | ConsequenceRule, Field(discriminator="kind")])


def read_rule(project_id: str, kind: str, metadata: dict[str, Any]) -> ConditionRule | ConsequenceRule | None:
    """Legacy requirement/outcome fields are descriptive even if they look executable."""
    if RULE_KEY not in metadata:
        return None
    rule = _RULE.validate_python(metadata[RULE_KEY])
    if rule.kind != kind or metadata.get("kind", kind) != kind:
        raise ValueError("Rule must belong to a matching canonical node")
    if isinstance(rule, ConsequenceRule):
        rule.effects(project_id)
    return rule
