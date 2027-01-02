"""Bridge frontend playback revisions to one runtime-owned rule snapshot."""

from dataclasses import replace

from ..playback.rule_plan import compile_rules
from ..schemas.playback import PlaybackCanonicalNode
from ..schemas.rule_bindings import BINDINGS_KEY, RuleBindings
from ..schemas.rule_usage import usages
from .errors import ProjectSessionError
from .scoped_uow import project_unit_of_work


def capture_rules(registry, session_id, definition):
    """Avoid loading a full graph for a legacy project without bindings."""
    if not session_id:
        return None
    with registry._guard:
        active = registry._require_session(session_id)
    with active.write_guard:
        if active.state.project_id != definition.project_id:
            raise ProjectSessionError("rule_project_mismatch")
        with project_unit_of_work(active.session_factory, active.manifest) as uow:
            project = uow.projects.get(definition.project_id)
            if BINDINGS_KEY not in project.metadata:
                return None
        doc = registry._load_document(active)
        history = active.history.summary().history_revision
        return doc, history


def rule_token(capture):
    if not capture:
        return None
    doc, history = capture
    return f"{doc.checksum}:{history}"


def resolve_playback(capture, definition, draft_root=None):
    """Bind the plan to the working checksum, retaining the UI's inspect/choose token."""
    if rule_token(capture) != definition.rule_token:
        raise ProjectSessionError("rule_snapshot_stale")
    if not capture:
        return definition, None
    doc, history = capture
    root = definition.flow_snapshot
    isolated = None
    if draft_root is not None:
        composition = definition.composition
        if (len(root.nodes) != 1 or root.nodes[0].id != "draft-member"
                or root.transitions or (composition and (composition.invocations or composition.exits
                    or composition.bindings or composition.transitions))):
            raise ValueError("Expected an isolated playtest")
        # The builder supplies a membership-only composition even for an isolated draft.
        definition = definition.model_copy(update={"composition": None})
        isolated = (root.flow.id, root.flow.entry_node_id)
    flows = {s.flow.id for s in definition.flow_snapshots or [root]}
    rules = RuleBindings.read(doc.project_metadata)
    checked = any(c.flow_id in flows and (not isolated or isolated == (c.flow_id, c.context_node_id))
                  for c in rules.checks)
    selected = {b.id for b in rules.bindings
                if b.flow_id in flows and (not isolated or isolated == (
                    b.flow_id, b.owner.context_node_id or (
                        b.owner.owner_id if b.owner.owner_kind == "node_entry" else None)))}
    if not selected and not checked:
        return definition, None
    targets = {ref.node for source in usages(doc) if any(b.id in selected for b in source.consumers)
               for ref in source.references}
    # A referenced item or character need not have an executable flow membership.
    data = definition.model_dump()
    targets.difference_update(node.id for node in definition.canonical_nodes)
    for node in doc.nodes:
        if node.id in targets:
            data["canonical_nodes"].append(PlaybackCanonicalNode.model_validate(
                node.model_dump(exclude={"created_at", "updated_at"})).model_dump())
    for name in ("dialogue", "quest"):
        for record in getattr(doc, name + "s"):
            if record.node_id in targets:
                data[name + "_documents"][record.node_id] = record.document.model_dump()
    data["source_revision"] = doc.checksum
    plan = compile_rules(doc, type(definition).model_validate(data), history, isolated=isolated)
    prepared = plan.definition.model_copy(update={"source_revision": definition.source_revision})
    return prepared, replace(plan, definition=prepared)
