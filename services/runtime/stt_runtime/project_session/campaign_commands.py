"""Private campaign commands. Return only after the transaction (including its lease check) commits."""

from datetime import datetime, timezone
from hashlib import sha256
from typing import Literal
from uuid import UUID

from pydantic import Field, model_validator

from ..playback.campaign import Decision, Progress, advance, first_step
from ..playback.improvisation import Entry, ImprovCommand, propose
from ..playback.table_events import TableCommand, resolve
from ..playback.party_changes import PartyCommand, propose_party_change
from ..schemas.game_system import DefinitionData, Text
from ..tabletop.encounter import EncounterCommand, EncounterEvent, begin
from ..tabletop.dice import Roll, RollRequest, roll
from ..tabletop.campaign import CampaignError, Party
from .campaign import recover_adventure, stage_campaign
from .campaign_timeline import Correction, Pending, Timeline
from .campaign_store import Journal, transaction
from .remote_store import document_in_session, manifest_for, row_for


class Start(DefinitionData):
    command_id: UUID
    expected_checksum: str
    flow_id: Text
    party: Party


class Meeting(DefinitionData):
    command_id: UUID
    expected_revision: int = Field(ge=0)
    session_id: UUID
    action: Literal["begin", "end"]


class Correct(DefinitionData):
    command_id: UUID
    expected_revision: int = Field(ge=0)
    session_id: UUID
    action: Literal["undo", "redo"]


class FreeRoll(DefinitionData):
    command_id: UUID
    expected_revision: int = Field(ge=0)
    session_id: UUID
    request: RollRequest

    @model_validator(mode="after")
    def check_pair(self):
        dice = self.request.dice
        if dice.mode != "sum" and dice.count != 2:
            raise ValueError("advantage and disadvantage require two dice")
        return self


class DiceEvent(DefinitionData):
    """Trace position orders free rolls without inventing a traversal step."""
    position: int
    meeting: int
    time: datetime
    scene: str
    sides: int
    mode: Literal["sum", "highest", "lowest"]
    roll: Roll


class ReceiptIndex(DefinitionData):
    run_id: UUID
    revision: int = Field(ge=0)
    request_hash: str
    command: Start | Decision | Meeting | FreeRoll | PartyCommand | Correct | EncounterCommand | TableCommand | None


def _digest(command, run_id):
    return sha256(f"{run_id}:{command.model_dump_json()}".encode()).hexdigest()


def _turn(run_id, revision):
    return f"turn:{run_id}:{revision:020d}"


def _read(journal: Journal, run_id: UUID, revision=None):
    return _load(journal, run_id, revision)[0]


def _load(journal: Journal, run_id: UUID, revision=None):
    if revision is None:
        keys = journal.keys(f"turn:{run_id}:")
        if not keys:
            raise CampaignError("campaign_not_found")
        revision = len(keys) - 1
        if keys[-1] != _turn(run_id, revision):
            raise CampaignError("campaign_journal_gap")
    progress = Progress.model_validate_json(journal.get(_turn(run_id, revision)))
    if progress.revision != revision or progress.run.id != run_id:
        raise CampaignError("campaign_cursor_mismatch")
    # Store trace events once. Rebuild the timeline without re-executing any action.
    timeline = Timeline(journal, progress)
    for event in timeline.trace():
        if event.sequence != len(progress.cursor.trace):
            raise CampaignError("campaign_journal_gap")
        progress.cursor.trace.append(event)
    if len(progress.cursor.trace) != progress.trace_count:
        raise CampaignError("campaign_journal_gap")
    return progress, timeline


def _recover(journal, progress):
    run = progress.run
    return recover_adventure(run, journal.get("pin:" + run.source.checksum),
                             project_id=journal.project_id, run_id=run.id,
                             read=lambda _, content: journal.get("art:" + content.sha256))


def _retry(journal, command, run_id=None):
    raw = journal.get(f"request:{command.command_id}", optional=True)
    if raw is None:
        if isinstance(command, Start) and journal.get(f"retired:{command.command_id}", optional=True):
            raise CampaignError("campaign_deleted")
        return None
    prior = ReceiptIndex.model_validate_json(raw)
    if prior.request_hash != _digest(command, run_id):
        raise CampaignError("campaign_command_conflict")
    return _read(journal, prior.run_id, prior.revision)


def _commit(journal, command, progress, *, run_id=None):
    key = progress.run.id
    revision = progress.revision
    if progress.receipt:
        # A blocked destination keeps its receipt and pre-action state, never a new roll.
        journal.append(f"roll:{key}:{revision:020d}", progress.receipt.model_dump_json().encode())
    if isinstance(command, Decision) and progress.cursor.pending_check:
        step = progress.cursor.step
        pending = Pending(result=progress.cursor.pending_check, scene=step.title if step else "",
                          time=datetime.now(timezone.utc))
        journal.append(f"pending:{key}:{revision-1:020d}", pending.model_dump_json().encode())
    if isinstance(command, Decision) and not progress.cursor.pending_check:
        event = progress.cursor.trace[-1]
        journal.append(f"trace:{key}:{revision-1:020d}", event.model_dump_json().encode())
    journal.append(_turn(key, revision),
                   progress.model_dump_json(exclude={"cursor": {"trace"}}).encode())
    # Improvisations are already stored separately. Never duplicate note text in receipts.
    stored = None if isinstance(command, ImprovCommand) else command
    index = ReceiptIndex(run_id=key, revision=revision, command=stored, request_hash=_digest(command, run_id))
    journal.append(f"request:{command.command_id}", index.model_dump_json().encode())


