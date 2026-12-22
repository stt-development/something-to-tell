"""Dry run only the proposed steps, without creating a session or running entry logic."""

from pydantic import BaseModel, ConfigDict

from ..schemas.narrative_rules import ConsequenceRule
from ..schemas.playback import PlaybackDefinition, PlaybackStateChange
from ..schemas.rule_bindings import RuleBinding
from .effect_application import apply_playback_effects
from .rule_plan import named_effects


class ConsequencePreviewCommand(BaseModel):
    model_config = ConfigDict(extra="forbid")
    definition: PlaybackDefinition
    rule: ConsequenceRule


class StepProblem(BaseModel):
    step_id: str | None
    code: str


class ConsequencePreview(BaseModel):
    changes: list[PlaybackStateChange]
    problems: list[StepProblem]


def preview_consequence(command: ConsequencePreviewCommand) -> ConsequencePreview:
    source = command.definition
    flow = source.flow_snapshot.flow
    if not flow.entry_node_id:
        raise ValueError("Select a flow with an entry")
    # The entry supplies ownership for schema validation only, never a saved binding.
    use = RuleBinding.model_validate({
        "id": "preview", "definition_id": "draft", "flow_id": flow.id, "kind": "Consequence",
        "owner": {"owner_kind": "node_entry", "owner_id": flow.entry_node_id},
    })
    effects = list(named_effects(use, command.rule, source.project_id))
    definition = PlaybackDefinition.model_validate({
        **source.model_dump(), "typed_effect_definitions": effects,
    })
    result = apply_playback_effects(definition, source.initial_state, [effect.id for effect in effects])
    return ConsequencePreview(
        changes=result.changes,
        problems=[StepProblem(step_id=fact.effect_id, code=fact.code) for fact in result.facts],
    )
