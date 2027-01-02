"""One checked image mutation uses the normal project command transaction."""

from dataclasses import replace

from ..images.storage import LocalOriginals
from ..images.commands import ImageEdit, apply_edit
from ..schemas.image_library import LIBRARY_KEY
from .errors import ProjectSessionError
from .image_transfer import originals_for


def edit_images(registry, session_id: str, command: ImageEdit, data: bytes | None = None):
    with registry.authoring_unit_of_work(
        session_id, command_kind="image_" + command.action, label_key="history.command.image",
        expected_history_revision=command.revision,
    ) as uow:
        active = registry._require_session(session_id)
        document = registry._load_document(active)
        library = document.image_library
        if (command.action in {"import", "replace"}) != (data is not None):
            raise ProjectSessionError("image_content_invalid")
        content = None
        if data is not None:
            with originals_for(active) as store:
                content = store.put(data)
        updated = apply_edit(library, command, content)
        if updated == library:
            return updated
        updated.check_owners(
            document.manifest.project_id, {node.id: node.type for node in document.nodes},
            {(q.node_id, stage.id) for q in document.quests for stage in q.document.stages},
        )
        project = uow.projects.get(document.manifest.project_id)
        metadata = dict(project.metadata)
        if updated.assets:
            metadata[LIBRARY_KEY] = updated.model_dump(mode="json")
        else:
            metadata.pop(LIBRARY_KEY, None)
        uow.projects.update(replace(project, metadata=metadata))
        uow.commit()
    sync_image_names(active, updated, library)
    return updated


def sync_image_names(active, library, previous=None):
    """Names are a recoverable projection. A locked file must not invalidate committed edits."""
    if active.manifest.settings.storage.mode != "local_sqlite":
        return
    protected = {active.path / relative for relative in active.manifest.asset_paths}
    try:
        LocalOriginals(active.path, active.manifest.project_id).sync_names(library, previous, protected)
    except (OSError, ValueError):
        # Retry on next open. Reads always use the digest, including after interrupted renames.
        return


def collect_after_save(active, document) -> None:
    """Optional maintenance must never undo a published save or guess recovery roots."""
    import sqlite3

    from ..schemas.image_library import ImageLibrary
    from .checkpoints import recovery_marker_path
    from .image_transfer import archived_libraries

    store = LocalOriginals(active.path, active.manifest.project_id)
    try:
        if active.manifest.settings.storage.mode != "local_sqlite" or not store.path.is_dir():
            return
        if recovery_marker_path(active.path).exists():
            return
        retained = {a.content.sha256 for a in document.image_library.assets}
        for metadata in active.history.retained_metadata():
            if LIBRARY_KEY in metadata:
                library = ImageLibrary.model_validate(metadata[LIBRARY_KEY])
                retained.update(a.content.sha256 for a in library.assets)
        for library in archived_libraries(active.path):
            retained.update(a.content.sha256 for a in library.assets)
        # Explicit user files must survive even if their names resemble a digest.
        store.collect(retained, {active.path / relative for relative in active.manifest.asset_paths})
    except (OSError, sqlite3.Error, ValueError, TypeError, AttributeError):
        # Bad or incomplete recovery data: leak space rather than delete an original.
        return