def create_run(registry, session_id, command: Start):
    with transaction(registry, session_id, create=True) as (active, journal):
        if prior := _retry(journal, command):
            return prior
        if active.state.storage_mode == "postgresql":
            row = row_for(journal.session, journal.project_id)
            doc = document_in_session(journal.session, manifest_for(row))
            if doc.checksum != row["checksum"]:
                raise CampaignError("campaign_revision_stale")
        else:
            doc = registry._load_document(active)
        run, snapshot = stage_campaign(active, doc, command.expected_checksum, command.flow_id, command.party,
                                       lambda _, content, data: journal.retain("art:" + content.sha256, data))
        journal.retain("pin:" + run.source.checksum, snapshot)
        progress = first_step(doc, run)
        _commit(journal, command, progress)
    return progress


def resume_run(registry, session_id, run_id: UUID):
    with transaction(registry, session_id) as (_, journal):
        progress = _read(journal, run_id)
        _recover(journal, progress)
    return progress


def submit_decision(registry, session_id, run_id: UUID, command: Decision):
    with transaction(registry, session_id) as (_, journal):
        if prior := _retry(journal, command, run_id):
            return prior
        current = _read(journal, run_id)
        if current.run.archived:
            raise CampaignError("campaign_archived")
        # A normal authored route resolves this encounter atomically, never bypassing checks.
        progress = advance(_recover(journal, current), current, command)
        if current.run.encounter and not progress.cursor.pending_check:
            progress = progress.model_copy(update={"run": progress.run.model_copy(update={"encounter": None})})
        _commit(journal, command, progress, run_id=run_id)
    return progress


def change_meeting(registry, session_id, run_id: UUID, command: Meeting):
    """Opening the client never ends a meeting. Only an explicit command may do so."""
    with transaction(registry, session_id) as (_, journal):
        if prior := _retry(journal, command, run_id):
            return prior
        current = _read(journal, run_id)
        run = current.run
        if run.archived:
            raise CampaignError("campaign_archived")
        if current.revision != command.expected_revision or run.sessions[-1].id != command.session_id:
            raise CampaignError("campaign_revision_stale")
        if command.action == "begin" and not run.sessions[-1].ended:
            raise CampaignError("campaign_session_active")
        _recover(journal, current)
        updated = run.end_session(command.session_id) if command.action == "end" else run.begin_session()
        if command.action == "begin":
            indexed = updated.sessions[-1].model_copy(update={"start_revision": current.revision + 1})
            updated = updated.model_copy(update={"sessions": (*updated.sessions[:-1], indexed)})
        progress = current.model_copy(update={"run": updated, "revision": current.revision + 1, "receipt": None})
        _commit(journal, command, progress, run_id=run_id)
    return progress


def roll_dice(registry, session_id, run_id: UUID, command: FreeRoll):
    """Validate ownership and replay identity before sampling, then commit both records together."""
    with transaction(registry, session_id) as (_, journal):
        if prior := _retry(journal, command, run_id):
            return prior
        current = _read(journal, run_id)
        meeting = current.run.sessions[-1]
        if current.revision != command.expected_revision:
            raise CampaignError("campaign_revision_stale")
        if current.run.archived or meeting.ended or meeting.id != command.session_id:
            raise CampaignError("campaign_session_inactive")
        _recover(journal, current)
        dice = command.request.dice
        event = DiceEvent(position=current.trace_count, meeting=meeting.number,
                          time=datetime.now(timezone.utc), scene=current.cursor.step.title if current.cursor.step else "",
                          sides=dice.sides, mode=dice.mode, roll=roll(command.request))
        journal.append(f"dice:{run_id}:{current.revision:020d}", event.model_dump_json().encode())
        progress = current.model_copy(update={"revision": current.revision + 1, "receipt": None})
        _commit(journal, command, progress, run_id=run_id)
    return progress


def change_party(registry, session_id, run_id: UUID, command: PartyCommand, *, preview: bool):
    """The preview is read-only. Confirmation recomputes under the same run revision."""
    with transaction(registry, session_id) as (_, journal):
        if not preview and (prior := _retry(journal, command, run_id)):
            return prior
        current = _read(journal, run_id)
        progress, event = propose_party_change(_recover(journal, current), current, command)
        if preview:
            return event
        journal.append(f"party:{run_id}:{current.revision:020d}", event.model_dump_json().encode())
        _commit(journal, command, progress, run_id=run_id)
    return progress


