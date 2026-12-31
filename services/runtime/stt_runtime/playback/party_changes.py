"""Preview and apply the same revision-bound edit to a copy of the private run."""

from datetime import datetime, timezone
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field

from ..schemas.game_system import ACTORS_KEY, ActorSheet, DefinitionData, Identifier, Number, Resource, Text
from ..schemas.narrative_state import StateHolderRef
from ..tabletop.actors import defaults
from ..tabletop.campaign import CampaignError, validate_run
from ..tabletop.formulas import FormulaError
from ..tabletop.resources import ResourceAction, ResourceError, propose_change
from .campaign import Progress, campaign_plan
from .effect_application import current_holder, sync_inventory
from .traversal_service import PlaybackSessionService


class Counter(DefinitionData):
    kind: Literal["resource"]
    actor_id: Text
    resource_id: Identifier
    action: ResourceAction


class Transfer(DefinitionData):
    kind: Literal["item"]
    item_id: Text
    holder: StateHolderRef


class Speaker(DefinitionData):
    kind: Literal["speaker"]
    actor_id: Text


Edit = Annotated[Counter | Transfer | Speaker, Field(discriminator="kind")]


class PartyCommand(DefinitionData):
    command_id: UUID
    session_id: UUID
    expected_revision: int = Field(ge=0)
    edit: Edit


class PartyEvent(DefinitionData):
    position: int
    meeting: int
    time: datetime
    scene: str
    edit: Edit
    before: Number | Text | StateHolderRef
    after: Number | Text | StateHolderRef


def actor_values(doc, system, run, actor):
    sheet = ActorSheet.model_validate(doc.project_metadata.get(ACTORS_KEY, {}).get(actor, {}))
    return defaults(system).with_changes(sheet.overrides).with_changes(run.counters[actor])


def _counter(doc, run, edit):
    system = doc.tabletop.system
    resource = next((d for d in system.definitions
                     if isinstance(d, Resource) and d.id == edit.resource_id), None)
    if not resource:
        raise CampaignError("campaign_unknown_resource")
    try:
        values = actor_values(doc, system, run, edit.actor_id)
        change = propose_change(resource, values.value(resource.id), values.maximum(resource.id), edit.action)
    except (ResourceError, FormulaError) as error:
        raise CampaignError("campaign_invalid_amount") from error
    run.counters[edit.actor_id][resource.id] = change.after
    return change.before, change.after


def _transfer(doc, run, edit):
    nodes = {node.id: node.type for node in doc.nodes}
    holder = edit.holder
    if nodes.get(edit.item_id) != "Item" or (holder.node_id and nodes.get(holder.node_id) != holder.kind.capitalize()):
        raise CampaignError("campaign_invalid_holder")
    before = current_holder(run.state, edit.item_id)
    run.state.item_holders[edit.item_id] = holder
    sync_inventory(run.state, edit.item_id, holder)
    return before, holder


def propose_party_change(doc, current: Progress, command: PartyCommand):
    """No client-provided totals, roster, scene or roll outcomes."""
    run = current.run.model_copy(deep=True)
    meeting = run.sessions[-1]
    if current.revision != command.expected_revision:
        raise CampaignError("campaign_revision_stale")
    if run.archived or meeting.ended or meeting.id != command.session_id or current.cursor.pending_check:
        raise CampaignError("campaign_session_inactive")
    edit = command.edit
    if isinstance(edit, Transfer):
        before, after = _transfer(doc, run, edit)
    elif edit.actor_id not in run.counters:
        raise CampaignError("campaign_unknown_member")
    elif isinstance(edit, Speaker):
        before, after = run.active_actor_id or run.party.members[0], edit.actor_id
        run = run.model_copy(update={"active_actor_id": after})
    else:
        before, after = _counter(doc, run, edit)
    if before == after:
        raise CampaignError("campaign_no_change")
    validate_run(doc, run)
    cursor = current.cursor.model_copy(deep=True)
    cursor.state = run.state.model_copy(deep=True)
    if not isinstance(edit, Speaker):
        PlaybackSessionService().refresh_campaign(cursor, campaign_plan(doc, run.flow_id),
                                                   run.party.members, run.counters)
    event = PartyEvent(position=current.trace_count, meeting=meeting.number, time=datetime.now(timezone.utc),
                       scene=cursor.step.title if cursor.step else "", edit=edit, before=before, after=after)
    return Progress(run=run, cursor=cursor, revision=current.revision + 1,
                    trace_count=current.trace_count), event
