"""Compile deliberate tabletop choices against the same snapshot as narrative rules."""

from dataclasses import dataclass

from ..schemas.check_binding import CheckBinding, Destination, resolve_scope
from ..schemas.rule_bindings import RuleSlot
from .rule_plan import RulePlan


@dataclass(frozen=True)
class Decision:
    binding: CheckBinding
    source: str
    child: str | None
    paths: dict[Destination, tuple[RuleSlot, ...]]


def compile_decision(plan: RulePlan, binding: CheckBinding) -> Decision:
    """Resolve both paths before any command. Quest-owned routes cannot roll separately."""
    flow, kind, context, owner = binding.slot
    if not plan.slots.get(binding.slot) or not flow or not owner:
        raise ValueError("Unknown decision owner")
    definition = plan.definition
    snapshots = definition.flow_snapshots or [definition.flow_snapshot]
    snapshot = next((s for s in snapshots if s.flow.id == flow), None)
    if not snapshot:
        raise ValueError("Unknown flow")
    members = {n.node_id for n in snapshot.nodes}
    routes = {route.id: route for route in snapshot.transitions}
    if plan.isolated and kind == "quest_branch":
        # A quest playtest stops at its exit. Validate the real route but do not enter another node.
        routes = {r.id: r for r in plan.check_document.flow_transitions if r.flow_id == flow}
    source, child = resolve_scope(binding, members, routes, definition.dialogue_documents, definition.quest_documents)
    paths = {}
    for dest in (binding.success, binding.failure):
        path = [binding.slot]
        if kind == "quest_branch":
            outcome = flow, "quest_outcome", context, owner
            if outcome in plan.slots:
                path.append(outcome)
        if dest.kind == "end":
            pass
        elif dest.kind == "node":
            path.append((flow, "node_entry", None, dest.id))
        elif dest.kind == "element":
            path.extend(plan.dialogue_arrival(flow, context, dest.id))
        elif kind == "quest_branch" and dest.kind == "route":
            route = routes.get(dest.id)
            if not plan.isolated:
                path.extend([(flow, "flow_transition", None, route.id),
                         (flow, "node_entry", None, route.target_node_id)])
        else:
            raise ValueError("Invalid outcome destination")
        if any(slot not in plan.slots for slot in path):
            raise ValueError("Missing outcome boundary")
        paths[dest] = tuple(path)
    return Decision(binding, source, child, paths)