def improvise(registry, session_id, run_id: UUID, command: ImprovCommand, *, preview: bool):
    with transaction(registry, session_id) as (_, journal):
        if not preview and (prior := _retry(journal, command, run_id)):
            return prior
        current = _read(journal, run_id)
        if current.run.encounter and command.action not in ("note", "action"):
            raise CampaignError("campaign_encounter_active")
        private = command.action == "note"
        if preview and private:
            raise CampaignError("campaign_invalid_detour")
        revision = current.run.detour_revision
        bookmark = _read(journal, run_id, revision) if command.action == "return" and revision is not None else None
        progress, event = propose(_recover(journal, current), current, command, bookmark)
        if preview:
            return event
        prefix = "note" if private else "improv"
        journal.append(f"{prefix}:{run_id}:{current.revision:020d}", event.model_dump_json().encode())
        _commit(journal, command, progress, run_id=run_id)
    return progress


def private_notes(registry, session_id, run_id: UUID):
    """Only the explicit GM notebook request may project private text."""
    with transaction(registry, session_id) as (_, journal):
        current = _read(journal, run_id)
        return [Entry.model_validate_json(data) for data in journal.history(run_id, current.revision, "note")]


def correct_run(registry, sid, run_id: UUID, command: Correct):
    """Move gameplay only. Preserve party renames, private notes and meeting identity."""
    with transaction(registry, sid) as (_, journal):
        if prior := _retry(journal, command, run_id):
            return prior
        current, timeline = _load(journal, run_id)
        if current.revision != command.expected_revision:
            raise CampaignError("campaign_revision_stale")
        target = timeline.target(command.action)
        if target is None or current.run.sessions[-1].id != command.session_id:
            raise CampaignError("campaign_correction_unavailable")
        _recover(journal, current)
        revision = target if command.action == "undo" else target + 1
        saved = _read(journal, run_id, revision)
        run = saved.run.model_copy(update={"party": current.run.party, "sessions": current.run.sessions,
                                           "archived": False})
        progress = saved.model_copy(update={"run": run, "revision": current.revision + 1, "receipt": None})
        step = current.cursor.step
        change = Correction(action=command.action, target=target, time=datetime.now(timezone.utc),
                            scene=step.title if step else "")
        journal.append(f"correction:{run_id}:{current.revision:020d}", change.model_dump_json().encode())
        _commit(journal, command, progress, run_id=run_id)
    return progress


def encounter_turn(registry, sid, run_id: UUID, command: EncounterCommand):
    """Sample only after retry and ownership checks. Leave stays at the same story step."""
    with transaction(registry, sid) as (_, journal):
        if prior := _retry(journal, command, run_id):
            return prior
        current = _read(journal, run_id)
        run, cursor = current.run, current.cursor
        meeting = run.sessions[-1]
        if current.revision != command.expected_revision:
            raise CampaignError("campaign_revision_stale")
        if run.archived or meeting.ended or meeting.id != command.session_id:
            raise CampaignError("campaign_session_inactive")
        doc = _recover(journal, current)
        active = run.encounter
        starting = command.action == "start"
        if not cursor.step or starting == bool(active):
            raise CampaignError("campaign_encounter_inactive")
        if starting:
            if cursor.pending_check or not any(n.id == cursor.current_node_id and n.type == "Event" for n in doc.nodes):
                raise CampaignError("campaign_encounter_unavailable")
            if any(s.actor not in run.counters for s in command.seats):
                raise CampaignError("campaign_unknown_member")
            active = begin(cursor.current_node_id, command)
        elif command.action == "next":
            if cursor.pending_check:
                raise CampaignError("campaign_pending_check")
            active = active.advance()
        event = EncounterEvent(time=datetime.now(timezone.utc), scene=cursor.step.title, action=command.action,
                               actor=active.order[active.turn].actor, round=active.round,
                               order=active.order if starting else (), sides=active.sides)
        updated = run.model_copy(update={"encounter": None if command.action == "leave" else active})
        progress = current.model_copy(update={"run": updated, "revision": current.revision + 1, "receipt": None})
        journal.append(f"encounter:{run_id}:{current.revision:020d}", event.model_dump_json().encode())
        _commit(journal, command, progress, run_id=run_id)
    return progress


def table_action(registry, sid, run_id: UUID, command: TableCommand):
    """Deduplicate before sampling and commit the event, snapshot and receipt together."""
    with transaction(registry, sid) as (_, journal):
        if prior := _retry(journal, command, run_id):
            return prior
        current = _read(journal, run_id)
        try:
            progress, event = resolve(_recover(journal, current), current, command)
        except CampaignError:
            raise
        except ValueError as exc:
            raise CampaignError("campaign_invalid_roll") from exc
        journal.append(f"table:{run_id}:{current.revision:020d}", event.model_dump_json().encode())
        _commit(journal, command, progress, run_id=run_id)
    return progress
