"""Exercise portable copies with real SQLite and isolated PostgreSQL authorities."""

from dataclasses import replace
from pathlib import Path
from contextlib import closing
import sqlite3
import os
import subprocess

import pytest

from services.runtime.scripts.benchmark_storage import disposable_database, _profile
from services.runtime.stt_runtime.images.storage import LocalOriginals
from services.runtime.stt_runtime.project_session.service import ProjectSessionError, ProjectSessionRegistry
from services.runtime.stt_runtime.schemas.image_library import ImageAsset, ImageLibrary, LIBRARY_KEY
from services.runtime.stt_runtime.storage_profiles import StorageProfileRegistry
from services.runtime.tests.test_project_images import picture


def _save_art(registry, state, data, reason):
    store = LocalOriginals(Path(state.project_path), state.project_id)
    content = store.put(data)
    library = ImageLibrary(project_id=state.project_id, assets=[
        ImageAsset(id="art", name="Cover", content=content),
    ])
    with registry.unit_of_work(state.session_id, mark_dirty=True) as uow:
        project = uow.projects.get(state.project_id)
        uow.projects.update(replace(project, metadata={
            **project.metadata, LIBRARY_KEY: library.model_dump(mode="json"),
        }))
        uow.commit()
    if reason is None:
        return registry.inspect(state.session_id)
    return registry.save(state.session_id, expected_revision=state.saved_revision, reason=reason)


def _copy(registry, state, path):
    return registry.save_as(state.session_id, destination=path, expected_revision=state.saved_revision,
                            identity="regenerate", replace_existing=True)


def test_save_as_carries_history_and_rejects_missing_original(tmp_path):
    registry = ProjectSessionRegistry()
    source = tmp_path / "source.narrative"
    destination = tmp_path / "copy.narrative"
    try:
        initial = registry.create(source, "Source")
        first = _save_art(registry, initial.session, picture(), "manual")
        second = _save_art(registry, first.session, picture("JPEG"), "autosave")
        draft = _save_art(registry, second.session, picture("WEBP"), None)
        assert draft.document.image_library != second.document.image_library
        discarded = registry.discard(second.session.session_id)
        assert discarded.document.image_library == second.document.image_library
        (source / "assets" / "notes.txt").write_text("personal")
        copy = _copy(registry, second.session, destination)
        assert (destination / "assets" / "notes.txt").read_text() == "personal"
        assert len(list((destination / "assets").rglob("*.png"))) == 1
        assert not list((destination / "assets").rglob("*.webp"))
        assert copy.project_id != initial.session.project_id
        LocalOriginals(source, initial.session.project_id).file_for(first.document.image_library.assets[0].content).unlink()
        with pytest.raises(ProjectSessionError, match="project_image_transfer_failed"):
            _copy(registry, second.session, destination)
        restored = registry.open(destination)
        assert restored.document.image_library.project_id == copy.project_id
        originals = LocalOriginals(destination, copy.project_id)
        assert originals.get(first.document.image_library.assets[0].content) == picture()
        restored_content = restored.document.image_library.assets[0].content
        assert originals.get(restored_content) == picture("JPEG")
        assert originals.file_for(restored_content).name == f"Cover-{restored_content.sha256[:8]}.jpg"
        assert not list(tmp_path.glob(".*save-as*"))
    finally:
        registry.close_all()


