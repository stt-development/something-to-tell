"""Lower only bindings whose Playback boundary exists in the common Ink/Yarn IR."""

from collections import Counter
from hashlib import sha256

from pydantic import TypeAdapter

from ..schemas.export import (
    ExportDiagnosticV1, ExportNarrativeEffectBindingV1, ExportNarrativeEffectV1,
    ExportOwnerV1, ExportProjectionV1,
)
from ..schemas.narrative_rules import ConditionRule

_EFFECT = TypeAdapter(ExportNarrativeEffectV1)


def lower_rules(source: ExportProjectionV1, diagnostics: list[ExportDiagnosticV1]) -> ExportProjectionV1:
    """Never mutate a portable export or approximate a flow-specific rule globally."""
    if not source.narrative_state.rule_bindings:
        return source
    result = source.model_copy(deep=True)
    state = result.narrative_state
    flows = result.story_flows
    occurrences = Counter(m.node_id for m in flows.memberships)
    definitions = {node.id: node.rule for node in result.nodes}
    guards = {("flow_transition", None, t.id): t for t in flows.transitions}
    guards.update({("flow_invocation", None, t.id): t for t in flows.invocations})
    guards.update({("dialogue_option", d.node_id, option.id): option for d in result.dialogues
                   for element in d.document.elements if element.kind == "choice" for option in element.options})
    order = max((b.application_order for b in state.bindings), default=-1) + 1
    reserved = {record.id for record in [*state.bindings, *state.effects]}
    for use in state.rule_bindings:
        _, kind, context, key = use.slot
        node = key if kind == "node_entry" else context
        rule = use.local_rule or definitions.get(use.definition_id)

        def block(reason):
            owner_kind = {"node_entry": "node", "quest_outcome": "quest_branch"}.get(kind, kind)
            diagnostics.append(ExportDiagnosticV1(
                code=f"export.rule.{reason}", severity="error",
                message_key=f"export.diagnostic.rule-{reason}",
                owner=ExportOwnerV1(kind=owner_kind, id=key, context_id=context),
                parameters={"binding": use.id, "flow": use.flow_id},
            ))

        if not rule or rule.kind != use.kind:
            block("missing")
        elif node and occurrences[node] != 1:
            block("shared")
        elif kind.startswith("quest_") or (kind == "flow_transition" and getattr(
                guards.get((kind, context, key)), "quest_branch_id", None)):
            # IR exposes branch and route as separate choices, not one atomic decision.
            block("quest")
        elif isinstance(rule, ConditionRule):
            owner = guards.get((kind, context, key))
            if owner is None:
                block("entry")
                continue
            inline = owner.condition.strip()
            expression = f"({inline}) and ({rule.expression})" if inline else rule.expression
            if kind == "dialogue_option":
                owner.condition = expression
            else:
                records = flows.transitions if kind == "flow_transition" else flows.invocations
                records[records.index(owner)] = owner.model_copy(update={"condition": expression})
        else:
            for step in rule.effects(result.project.id):
                # Generated scripts skip repeated effects and cannot roll back a failed transfer.
                if step.repeat_policy != "per_visit" or step.operation == "transfer_item":
                    block("atomic")
                    break
                identity = "rule:" + sha256(f"{use.id}\0{step.id}".encode()).hexdigest()
                if identity in reserved:
                    block("collision")
                    break
                reserved.add(identity)
                payload = step.model_dump(exclude={"project_id"})
                state.effects.append(_EFFECT.validate_python({**payload, "id": identity}))
                state.bindings.append(ExportNarrativeEffectBindingV1(
                    id=identity, effect_id=identity, owner_kind=kind, owner_id=key,
                    context_node_id=context, application_order=order,
                ))
                order += 1
    return result
