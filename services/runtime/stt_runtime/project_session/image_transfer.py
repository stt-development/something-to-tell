"""Transfer only verified project assets, including those pinned by saved history."""

from contextlib import closing, contextmanager
import json
from pathlib import Path
import sqlite3

from sqlalchemy import select

from ..db.remote_ownership import checkpoints
from ..images.remote import RemoteOriginals
from ..images.storage import ImageStoreError, LocalOriginals
from ..schemas.image_library import ImageLibrary, LIBRARY_KEY
from .checkpoints import PROJECT_DOCUMENT_CHECKPOINT_FILE
from .errors import ProjectSessionError
from .remote_context import current_transaction


def archived_libraries(path: Path):
    """Read only library metadata. Archived independent copies can have older IDs."""
    for entry in (path / "snapshots").rglob("*"):
        if entry.is_symlink():
            raise ImageStoreError("linked_snapshot")
        if not entry.parent.name.startswith("revision-"):
            continue
        if entry.name == PROJECT_DOCUMENT_CHECKPOINT_FILE:
            metadata = json.loads(entry.read_bytes()).get("project_metadata", {})
        elif entry.name == "project.sqlite":
            with closing(sqlite3.connect(entry.as_uri() + "?mode=ro", uri=True)) as db:
                row = db.execute("SELECT metadata FROM projects LIMIT 1").fetchone()
                metadata = json.loads(row[0]) if row else {}
        else:
            continue
        if LIBRARY_KEY in metadata:
            yield ImageLibrary.model_validate(metadata[LIBRARY_KEY])


@contextmanager
def originals_for(active):
    """Reuse the command transaction when present; never commit a borrowed reader."""
    project_id = active.manifest.project_id
    if active.manifest.settings.storage.mode == "local_sqlite":
        yield LocalOriginals(active.path, project_id)
    elif current := current_transaction(active.session_factory):
        yield RemoteOriginals(current.session, project_id)
    else:
        with active.session_factory() as session:
            yield RemoteOriginals(session, project_id)


def _libraries(active, document, source):
    yield document.image_library
    yield from archived_libraries(active.path)
    if isinstance(source, RemoteOriginals):
        # A new client may not have cached the previous server revisions.
        query = select(checkpoints.c.document["project_metadata"][LIBRARY_KEY]).where(
            checkpoints.c.project_id == active.manifest.project_id)
        for raw in source.session.scalars(query):
            if raw is not None:
                yield ImageLibrary.model_validate(raw)


def transfer_images(active, document, destination):
    """Caller stages the destination or owns its transaction until verification."""
    try:
        with originals_for(active) as source:
            seen = {}
            for library in _libraries(active, document, source):
                for asset in library.assets:
                    content = asset.content
                    if content.sha256 in seen:
                        if content != seen[content.sha256]:
                            raise ImageStoreError("image_metadata_mismatch")
                        continue
                    if destination.put(source.get(content)) != content:
                        raise ImageStoreError("image_metadata_mismatch")
                    seen[content.sha256] = content
            if isinstance(destination, LocalOriginals):
                destination.sync_names(document.image_library, protected={
                    destination.path.parent.parent / relative for relative in document.manifest.asset_paths
                })
    except (ValueError, sqlite3.Error, OSError) as exc:
        raise ProjectSessionError("project_image_transfer_failed") from exc
