"""Assign project-owned systems without consulting or mutating the local catalog."""

from copy import deepcopy
from datetime import UTC, datetime
from hashlib import sha256
import json
import sqlite3
from uuid import uuid4

from ..project_format.manifest import ProjectManifestV2
from ..project_history.service import ProjectHistoryError
from ..schemas.game_system import ACTORS_KEY, TABLETOP_KEY, ProjectTabletop
from ..tabletop.actor_migration import migrate_actors
from ..schemas.project_document import create_project_document
from ..schemas.project_session import ProjectSessionResponse
from ..tabletop.exchange import portable_system
from ..tabletop.migration import compare
from .errors import ProjectSessionError


def _review(registry, document, revision, draft, choices):
    """Rebuild from immutable inputs at commit, not from a browser-provided merge."""
    project = document.tabletop
    source = choices.source if choices else None
    decisions = choices.decisions if choices else {}
    fixes = choices.actor_values if choices else {}
    if not project or bool(source) == bool(draft):
        raise ProjectSessionError("tabletop_invalid")
    local = project.system
    ancestor = None
    if source:
        store = registry.game_library
        try:
            entry = store and store.read(source.system_id, source.revision_id)
            if not entry:
                raise ProjectSessionError("tabletop_source_missing")
            incoming = entry.system
            if local.origin and source.system_id == local.origin.system_id:
                original = store.read(source.system_id, local.origin.revision_id)
                if original:
                    ancestor = original.system
        except (sqlite3.Error, OSError) as exc:
            raise ProjectSessionError("tabletop_source_missing") from exc
    else:
        incoming = draft.system
        if (incoming.system_id, incoming.revision_id) != (local.system_id, local.revision_id):
            raise ProjectHistoryError("history_revision_stale")
        if incoming.credits != local.credits:
            raise ProjectSessionError("tabletop_invalid")
    try:
        plan = compare(local, incoming, ancestor, decisions, library=bool(source))
        sheets, impact = {}, []
        if plan.candidate:
            sheets, impact, blocked = migrate_actors(document, plan.candidate, decisions, fixes)
            if blocked:
                plan.candidate = None
    except ValueError as exc:
        raise ProjectSessionError("tabletop_invalid") from exc
    # Bind approval to the saved and working states, including edits outside the rules.
    fingerprint = None
    if plan.candidate:
        evidence = [document.manifest.project_id, document.manifest.saved_revision,
                    document.checksum, revision, decisions, fixes, plan.candidate.model_dump(mode="json"),
                    draft.language if draft else None, draft.bilingual if draft else None]
        fingerprint = sha256(json.dumps(evidence, sort_keys=True).encode()).hexdigest()
    return plan, dict(rows=plan.rows, actors=impact, invalid=plan.invalid, fingerprint=fingerprint,
                      common=ancestor is not None, history_revision=revision), sheets


def preview_migration(registry, session_id, payload):
    # Never reacquire the registry lock from inside a session write guard.
    # Concurrent writes invalidate this preview's fingerprint at commit.
    revision = registry.inspect_history(session_id).history_revision
    with registry.readonly_document_guard(session_id) as (document, _):
        snapshot = document
    return _review(registry, snapshot, revision, payload.draft, payload)[1]


def assigned_metadata(settings, draft: ProjectTabletop | None, current: ProjectTabletop | None = None,
                      *, from_library=False):
    """Allocate identity on the authority, never trust client-supplied revision lineage."""
    if draft is None and current is None:
        return {}
    if getattr(settings, "project_mode", None) != "tabletop":
        raise ProjectSessionError("tabletop_mode_required")
    if draft is None or draft == current:
        return {}
    system = draft.system
    data = system.model_dump(mode="json", exclude_unset=True)
    if current:
        base = current.system
        if (system.system_id, system.revision_id) != (base.system_id, base.revision_id):
            raise ProjectHistoryError("history_revision_stale")
        data.update(parent_revision_id=base.revision_id)
        if not from_library:
            data["origin"] = base.origin.model_dump() if base.origin else None
    else:
        data.pop("parent_revision_id", None)
        data["system_id"] = str(uuid4())
    data["revision_id"] = str(uuid4())
    try:
        # Validate after assigning IDs, including limits and arithmetic at defaults.
        owned = ProjectTabletop.model_validate({**draft.model_dump(), "system": data})
        portable_system(owned.system.model_dump_json(exclude_unset=True).encode())
    except ValueError as error:
        raise ProjectSessionError("tabletop_invalid") from error
    return {TABLETOP_KEY: owned.model_dump(mode="json", exclude_unset=True)}


def apply_assignment(registry, active, before, name, description, settings, draft, revision, migration):
    """Settings and the new rules revision share one undo entry and storage transaction."""
    current = before.tabletop
    sheets = None
    if migration or (current and draft and current != draft):
        plan, review, sheets = _review(registry, before, revision, draft, migration)
        if migration and migration.fingerprint != review["fingerprint"]:
            raise ProjectHistoryError("history_revision_stale")
        if not plan.candidate:
            raise ProjectSessionError("tabletop_review_required")
        draft = (draft or current).model_copy(update={"system": plan.candidate})
    change = assigned_metadata(settings, draft, current, from_library=bool(migration and migration.source))
    if not change:
        return None
    manifest = ProjectManifestV2.model_validate({
        **before.manifest.model_dump(), "name": name, "description": description,
        "settings": settings, "updated_at": datetime.now(UTC),
    })
    payload = before.model_dump(exclude={"checksum", "manifest", "project_metadata"})
    metadata = {**before.project_metadata, **change}
    if sheets is not None:
        if sheets:
            metadata[ACTORS_KEY] = sheets
        else:
            metadata.pop(ACTORS_KEY, None)
    candidate = create_project_document(**payload, manifest=manifest, project_metadata=metadata)
    history = deepcopy(active.history)
    history.record(before, candidate, expected_history_revision=revision, command_id=str(uuid4()),
                   command_kind="update_project_settings", label_key="history.command.updateProjectSettings")
    result = registry._commit_history_document(active, candidate, current=before)
    active.history = history
    registry._notify_authoring_committed(active)
    return ProjectSessionResponse(session=active.state, document=result)
