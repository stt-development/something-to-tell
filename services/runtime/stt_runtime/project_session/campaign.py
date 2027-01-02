"""Prepare and reopen private campaign inputs; storage publication belongs to the run transaction."""

from collections.abc import Callable
from uuid import UUID

from pydantic import ValidationError

from ..images.storage import ImageStoreError, verify_original
from ..schemas.image_library import ImageContent
from ..schemas.project_document import ProjectDocument
from ..tabletop.campaign import AdventureRevision, CampaignError, CampaignRun, Party, start_run, validate_run
from .image_transfer import originals_for


def _bound_originals(doc: ProjectDocument):
    """Keep covers, portraits, stage art and alternatives once per digest, not unused uploads."""
    library = doc.image_library
    bound = {binding.asset_id for binding in library.bindings}
    return {asset.content.sha256: asset.content for asset in library.assets if asset.id in bound}.values()


def prepare_campaign(registry, session_id: str, *, expected_checksum: str, flow_id: str, party: Party,
                     retain: Callable[[AdventureRevision, ImageContent, bytes], None]) -> tuple[CampaignRun, bytes]:
    """Stage verified originals one at a time. Never publish staged rows if this operation fails."""
    with registry.readonly_document_guard(session_id) as (doc, _):
        active = registry._require_session(session_id)
        return stage_campaign(active, doc, expected_checksum, flow_id, party, retain)


def stage_campaign(active, doc, expected_checksum, flow_id, party, retain):
    """The caller holds the project read guard or the private transaction's writer fence."""
    if expected_checksum != doc.checksum:
        raise CampaignError("campaign_revision_stale")
    if active.state.save_status != "clean" or active.saved_checksum != doc.checksum:
        raise CampaignError("campaign_save_required")
    run = start_run(doc, party, flow_id)
    with originals_for(active) as originals:
        for content in _bound_originals(doc):
            try:
                original = originals.get(content)
            except ImageStoreError as exc:
                raise CampaignError("campaign_media_unavailable") from exc
            retain(run.source, content, original)
    # Exact project data, not a path to the live document or a prunable save checkpoint.
    return run, doc.model_dump_json().encode("utf-8")


def recover_adventure(run: CampaignRun, snapshot: bytes, *, project_id: str, run_id: UUID,
                      read: Callable[[AdventureRevision, ImageContent], bytes | None]) -> ProjectDocument:
    """Fail closed on an unreadable pin. Never fall back to the currently open adventure."""
    if run.source.project_id != project_id or run.id != run_id:
        raise CampaignError("campaign_owner_mismatch")
    if run.source.semantics_version != 1:
        raise CampaignError("campaign_unsupported_semantics")
    try:
        doc = ProjectDocument.model_validate_json(snapshot)
    except ValidationError as exc:
        raise CampaignError("campaign_snapshot_unreadable") from exc
    validate_run(doc, run)
    for content in _bound_originals(doc):
        try:
            original = read(run.source, content)
            if original is None:
                raise ImageStoreError("image_missing")
            verify_original(content, original)
        except ImageStoreError as exc:
            raise CampaignError("campaign_media_unavailable") from exc
    return doc