@pytest.mark.skipif(not os.getenv("STT_TEST_POSTGRES_URL"), reason="Disposable PostgreSQL required")
def test_originals_cross_authorities_without_local_fallback(tmp_path):
    path = tmp_path / "remote.narrative"
    with disposable_database() as url:
        profiles = StorageProfileRegistry([_profile(url)])
        registry = ProjectSessionRegistry(profiles)
        try:
            initial = registry.create(path, "Remote")
            saved = _save_art(registry, initial.session, picture(), "manual")
            content = saved.document.image_library.assets[0].content
            registry.migrate_storage(saved.session.session_id, expected_revision=saved.session.saved_revision,
                                     target_mode="postgresql", target_profile_id="scale-test")
            registry.close_all()
            LocalOriginals(path, saved.session.project_id).file_for(content).unlink()
            # Optional Compose check: this process cannot read the host project folder.
            if os.getenv("STT_TEST_PG_DOCKER_BACKUP") == "1":
                digest = subprocess.check_output([
                    "docker-compose", "exec", "-T", "postgres", "psql", "-XAt", "-U", "stt_test",
                    "-d", url.database, "-c", "SELECT encode(sha256(original),'hex') FROM project_image_originals",
                ], text=True, timeout=30)
                assert digest.strip() == content.sha256
            registry = ProjectSessionRegistry(profiles)
            remote = registry.open(path)
            assert remote.document.image_library == saved.document.image_library
            copy = _copy(registry, remote.session, tmp_path / "offline.narrative")
            assert LocalOriginals(tmp_path / "offline.narrative", copy.project_id).get(content) == picture()
            registry.migrate_storage(remote.session.session_id, expected_revision=remote.session.saved_revision,
                                     target_mode="local_sqlite", target_profile_id=None)
            assert LocalOriginals(path, saved.session.project_id).get(content) == picture()
        finally:
            registry.close_all()


@pytest.mark.skipif(not os.getenv("STT_TEST_POSTGRES_URL"), reason="Disposable PostgreSQL required")
def test_failed_original_transfer_preserves_authority(tmp_path, monkeypatch):
    """Abort after a blob insert but before the destination document commit."""
    from services.runtime.stt_runtime.images.remote import RemoteOriginals

    path = tmp_path / "source.narrative"
    with disposable_database() as url:
        registry = ProjectSessionRegistry(StorageProfileRegistry([_profile(url)]))
        try:
            initial = registry.create(path, "Source")
            saved = _save_art(registry, initial.session, picture(), "manual")
            put = RemoteOriginals.put

            def interrupted(store, data):
                put(store, data)
                raise OSError("interrupted")

            with monkeypatch.context() as patch:
                patch.setattr(RemoteOriginals, "put", interrupted)
                with pytest.raises(ProjectSessionError, match="project_image_transfer_failed"):
                    registry.migrate_storage(saved.session.session_id, expected_revision=saved.session.saved_revision,
                                             target_mode="postgresql", target_profile_id="scale-test")
            registry.close_all()
            reopened = registry.open(path)
            assert reopened.session.storage_mode == "local_sqlite"
            assert reopened.document.image_library == saved.document.image_library
            assert LocalOriginals(path, saved.session.project_id).get(saved.document.image_library.assets[0].content) == picture()
        finally:
            registry.close_all()


def test_open_migrates_local_legacy_library_including_history(tmp_path):
    registry = ProjectSessionRegistry()
    path = tmp_path / "old.narrative"
    try:
        initial = registry.create(path, "Old")
        first = _save_art(registry, initial.session, picture(), "manual")
        second = _save_art(registry, first.session, picture("JPEG"), "manual")
        registry.close_all()
        store = LocalOriginals(path, initial.session.project_id)
        # Reconstruct the prior release layout, including an archived-only PNG.
        with closing(sqlite3.connect(store.legacy)) as db, db:
            db.execute("CREATE TABLE originals (project_id TEXT, digest TEXT, original BLOB)")
            for saved in (first, second):
                content = saved.document.image_library.assets[0].content
                db.execute("INSERT INTO originals VALUES (?, ?, ?)",
                           (store.project_id, content.sha256, store.get(content)))
                store.file_for(content).unlink()
        opened = registry.open(path)
        assert opened.document.checksum == second.document.checksum
        assert (path / "media.sqlite.bak").is_file() and not store.legacy.exists()
        assert store.get(first.document.image_library.assets[0].content) == picture()
        current = second.document.image_library.assets[0].content
        assert store.get(current) == picture("JPEG")
        assert store.file_for(current).name == f"Cover-{current.sha256[:8]}.jpg"
        assert _copy(registry, opened.session, tmp_path / "copy.narrative")
        assert not (tmp_path / "copy.narrative" / "media.sqlite.bak").exists()
    finally:
        registry.close_all()
