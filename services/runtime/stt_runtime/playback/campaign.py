"""Compile only the pinned adventure. Restore an accepted cursor, never replay its rolls."""

from collections import defaultdict
from typing import Literal
from uuid import UUID

from pydantic import Field, model_validator

from ..schemas.game_system import DefinitionData, Text
from ..schemas.playback import PlaybackDefinition, PlaybackSession
from ..schemas.playback_checks import RollInput
from ..schemas.project_document import ProjectDocument
from ..tabletop.campaign import CampaignError, CampaignRun
from .check_run import Receipt
from .rule_plan import compile_rules
from .traversal_service import PlaybackSessionService


class Decision(DefinitionData):
    command_id: UUID
    session_id: UUID
    expected_revision: int = Field(ge=0)
    kind: Literal["transition", "dialogue"]
    owner_id: Text
    check: RollInput | None = None
    allow_visit_threshold: bool = False


class Progress(DefinitionData):
    """The two state views must describe the same accepted decision."""
    revision: int
    trace_count: int = Field(ge=0)
    run: CampaignRun
    cursor: PlaybackSession
    receipt: Receipt | None = None

    @model_validator(mode="after")
    def consistent(self):
        cursor = self.cursor
        if (cursor.project_id != self.run.source.project_id or cursor.id != str(self.run.id)
                or cursor.flow_id != self.run.flow_id or cursor.source_revision != self.run.source.checksum
                or cursor.state != self.run.state):
            raise CampaignError("campaign_cursor_mismatch")
        return self


def _effects(doc, flows):
    """Project bindings just like the authoring Playback adapter, including shared nodes."""
    owners = defaultdict(list)
    for kind, rows in (("node_entry", doc.story_flow_nodes), ("flow_transition", doc.flow_transitions),
                       ("flow_invocation", doc.flow_invocations), ("flow_exit", doc.flow_exits)):
        for row in rows:
            flow = row.source_flow_id if kind == "flow_invocation" else row.flow_id
            if flow in flows:
                owners[kind, row.node_id if kind == "node_entry" else row.id].append(flow)
    effects = {effect.id: effect for effect in doc.narrative_effects}
    for binding in doc.narrative_effect_bindings:
        effect = effects[binding.effect_id]
        kind, key = binding.owner_kind, binding.owner_id
        node = key if kind == "node_entry" else binding.context_node_id
        targets = owners["node_entry", node] if node else owners[kind, key]
        for flow in targets:
            yield dict(id=binding.id if len(targets) == 1 else f"{binding.id}:{flow}",
                       project_id=effect.project_id, flow_id=flow, owner_node_id=node,
                       owner_transition_id=None if node else key, operation=effect.operation,
                       payload=effect.payload, repeatable=effect.repeat_policy == "per_visit",
                       explanation=effect.explanation, authored_effect_id=effect.id,
                       owner_kind=kind, owner_id=key, context_node_id=binding.context_node_id,
                       application_order=binding.application_order)


def campaign_plan(doc: ProjectDocument, root: str):
    """Include callable subflows, but not unrelated drafts from the same adventure."""
    flows = {root}
    while children := {c.target_flow_id for c in doc.flow_invocations if c.source_flow_id in flows} - flows:
        flows.update(children)
    calls = {c.id: c for c in doc.flow_invocations if c.source_flow_id in flows}
    members = [m for m in doc.story_flow_nodes if m.flow_id in flows]
    routes = [r for r in doc.flow_transitions if r.flow_id in flows]
    snapshots = {
        f.id: dict(flow=f.model_dump(exclude={"normalized_name"}),
                   nodes=[m.model_dump() for m in members if m.flow_id == f.id],
                   transitions=[r.model_dump() for r in routes if r.flow_id == f.id])
        for f in doc.story_flows if f.id in flows
    }
    composition = dict(project_id=doc.manifest.project_id, flows=[s["flow"] for s in snapshots.values()],
                       memberships=[m.model_dump() for m in members], transitions=[r.model_dump() for r in routes],
                       invocations=[c.model_dump() for c in calls.values()],
                       exits=[e.model_dump() for e in doc.flow_exits if e.flow_id in flows],
                       bindings=[b.model_dump() for b in doc.flow_exit_bindings if b.invocation_id in calls])
    definition = PlaybackDefinition(
        project_id=doc.manifest.project_id, source_revision=doc.checksum, composition=composition,
        flow_snapshot=snapshots[root], flow_snapshots=list(snapshots.values()),
        canonical_nodes=[n.model_dump(exclude={"created_at", "updated_at"}) for n in doc.nodes],
        dialogue_documents={d.node_id: d.document for d in doc.dialogues},
        quest_documents={q.node_id: q.document for q in doc.quests},
        typed_effect_definitions=list(_effects(doc, flows)))
    return compile_rules(doc, definition, 0)


def first_step(doc, run):
    plan = campaign_plan(doc, run.flow_id)
    service = PlaybackSessionService(id_factory=lambda: str(run.id))
    cursor = service.start(plan.definition, initial_state=run.state, rules=plan,
                           party=run.party.members, counters=run.counters)
    return Progress(revision=0, trace_count=len(cursor.trace), run=run.model_copy(update={"state": cursor.state}), cursor=cursor)


def advance(doc, current: Progress, decision: Decision) -> Progress:
    """A discarded candidate cannot affect the live party, including after a failed commit."""
    run = current.run
    if current.revision != decision.expected_revision:
        raise CampaignError("campaign_revision_stale")
    if run.sessions[-1].id != decision.session_id or run.sessions[-1].ended:
        raise CampaignError("campaign_session_inactive")
    if current.cursor.pending_check:
        raise CampaignError("campaign_pending_check")
    service = PlaybackSessionService()
    checks = service.attach_campaign(current.cursor, campaign_plan(doc, run.flow_id), run.party.members, run.counters)
    dialogue = decision.kind == "dialogue"
    cursor = service.choose(current.cursor.id, None if dialogue else decision.owner_id,
                            dialogue_option_id=decision.owner_id if dialogue else None,
                            source_revision=doc.checksum, check=decision.check,
                            allow_visit_threshold=decision.allow_visit_threshold)
    if len(cursor.trace) == len(current.cursor.trace) and not cursor.pending_check:
        raise CampaignError("campaign_no_progress")
    updated = run.model_copy(update={"state": cursor.state,
                                     "counters": checks.history[-1] if checks else run.counters})
    return Progress(revision=current.revision + 1, trace_count=len(cursor.trace), run=updated, cursor=cursor,
                    receipt=checks.receipt if checks else None)
