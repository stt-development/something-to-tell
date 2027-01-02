"""Synthetic solid-color images generated in memory; no external fixture rights."""

from contextlib import closing
from io import BytesIO
import sqlite3

from PIL import Image
import pytest

from services.runtime.stt_runtime.images.codec import InvalidImage, inspect_original, thumbnail
from services.runtime.stt_runtime.images.storage import ImageStoreError, LocalOriginals, ThumbnailCache
from services.runtime.stt_runtime.schemas.image_library import ThumbnailCrop


def picture(fmt="PNG", size=(600, 300), **options):
    output = BytesIO()
    with Image.new("RGB", size, "red") as image:
        image.save(output, fmt, **options)
    return output.getvalue()


@pytest.mark.parametrize("fmt", ["JPEG", "PNG", "WEBP"])
def test_content_and_orientation_ignore_filename(tmp_path, fmt):
    exif = Image.Exif()
    exif[274] = 6
    exif[270] = "private note"
    path = tmp_path / "misleading.txt"
    path.write_bytes(picture(fmt, exif=exif))
    data = path.read_bytes()
    content = inspect_original(data)
    assert content.mime == f"image/{fmt.lower()}"
    assert (content.width, content.height) == (300, 600)
    result = thumbnail(data, ThumbnailCrop())
    assert len(result) <= 128 * 1024
    with Image.open(BytesIO(result)) as small:
        assert small.size == (192, 384)
        assert not small.getexif()


@pytest.mark.parametrize("fmt", ["PNG", "WEBP"])
def test_animation_is_not_silently_flattened(fmt):
    with Image.new("RGB", (20, 20), "blue") as second:
        data = picture(fmt, (20, 20), save_all=True, append_images=[second], duration=100)
    with pytest.raises(InvalidImage, match="animated"):
        inspect_original(data)


def test_refuse_unsupported_corrupt_or_over_budget_before_storage(tmp_path):
    store = LocalOriginals(tmp_path, "one")
    for data in (b"", b"not a png", picture("GIF"), picture()[:-12], picture("JPEG")[:-100],
                 picture("WEBP")[:-2], picture(size=(8193, 1)), bytes(20 * 1024 * 1024 + 1)):
        with pytest.raises(InvalidImage):
            store.put(data)
    assert not store.path.exists()


def test_shared_original_and_disposable_cache(tmp_path):
    store = LocalOriginals(tmp_path, "one")
    data = picture()
    content = store.put(data)
    assert store.put(data) == content
    assert list(store.path.iterdir()) == [store.file_for(content)]
    assert store.path.parent == tmp_path / "assets"
    assert not store.legacy.exists()
    assert store.get(content) == data
    with pytest.raises(ImageStoreError):
        LocalOriginals(tmp_path, "other").get(content)
    cache = ThumbnailCache(tmp_path)
    crop = ThumbnailCrop(right=0.5)
    first = cache.render(content, crop, store.get)
    assert first == cache.render(content, crop, lambda _: pytest.fail("unnecessary read"))
    assert first != cache.render(content, ThumbnailCrop(), store.get)
    cache.path.unlink()
    assert first == cache.render(content, crop, store.get)
    assert store.get(content) == data


def test_interrupted_insert_rolls_back(tmp_path, monkeypatch):
    store = LocalOriginals(tmp_path, "one")
    original = store.put(picture())
    def abort(*_):
        raise OSError("interrupted")
    with monkeypatch.context() as patch:
        patch.setattr(store, "_read", abort)
        with pytest.raises(OSError):
            store.put(picture("JPEG"))
    assert store.get(original) == picture()
    assert list(store.path.iterdir()) == [store.file_for(original)]


def test_refuse_linked_files_and_corrupt_dedup_hit(tmp_path):
    store = LocalOriginals(tmp_path, "one")
    content = store.put(picture())
    path = store.file_for(content)
    path.write_bytes(b"damaged")
    with pytest.raises(ImageStoreError, match="corrupt"):
        store.put(picture())
    assert path.read_bytes() == b"damaged"
    outside = path.rename(tmp_path / "external.png")
    path.symlink_to(outside)
    with pytest.raises(ImageStoreError, match="invalid"):
        store.get(content)
    with pytest.raises(ImageStoreError, match="invalid"):
        store.put(picture())
    store.collect(set())
    assert outside.read_bytes() == b"damaged"


def test_never_traverse_a_linked_assets_directory(tmp_path):
    root = tmp_path / "project"
    root.mkdir()
    (root / "assets").symlink_to(tmp_path, target_is_directory=True)
    with pytest.raises(ImageStoreError, match="invalid"):
        LocalOriginals(root, "one").put(picture())


def test_failed_legacy_upgrade_keeps_verified_fallback_and_retries(tmp_path, monkeypatch):
    store = LocalOriginals(tmp_path, "one")
    original = inspect_original(picture())
    with closing(sqlite3.connect(store.legacy)) as db, db:
        db.execute("CREATE TABLE originals (project_id TEXT, digest TEXT, original BLOB)")
        db.execute("INSERT INTO originals VALUES (?, ?, ?)", ("one", original.sha256, picture()))
    foreign = LocalOriginals(tmp_path, "other")
    foreign.migrate_legacy()
    assert store.legacy.exists() and not foreign.path.exists()
    with pytest.raises(ImageStoreError, match="missing"):
        foreign.get(original)
    with monkeypatch.context() as patch:
        def full(_):
            raise OSError("no space")
        patch.setattr(store, "put", full)
        store.migrate_legacy()
    assert store.legacy.exists() and store.get(original) == picture()
    store.migrate_legacy()
    assert not store.legacy.exists()
    assert store.file_for(original).read_bytes() == picture()
    store.file_for(original).unlink()
    with pytest.raises(ImageStoreError, match="missing"):
        store.get(original)
