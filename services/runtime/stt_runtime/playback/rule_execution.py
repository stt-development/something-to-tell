"""Map Playback choices to the exact ordered boundaries in a resolved rule plan."""

from ..schemas.playback import PlaybackChoice, PlaybackEffectApplication, PlaybackFact, PlaybackState
from ..schemas.rule_bindings import RuleSlot
from .rule_plan import RulePlan, Trial


def route_path(plan: RulePlan, flow: str, choice: PlaybackChoice) -> list[RuleSlot]:
    path: list[RuleSlot] = []
    if choice.operation == "call":
        path.append((flow, "flow_invocation", None, choice.transition_id))
    else:
        root = plan.definition
        snapshots = root.flow_snapshots or [root.flow_snapshot]
        route = next(t for snapshot in snapshots if snapshot.flow.id == flow
                     for t in snapshot.transitions if t.id == choice.transition_id)
        branch = route.metadata.get("quest_branch_id")
        if isinstance(branch, str):
            for kind in ("quest_branch", "quest_outcome"):
                key = flow, kind, route.source_node_id, branch
                if key in plan.slots:
                    path.append(key)
        path.append((flow, "flow_transition", None, route.id))
    path.append((choice.target_flow_id or flow, "node_entry", None, choice.target_node_id))
    return path


def preview_routes(plan: RulePlan, flow: str, state: PlaybackState, choices: list[PlaybackChoice]) -> bool:
    """A selected route with a failing destination must not activate a fallback."""
    selected = False
    for choice in choices:
        path = route_path(plan, flow, choice)
        if any(c.slot == path[0] for c in plan.checks):
            # The actual target is unknown until submission. Only the decision guard applies here.
            choice.eligible = True
            selected = True
            continue
        trial = plan.trial(plan.revision, state, path)
        choice.effect_ids = [identity for key in path for identity in plan.slots[key].effect_ids]
        failed = next((result for _, _, result in trial.checks if result.status != "true"), None)
        if failed:
            choice.condition_result = failed
            choice.disabled_reason = failed.expression
        elif trial.facts:
            choice.disabled_reason = trial.facts[0].message
        elif trial.checks:
            choice.condition_result = trial.checks[-1][2]
        choice.eligible = trial.success
        if not choice.is_default and (trial.success or trial.facts or trial.failed_slot == path[-1]):
            selected = True
    return selected


def application_for(trial: Trial, state: PlaybackState) -> PlaybackEffectApplication:
    """Do not publish partial effects when a later boundary rejects the path."""
    facts = list(trial.facts)
    if trial.failed_slot and not facts:
        flow, kind, context, owner = trial.failed_slot
        facts = [PlaybackFact(
            code="invalid_entry", level="error", flow_id=flow,
            node_id=owner if kind == "node_entry" else context,
            message=f"Required: {guard.expression}", action="Check the condition and current state.",
        ) for _, guard, result in trial.checks if result.status != "true"]
    return PlaybackEffectApplication(
        success=trial.success, state_before=state, state_after=trial.state, facts=facts,
        changes=list(trial.changes), applied_effect_ids=[change.effect_id for change in trial.changes],
    )
