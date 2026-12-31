"""Run lifecycle. A fork preserves the archived timeline and never replays a check."""

from hashlib import sha256
from typing import Annotated, Literal
from uuid import UUID, uuid4

from pydantic import Field

from ..playback.campaign import Progress, first_step
from ..schemas.game_system import DefinitionData, Text
from ..tabletop.campaign import CampaignError, start_run
from .campaign import _bound_originals
from .campaign_commands import ReceiptIndex, Start, _digest, _read, _recover, _turn
from .campaign_store import Journal, transaction


class Operation(DefinitionData):
    command_id: UUID
    expected_revision: int = Field(ge=0)


class Rename(Operation):
    action: Literal["rename"]
    name: Text = Field(max_length=255)


class Rewind(Operation):
    action: Literal["rewind"]
    number: int = Field(ge=1)


class Manage(Operation):
    action: Literal["archive", "restore", "restart", "delete"]


Command = Annotated[Rename | Rewind | Manage, Field(discriminator="action")]


class Result(DefinitionData):
    digest: str
    opened: UUID | None = None
    removed: dict[str, str] = Field(default_factory=dict)


def reconcile_removed(source: Journal, target: Journal, surplus: set[str]):
    """Don't treat a missing row as consent to discard divergent progress."""
    verified = set()
    for key in source.keys("manage:"):
        result = Result.model_validate_json(source.get(key))
        for row in surplus.intersection(result.removed):
            if sha256(target.get(row)).hexdigest() == result.removed[row]:
                verified.add(row)
    if verified != surplus:
        raise CampaignError("campaign_target_diverged")
    target.remove(verified)


def _delete(journal, current, doc):
    run_id = current.run.id
    keys = {k for prefix in ("turn", "trace", "roll", "dice", "party", "improv", "note", "table", "encounter", "correction", "pending") for k in journal.keys(f"{prefix}:{run_id}:")}
    for key in journal.keys("request:"):
        receipt = ReceiptIndex.model_validate_json(journal.get(key))
        if receipt.run_id == run_id:
            keys.add(key)
            if isinstance(receipt.command, Start):
                journal.append(f"retired:{receipt.command.command_id}", b"deleted")

    # Remaining runs can pin the same revision or just some of its illustrations.
    pins = set()
    for key in journal.keys("turn:"):
        if key not in keys and key.endswith(":00000000000000000000"):
            other = Progress.model_validate_json(journal.get(key))
            pins.add(other.run.source.checksum)
    if doc.checksum not in pins:
        keys.add("pin:" + doc.checksum)
        media = {asset.sha256 for asset in _bound_originals(doc)}
        for checksum in pins:
            shared = type(doc).model_validate_json(journal.get("pin:" + checksum))
            media.difference_update(asset.sha256 for asset in _bound_originals(shared))
        keys.update("art:" + digest for digest in media)
    removed = {key: sha256(journal.get(key)).hexdigest() for key in keys}
    journal.remove(keys)
    return removed


def _save(journal, progress):
    journal.append(_turn(progress.run.id, progress.revision),
                   progress.model_dump_json(exclude={"cursor": {"trace"}}).encode())


def _rewind(journal, current, number):
    """Clone through the first turn of this meeting, including prior rolls but no request IDs."""
    old = current.run
    if number > len(old.sessions):
        raise CampaignError("campaign_session_inactive")
    new_id = uuid4()
    for rev in range(current.revision + 1):
        turn = Progress.model_validate_json(journal.get(_turn(old.id, rev)))
        run = turn.run.model_copy(update={"id": new_id, "party": old.party, "archived": False})
        cursor = turn.cursor.model_copy(update={"id": str(new_id)})
        _save(journal, turn.model_copy(update={"run": run, "cursor": cursor}))
        for prefix, index in (("trace", rev - 1), ("dice", rev - 1), ("party", rev - 1),
                              ("improv", rev - 1), ("note", rev - 1), ("correction", rev - 1),
                              ("table", rev - 1), ("encounter", rev - 1), ("pending", rev - 1), ("roll", rev)):
            if index >= 0:
                data = journal.get(f"{prefix}:{old.id}:{index:020d}", optional=True)
                if data:
                    journal.append(f"{prefix}:{new_id}:{index:020d}", data)
        if len(run.sessions) == number:
            _read(journal, new_id)
            return new_id
    raise CampaignError("campaign_journal_gap")


def manage_run(registry, sid, run_id: UUID, command: Command):
    key = f"manage:{command.command_id}"
    digest = _digest(command, run_id)
    with transaction(registry, sid) as (_, journal):
        if raw := journal.get(key, optional=True):
            result = Result.model_validate_json(raw)
            if result.digest != digest:
                raise CampaignError("campaign_command_conflict")
            return result.opened
        current = _read(journal, run_id)
        if current.revision != command.expected_revision:
            raise CampaignError("campaign_revision_stale")
        run = current.run
        doc = _recover(journal, current)
        action = command.action
        opened = None
        removed = {}
        if action == "delete":
            removed = _delete(journal, current, doc)
        else:
            if run.archived != (action == "restore"):
                raise CampaignError("campaign_archive_conflict")
            if isinstance(command, Rename):
                party = run.party.model_copy(update={"name": command.name.strip()})
                updated = run.model_copy(update={"party": party})
            else:
                if isinstance(command, Rewind):
                    opened = _rewind(journal, current, command.number)
                elif action == "restart":
                    fresh = start_run(doc, run.party, run.flow_id)
                    _save(journal, first_step(doc, fresh))
                    opened = fresh.id
                updated = run.model_copy(update={"archived": action != "restore"})
            _save(journal, current.model_copy(update={
                "revision": current.revision + 1, "run": updated, "receipt": None}))
        result = Result(digest=digest, opened=opened, removed=removed)
        journal.append(key, result.model_dump_json().encode())
    return opened
