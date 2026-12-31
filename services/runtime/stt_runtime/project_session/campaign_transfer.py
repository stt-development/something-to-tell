"""Private backup and same-project handoff. Never invoked by story export or Save As."""

from contextlib import ExitStack
from hashlib import sha256
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import UUID

from ..tabletop.campaign import CampaignError
from .campaign_commands import _read, _recover, ReceiptIndex
from .campaign_store import Journal, local_journal, transaction
from .remote_context import current_transaction


def _copy(source, target, *, backup=False):
    """Only add a verified suffix. Divergent histories must never be merged or overwritten."""
    keys = set(source.keys())
    seal = "backup:v1"
    if backup:
        keys.remove(seal)
    surplus = set(target.keys()) - keys
    if surplus:
        # Only the authoritative store can propagate an explicit deletion.
        # Never use an imported backup to erase a newer target.
        if backup:
            raise CampaignError("campaign_target_diverged")
        from .campaign_management import reconcile_removed
        reconcile_removed(source, target, surplus)
    digest = sha256(target.project_id.encode())
    runs = set()
    for key in sorted(keys):
        data = source.get(key)
        digest.update(key.encode() + b"\0" + sha256(data).digest())
        target.retain(key, data)
        if target.get(key) != data:
            raise CampaignError("campaign_transfer_failed")
        if key.startswith("turn:"):
            runs.add(UUID(key.split(":")[1]))
        elif key.startswith("request:"):
            receipt = ReceiptIndex.model_validate_json(data)
            if f"turn:{receipt.run_id}:{receipt.revision:020d}" not in keys:
                raise CampaignError("campaign_journal_gap")
    if backup and source.get(seal) != digest.digest():
        raise CampaignError("campaign_backup_corrupt")
    # Verify a real restore from the staged target before switching authority.
    for run_id in runs:
        _recover(target, _read(target, run_id))
    return digest.digest()


def transfer_campaigns(active, target_session, target_mode):
    """Called under migration ownership. A failed transfer leaves the source authoritative."""
    project = active.state.project_id
    path = active.path / "campaigns.sqlite"
    with ExitStack() as stack:
        if active.state.storage_mode == "local_sqlite":
            if not path.exists():
                if Journal(target_session, project).keys():
                    raise CampaignError("campaign_target_diverged")
                return
            source = stack.enter_context(local_journal(path, project))
        else:
            current = current_transaction(active.session_factory)
            session = current.session if current else stack.enter_context(active.session_factory())
            source = Journal(session, project)
        if target_mode == "postgresql":
            target = Journal(target_session, project)
        elif not path.exists() and not source.keys():
            return
        else:
            target = stack.enter_context(local_journal(path, project, create=True))
        _copy(source, target)


def backup_campaigns(registry, session_id, destination: Path):
    """Create an explicit private adjunct to an adventure backup, never replace an existing file."""
    with TemporaryDirectory(dir=destination.parent) as temp:
        path = Path(temp) / "campaigns.sqlite"
        with transaction(registry, session_id) as (_, source):
            with local_journal(path, source.project_id, create=True) as target:
                target.append("backup:v1", _copy(source, target))
        os.link(path, destination)


def restore_campaigns(registry, session_id, path: Path):
    """Restore only to the same project. Do not rewind a more recent run."""
    with transaction(registry, session_id, create=True) as (active, target):
        if path.resolve() == (active.path / "campaigns.sqlite").resolve():
            raise CampaignError("campaign_backup_invalid")
        with local_journal(path, target.project_id) as source:
            if source.get("backup:v1", optional=True) is None:
                raise CampaignError("campaign_backup_invalid")
            _copy(source, target, backup=True)
