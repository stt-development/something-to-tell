"""Immutable originals and disposable derivatives inside a trusted project folder."""

from contextlib import closing
from hashlib import sha256
import os
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
import sqlite3

from ..schemas.image_library import ImageContent, MAX_IMAGE_BYTES, ThumbnailCrop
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


_EXTENSIONS = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}
_MANAGED = re.compile(r"([a-f0-9]{64})\.(?:png|jpg|webp)")


def _linked(path: Path) -> bool:
    return path.is_symlink() or path.is_junction()


class LocalOriginals:
    """Immutable files under the project lease. Never use titles or source paths as filenames."""

    def __init__(self, project: Path, project_id: str):
        namespace = sha256(project_id.encode()).hexdigest()[:16]
        self.path = project / "assets" / f"images-{namespace}"
        self.legacy = project / "media.sqlite"
        self.project_id = project_id

    def _check_directory(self) -> None:
        for directory in (self.path.parent.parent, self.path.parent, self.path):
            if _linked(directory) or (directory.exists() and not directory.is_dir()):
                raise ImageStoreError("image_store_invalid")

    def file_for(self, content: ImageContent) -> Path:
        return self.path / f"{content.sha256}.{_EXTENSIONS[content.mime]}"

    @staticmethod
    def managed(name: str) -> bool:
        return bool(_MANAGED.fullmatch(name))

    def put(self, data: bytes) -> ImageContent:
        content = inspect_original(data)
        self._check_directory()
        self.path.mkdir(parents=True, exist_ok=True)
        target = self.file_for(content)
        if _linked(target) or target.exists():
            self._read(target, content)
            return content

        # Stage on the same volume. No live reference can see a partial write.
        with NamedTemporaryFile(dir=self.path, prefix=".import-", delete_on_close=False) as staged:
            staged.write(data)
            staged.flush()
            os.fsync(staged.fileno())
            staged.close()
            temporary = Path(staged.name)
            self._read(temporary, content)
            temporary.replace(target)
        return content

    @staticmethod
    def _read(path: Path, content: ImageContent) -> bytes:
        if _linked(path) or not path.is_file():
            raise ImageStoreError("image_store_invalid")
        with path.open("rb") as stream:
            return verify_original(content, stream.read(content.byte_length + 1))

    def collect(self, retained: set[str]) -> None:
        """Delete only intact, unpinned originals in this project's namespace."""
        self._check_directory()
        if not self.path.is_dir():
            return
        for path in self.path.iterdir():
            match = _MANAGED.fullmatch(path.name)
            if not match or match[1] in retained or _linked(path) or not path.is_file():
                continue
            with path.open("rb") as stream:
                data = stream.read(MAX_IMAGE_BYTES + 1)
            if len(data) <= MAX_IMAGE_BYTES and sha256(data).hexdigest() == match[1]:
                path.unlink()

    def get(self, content: ImageContent) -> bytes:
        self._check_directory()
        target = self.file_for(content)
        if target.exists() or _linked(target):
            return self._read(target, content)
        # A partial upgrade (e.g. low disk space) must not hide old pictures.
        try:
            with closing(_database(self.legacy, create=False)) as db:
                row = db.execute("""SELECT original FROM originals
                    WHERE project_id=? AND digest=? AND length(original)=? AND typeof(original)='blob'""",
                    (self.project_id, content.sha256, content.byte_length)).fetchone()
        except sqlite3.Error as error:
            raise ImageStoreError("image_store_invalid") from error
        if row is None:
            raise ImageStoreError("image_missing")
        return verify_original(content, row[0])

    def migrate_legacy(self) -> None:
        """At local open only, include history-only originals and retry interrupted copies."""
        try:
            if not self.legacy.is_file() or _linked(self.legacy):
                return
            with closing(_database(self.legacy, create=False)) as db:
                # Never retire a stray database with another project's originals.
                if db.execute("SELECT 1 FROM originals WHERE project_id IS NOT ? LIMIT 1",
                              (self.project_id,)).fetchone():
                    return
                rows = db.execute("""SELECT digest, CASE WHEN typeof(original)='blob'
                    AND length(original) BETWEEN 1 AND ? THEN original END
                    FROM originals WHERE project_id=?""", (MAX_IMAGE_BYTES, self.project_id))
                for digest, data in rows:
                    if data is None or sha256(data).hexdigest() != digest:
                        return
                    self.put(data)
            # Never move an active SQLite journal or overwrite a prior backup.
            backup = self.legacy.with_suffix(".sqlite.bak")
            if not backup.exists() and not _linked(backup) and not any(
                self.legacy.parent.glob("media.sqlite-*")
            ):
                self.legacy.rename(backup)
        except (OSError, sqlite3.Error, ValueError):
            # Leave the old store readable and the text project available.
            return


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
