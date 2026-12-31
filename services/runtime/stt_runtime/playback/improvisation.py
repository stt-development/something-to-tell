"""Private table operations. Rehearse on a copy; never edit a rule or award a skipped check."""

from dataclasses import replace
from datetime import datetime, timezone
from typing import Literal
from uuid import UUID

from pydantic import Field, model_validator

from ..schemas.game_system import DefinitionData, Text
from ..tabletop.campaign import CampaignError
from .campaign import Progress, campaign_plan
from .rule_execution import route_path
from .traversal_service import PlaybackSessionService


class ImprovCommand(DefinitionData):
    command_id: UUID
    session_id: UUID
    expected_revision: int = Field(ge=0)
    action: Literal["jump", "return", "override", "action", "note"]
    target: Text | None = None
    text: Text | None = Field(default=None, max_length=4000, repr=False)

    @model_validator(mode="after")
    def required(self):
        if (self.action in ("jump", "override")) != bool(self.target):
            raise ValueError("Unexpected or missing target")
        if (self.action != "return") != bool(self.text):
            raise ValueError("Unexpected or missing explanation")
        return self


class Entry(DefinitionData):
    position: int
    meeting: int
    time: datetime
    scene: str
    text: str = Field(repr=False)


class Intervention(Entry):
    action: Literal["jump", "return", "override", "action"]
    destination: str
    skipped: list[str]
    effects: list[str]
    frames_before: list[str]
    frames_after: list[str]


def destinations(doc, cursor):
    """A direct detour never invents a cross-flow invocation."""
    flow = cursor.current_flow_id or cursor.flow_id
    labels = {n.id: n.title for n in doc.nodes}
    return [dict(id=m.node_id, name=labels[m.node_id])
            for m in sorted(doc.story_flow_nodes, key=lambda row: row.presentation_order)
            if m.flow_id == flow and m.node_id != cursor.current_node_id and m.node_id in labels]


def _override(service, cursor, rules, owner, skipped):
    step = cursor.step
    flow = cursor.current_flow_id or cursor.flow_id
    dialogue = step.dialogue if step and step.dialogue and not step.dialogue.complete else None
    if not step or cursor.status == "ended":
        raise CampaignError("campaign_invalid_detour")
    if dialogue:
        choice = next((o for o in dialogue.options if o.option_id == owner), None)
        path = [(flow, "dialogue_option", step.node_id, owner)]
    else:
        choice = next((c for c in step.choices if c.transition_id == owner), None)
        path = route_path(rules, flow, choice) if choice else []
    if not choice or choice.eligible:
        raise CampaignError("campaign_invalid_detour")
    # Remove guards only along the chosen path. Effect preconditions and exit bindings still apply.
    slots = dict(rules.slots)
    for key in path:
        slot = slots[key]
        skipped.extend(g.expression for g in slot.guards)
        slots[key] = replace(slot, guards=())
    if choice.check:
        skipped.append(choice.check.name)
    if choice.condition:
        skipped.append(choice.condition)
    choice.eligible = True
    return service.gm_override(cursor, replace(rules, slots=slots), owner, dialogue=bool(dialogue))


def propose(doc, current, command, bookmark=None):
    run = current.run
    meeting = run.sessions[-1]
    if current.revision != command.expected_revision:
        raise CampaignError("campaign_revision_stale")
    if run.archived or meeting.ended or meeting.id != command.session_id:
        raise CampaignError("campaign_session_inactive")
    cursor = current.cursor.model_copy(deep=True)
    metadata = dict(position=current.trace_count, meeting=meeting.number, time=datetime.now(timezone.utc),
                    scene=cursor.step.title if cursor.step else "", text=(command.text or "").strip())
    revision = current.revision + 1
    if command.action == "note":
        return current.model_copy(update={"revision": revision, "receipt": None}), Entry(**metadata)
    skipped, changes = [], []
    names = {flow.id: flow.name for flow in doc.story_flows}
    if command.action != "action":
        if cursor.pending_check or not cursor.current_node_id:
            raise CampaignError("campaign_invalid_detour")
        rules = campaign_plan(doc, run.flow_id)
        service = PlaybackSessionService()
        if command.action == "return":
            if bookmark is None:
                raise CampaignError("campaign_invalid_detour")
            # Restore only navigation. Transfers, rolls and other progress since departure survive.
            for field in ("current_flow_id", "current_node_id", "call_stack", "dialogue_path",
                          "terminal_exit", "step", "status", "facts"):
                setattr(cursor, field, getattr(bookmark.cursor, field))
            run = run.model_copy(update={"detour_revision": None})
        elif command.action == "jump":
            if command.target not in {d["id"] for d in destinations(doc, cursor)}:
                raise CampaignError("campaign_invalid_detour")
            flow = cursor.current_flow_id or cursor.flow_id
            key = flow, "node_entry", None, command.target
            if key not in rules.slots:
                raise CampaignError("campaign_invalid_detour")
            if cursor.step:
                dialogue = cursor.step.dialogue
                choices = dialogue.options if dialogue and not dialogue.complete else cursor.step.choices
                skipped.extend(c.check.name for c in choices if c.check)
                skipped.extend(c.condition for c in choices if c.condition)
            trial = rules.trial(rules.revision, cursor.state, [key])
            if not trial.success:
                raise CampaignError("campaign_invalid_detour")
            changes.extend(trial.changes)
            changes.extend(service.gm_arrival(cursor, rules, command.target, trial.state))
            if run.detour_revision is None:
                run = run.model_copy(update={"detour_revision": current.revision})
        else:
            changes = _override(service, cursor, rules, command.target, skipped)
        service.refresh_campaign(cursor, rules, run.party.members, run.counters)
        run = run.model_copy(update={"state": cursor.state})
    event = Intervention(**metadata, action=command.action, destination=cursor.step.title if cursor.step else "",
                         skipped=list(dict.fromkeys(skipped)), effects=[c.explanation for c in changes],
                         frames_before=[names[f.callee_flow_id] for f in current.cursor.call_stack],
                         frames_after=[names[f.callee_flow_id] for f in cursor.call_stack])
    return Progress(run=run, cursor=cursor, revision=revision, trace_count=current.trace_count), event
