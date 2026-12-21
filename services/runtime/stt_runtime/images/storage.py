"""Immutable originals and disposable derivatives inside a trusted project folder."""

from contextlib import closing
from hashlib import sha256
from pathlib import Path
import sqlite3

from ..schemas.image_library import ImageContent, ThumbnailCrop
from .codec import THUMB_BYTES, inspect_original, thumbnail


class ImageStoreError(ValueError):
    """The project remains readable when an original is unavailable."""


def _database(path: Path, *, create: bool) -> sqlite3.Connection:
    if path.is_symlink() or path.parent.is_symlink():
        raise ImageStoreError("image_store_invalid")
    if not create and not path.is_file():
        raise ImageStoreError("image_missing")
    mode = "rwc" if create else "ro"
    return sqlite3.connect(f"{path.absolute().as_uri()}?mode={mode}", uri=True)


def verify_original(content: ImageContent, data: bytes) -> bytes:
    if len(data) != content.byte_length or sha256(data).hexdigest() != content.sha256:
        raise ImageStoreError("image_corrupt")
    return data


class LocalOriginals:
    """One sidecar per project. Caller owns the project lease and metadata commit."""

    def __init__(self, project: Path, project_id: str):
        self.path = project / "media.sqlite"
        self.project_id = project_id

    def put(self, data: bytes) -> ImageContent:
        content = inspect_original(data)
        with closing(_database(self.path, create=True)) as db, db:
            db.execute("""CREATE TABLE IF NOT EXISTS originals (
                project_id TEXT NOT NULL, digest TEXT NOT NULL, original BLOB NOT NULL,
                PRIMARY KEY (project_id, digest))""")
            db.execute("""INSERT INTO originals VALUES (?, ?, ?)
                ON CONFLICT(project_id, digest) DO NOTHING""",
                (self.project_id, content.sha256, data))
            # Never publish a reference to a damaged row on a deduplication hit.
            self._read(db, content)
        return content

    def _read(self, db: sqlite3.Connection, content: ImageContent) -> bytes:
        row = db.execute("""SELECT original FROM originals
            WHERE project_id=? AND digest=? AND length(original)=? AND typeof(original)='blob'""",
            (self.project_id, content.sha256, content.byte_length)).fetchone()
        if row is None:
            raise ImageStoreError("image_missing")
        return verify_original(content, row[0])

    def collect(self, retained: set[str]) -> None:
        """Only the project save owner may supply the fully enumerated pin set."""
        if not self.path.is_file():
            return
        with closing(_database(self.path, create=True)) as db, db:
            rows = db.execute("SELECT digest FROM originals WHERE project_id=?", (self.project_id,))
            unused = [(self.project_id, digest) for digest, in rows if digest not in retained]
            db.executemany("DELETE FROM originals WHERE project_id=? AND digest=?", unused)

    def get(self, content: ImageContent) -> bytes:
        with closing(_database(self.path, create=False)) as db:
            return self._read(db, content)


class ThumbnailCache:
    """Cache hits never fetch the original. Cache failures do not block display."""

    def __init__(self, project: Path):
        self.path = project / "cache" / "thumbnails.sqlite"

    def render(self, content: ImageContent, crop: ThumbnailCrop, read_original) -> bytes:
        key = f"webp-v1:{content.sha256}:{crop.model_dump_json()}"
        try:
            if self.path.is_file():
                with closing(_database(self.path, create=False)) as db:
                    row = db.execute("""SELECT payload, checksum FROM thumbnails
                        WHERE id=? AND length(payload) BETWEEN 1 AND ? AND typeof(payload)='blob'""",
                        (key, THUMB_BYTES)).fetchone()
                    if row and sha256(row[0]).hexdigest() == row[1]:
                        return row[0]
        except (sqlite3.Error, ImageStoreError):
            pass
        result = thumbnail(verify_original(content, read_original(content)), crop)
        try:
            self.path.parent.mkdir(exist_ok=True)
            with closing(_database(self.path, create=True)) as db, db:
                db.execute("""CREATE TABLE IF NOT EXISTS thumbnails (
                    id TEXT PRIMARY KEY, payload BLOB NOT NULL, checksum TEXT NOT NULL)""")
                db.execute("INSERT OR REPLACE INTO thumbnails VALUES (?, ?, ?)",
                           (key, result, sha256(result).hexdigest()))
        except (OSError, sqlite3.Error, ImageStoreError):
            pass
        return result
