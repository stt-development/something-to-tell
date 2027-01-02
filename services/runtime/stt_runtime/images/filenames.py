"""Portable display names are hints only. The full digest remains the identity."""

from functools import lru_cache
from pathlib import Path
import re
import unicodedata

from ..schemas.image_library import ImageContent

EXTENSIONS = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}
LEGACY = re.compile(r"([a-f0-9]{64})\.(?:png|jpg|webp)")
NAMED = re.compile(r".+-([a-f0-9]{8,64})\.(png|jpg|webp)")
_RESERVED = re.compile(r"^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)", re.I)


def filenames(title: str, content: ImageContent):
    """Offer progressively longer suffixes if another file already occupies the preferred name."""
    stem = unicodedata.normalize("NFC", title)
    stem = re.sub(r"\.(?:png|jpe?g|webp)$", "", stem.strip(), flags=re.I)
    stem = re.sub(r'[<>:"/\\|?*\x00-\x1f\x7f]+', " ", stem)
    stem = " ".join(stem.split()).encode()[:100].decode(errors="ignore").strip(" .") or "Image"
    if _RESERVED.match(stem):
        stem = "_" + stem
    for length in range(8, 65, 4):
        yield f"{stem}-{content.sha256[:length]}.{EXTENSIONS[content.mime]}"


@lru_cache(maxsize=8)
def _index(directory: Path, version: tuple[int, int, int]):
    # Share a listing across thumbnail requests, never cache file bytes or trust a short hash.
    result = {}
    for entry in directory.iterdir():
        if match := NAMED.fullmatch(entry.name):
            result.setdefault((match[1][:8], match[2]), []).append((match[1], entry))
    return result


def candidates(directory: Path, content: ImageContent):
    if directory.is_dir():
        info = directory.stat()
        index = _index(directory, (info.st_ino, info.st_mtime_ns, info.st_ctime_ns))
        for prefix, path in index.get((content.sha256[:8], EXTENSIONS[content.mime]), ()):
            if content.sha256.startswith(prefix):
                yield path
