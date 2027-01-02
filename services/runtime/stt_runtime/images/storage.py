"""Immutable originals and disposable derivatives inside a trusted project folder."""

from contextlib import closing
from hashlib import sha256
import os
from pathlib import Path
import unicodedata
from tempfile import NamedTemporaryFile
import sqlite3

from ..schemas.image_library import ImageContent, ImageLibrary, MAX_IMAGE_BYTES, ThumbnailCrop
from .filenames import EXTENSIONS, LEGACY, NAMED, candidates, filenames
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


def _linked(path: Path) -> bool:
    return path.is_symlink() or path.is_junction()


class LocalOriginals:
    """Immutable files under the project lease. Only the digest identifies an original."""

    def __init__(self, project: Path, project_id: str):
        namespace = sha256(project_id.encode()).hexdigest()[:16]
        self.path = project / "assets" / f"images-{namespace}"
        self.legacy = project / "media.sqlite"
        self.project_id = project_id

    def _check_directory(self) -> None:
        for directory in (self.path.parent.parent, self.path.parent, self.path):
            if _linked(directory) or (directory.exists() and not directory.is_dir()):
                raise ImageStoreError("image_store_invalid")

    def file_for(self, content: ImageContent, *, verify_single: bool = False) -> Path:
        self._check_directory()
        legacy = self.path / f"{content.sha256}.{EXTENSIONS[content.mime]}"
        if legacy.exists() or _linked(legacy):
            return legacy
        # Reads verify bytes themselves. Opening an already named library only needs a listing.
        matches = list(candidates(self.path, content))
        if len(matches) == 1 and not verify_single:
            return matches[0]
        for path in matches:
            if self.managed_digest(path) == content.sha256:
                return path
        return legacy

    @staticmethod
    def managed_digest(path: Path) -> str | None:
        match = LEGACY.fullmatch(path.name) or NAMED.fullmatch(path.name)
        if not match or _linked(path) or not path.is_file():
            return None
        with path.open("rb") as stream:
            data = stream.read(MAX_IMAGE_BYTES + 1)
        if len(data) <= MAX_IMAGE_BYTES:
            digest = sha256(data).hexdigest()
            if digest.startswith(match[1]):
                return digest
        return None

    def sync_names(self, library: ImageLibrary, previous: ImageLibrary | None = None, protected=()) -> None:
        """One physical file per digest. The first current library entry owns its title."""
        def owners(items):
            result = {}
            for asset in items:
                result.setdefault(asset.content.sha256, asset)
            return result

        before = owners(previous.assets) if previous else {}
        for digest, asset in owners(library.assets).items():
            if digest in before and before[digest].name == asset.name:
                continue
            current = self.file_for(asset.content)
            if current in protected or not current.is_file() or _linked(current):
                continue
            for name in filenames(asset.name, asset.content):
                if unicodedata.normalize("NFC", current.name) == name:
                    break
                target = self.path / name
                if _linked(target) or target in protected:
                    continue
                if target.exists() and not (current.name.casefold() == name.casefold()
                                            and target.samefile(current)):
                    continue
                self._read(current, asset.content)
                current.rename(target)
                break

    def put(self, data: bytes) -> ImageContent:
        content = inspect_original(data)
        self._check_directory()
        self.path.mkdir(parents=True, exist_ok=True)
        target = self.file_for(content, verify_single=True)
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

    def collect(self, retained: set[str], protected=()) -> None:
        """Never unlink a user file based on a short suffix alone."""
        self._check_directory()
        if not self.path.is_dir():
            return
        prefixes = {digest[:8] for digest in retained}
        for path in self.path.iterdir():
            match = LEGACY.fullmatch(path.name) or NAMED.fullmatch(path.name)
            if not match or match[1][:8] in prefixes or path in protected:
                continue
            if self.managed_digest(path):
                path.unlink()

    def get(self, content: ImageContent) -> bytes:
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
