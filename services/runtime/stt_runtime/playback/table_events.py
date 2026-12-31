"""GM-only random events. Resolve against pinned definitions and current party state."""

from datetime import datetime, timezone
from typing import Literal
from uuid import UUID

from pydantic import Field

from ..schemas.game_system import Check, DefinitionData, Dice, Labels, Number, Resource, RollTable, Text, Trap
from ..tabletop.campaign import CampaignError, validate_run
from ..tabletop.checks import Trial
from ..tabletop.dice import Roll, RollRequest, roll
from ..tabletop.resources import ResourceAction, propose_change
from .campaign import campaign_plan
from .party_changes import actor_values
from .traversal_service import PlaybackSessionService


class TableCommand(DefinitionData):
    command_id: UUID
    session_id: UUID
    expected_revision: int = Field(ge=0)
    node_id: Text
    action: Literal["table", "detect", "disarm"]
    actor: Text | None = None
    faces: tuple[Number, ...] | None = Field(default=None, min_length=1, max_length=20)


class TableEvent(DefinitionData):
    time: datetime
    scene: str
    title: str
    action: Literal["table", "detect", "disarm"]
    roll: Roll | None
    text: str = ""
    actor: str = ""
    check: Labels | None = None
    total: int | None = None
    comparison: str = ""
    target: int | None = None
    success: bool | None = None
    resource: Labels | None = None
    before: int | None = None
    after: int | None = None


def _spec(system, trap, action):
    members = {d.id: d for d in system.definitions}
    check = members.get(action.check)
    resource = members.get(trap.resource)
    if not isinstance(check, Check) or not isinstance(resource, Resource) or (
            (check.target == "caller") != (action.target is not None)):
        raise CampaignError("campaign_trap_definition")
    return check, members.get(check.dice_id), resource


def tools_for(doc, progress):
    """Offer reusable tables everywhere; only expose the current trap and its next check."""
    tables = []
    current = None
    for node in doc.nodes:
        if node.type != "Event":
            continue
        if "stt_table" in node.metadata:
            tables.append(dict(id=node.id, title=node.title, sides=node.metadata["stt_table"]["sides"]))
        if node.id != progress.cursor.current_node_id or "stt_trap" not in node.metadata:
            continue
        trap = Trap.model_validate(node.metadata["stt_trap"])
        status = progress.run.traps.get(node.id, "hidden")
        current = dict(id=node.id, status=status)
        if status in ("hidden", "detected"):
            try:
                spec = trap.detect if status == "hidden" else trap.disarm
                check, dice, resource = _spec(doc.tabletop.system, trap, spec)
                current.update(check=check.name, target=spec.target, loss=trap.loss, resource=resource.name,
                               dice=dice and dict(count=dice.count, sides=dice.sides, manual=dice.manual_allowed))
            except CampaignError:
                current["status"] = "invalid"
    return dict(tables=tables, trap=current)


def _draw(dice, faces):
    if not dice:
        if faces is not None:
            raise CampaignError("campaign_invalid_roll")
        return None
    request = RollRequest(dice=dice, source="manual" if faces is not None else "virtual", faces=faces)
    return roll(request)


def resolve(doc, progress, command):
    run, cursor = progress.run, progress.cursor
    meeting = run.sessions[-1]
    if progress.revision != command.expected_revision:
        raise CampaignError("campaign_revision_stale")
    if run.archived or meeting.ended or meeting.id != command.session_id or cursor.pending_check:
        raise CampaignError("campaign_session_inactive")
    node = next((n for n in doc.nodes if n.id == command.node_id and n.type == "Event"), None)
    if not node:
        raise CampaignError("campaign_table_unavailable")
    meta = dict(time=datetime.now(timezone.utc), scene=cursor.step.title if cursor.step else "",
                title=node.title, action=command.action)
    updated = progress.model_copy(update={"revision": progress.revision + 1, "receipt": None})
    if command.action == "table":
        if command.actor or "stt_table" not in node.metadata:
            raise CampaignError("campaign_table_unavailable")
        table = RollTable.model_validate(node.metadata["stt_table"])
        dice = Dice(id="table", kind="dice", name={"en":"Table", "ru":"Таблица"},
                    count=1, sides=table.sides, manual_allowed=True, mode="sum")
        result = _draw(dice, command.faces)
        band = next(row for row in table.rows if row.low <= result.total <= row.high)
        return updated, TableEvent(**meta, roll=result, text=band.text)

    expected = {"detect":"hidden", "disarm":"detected"}[command.action]
    if (node.id != cursor.current_node_id or "stt_trap" not in node.metadata
            or run.traps.get(node.id, "hidden") != expected or command.actor not in run.party.members):
        raise CampaignError("campaign_trap_unavailable")
    trap = Trap.model_validate(node.metadata["stt_trap"])
    spec = trap.detect if command.action == "detect" else trap.disarm
    system = doc.tabletop.system
    check, dice, resource = _spec(system, trap, spec)
    actor = command.actor
    values = actor_values(doc, system, run, actor)
    trial = Trial.prepare(values, check, dice, spec.target)
    # Prepare the failure branch before sampling. Invalid resource changes cannot consume a draw.
    change = propose_change(resource, values.value(resource.id), values.maximum(resource.id),
                            ResourceAction(operation="decrease", amount=trap.loss))
    failed = run.model_copy(deep=True)
    failed.counters[actor][resource.id] = change.after
    validate_run(doc, failed)
    failure_cursor = cursor.model_copy(deep=True)
    PlaybackSessionService().refresh_campaign(failure_cursor, campaign_plan(doc, run.flow_id),
                                               run.party.members, failed.counters)
    outcome = trial.outcome(_draw(dice, command.faces))
    status = "detected" if command.action == "detect" else "disarmed"
    if not outcome.success:
        run, cursor, status = failed, failure_cursor, "triggered"
        meta.update(resource=resource.name, before=change.before, after=change.after)
    run = run.model_copy(update={"traps": {**run.traps, node.id:status}})
    event = TableEvent(**meta, actor=next(n.title for n in doc.nodes if n.id == actor),
                       check=check.name, comparison=check.comparison, total=outcome.total,
                       target=trial.target, roll=outcome.roll, success=outcome.success)
    return updated.model_copy(update={"run": run, "cursor": cursor}), event
