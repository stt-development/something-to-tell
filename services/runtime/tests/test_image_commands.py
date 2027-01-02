"""Shared pictures have one immutable original but independent reversible uses."""

from pathlib import Path
import pytest

from services.runtime.stt_runtime.domain.entities import NodeEntity
from services.runtime.stt_runtime.images.commands import Credits, EditCredits, GlobalChange, ImportImage, OwnerImages
from services.runtime.stt_runtime.images.storage import ImageStoreError, LocalOriginals
from services.runtime.stt_runtime.project_session.image_commands import edit_images
from services.runtime.stt_runtime.project_session.service import ProjectSessionRegistry
from services.runtime.stt_runtime.schemas.image_library import ImageBinding
from services.runtime.tests.test_project_images import picture


@pytest.fixture
def project(tmp_path):
    registry = ProjectSessionRegistry()
    opened = registry.create(tmp_path / "Images.narrative", "Images")
    state = opened.session
    try:
        with registry.unit_of_work(state.session_id, mark_dirty=True) as uow:
            for name in ("alex", "sam"):
                uow.nodes.add(NodeEntity(id=name, title=name, type="Character", project_id=state.project_id))
            uow.commit()
        yield registry, state.session_id, LocalOriginals(Path(state.project_path), state.project_id)
    finally:
        registry.close_all()


def test_shared_replacement_requires_review_and_one_undo(project):
    registry, sid, store = project
    def revision():
        return registry.inspect_history(sid).history_revision
    def edit(command, data=None):
        return edit_images(registry, sid, command, data)
    def attach(owner, images):
        return edit(OwnerImages(action="gallery", revision=revision(), node_id=owner, bindings=images))

    original = edit(ImportImage(action="import", revision=revision(), credits=Credits(name="Face")), picture())
    asset = original.assets[0]
    for owner in ("alex", "sam"):
        linked = attach(owner, [ImageBinding(asset_id=asset.id, node_id=owner, role="portrait", primary=True, order=0)])
    def change(action, reviewed):
        return GlobalChange(action=action, revision=revision(), asset_id=asset.id,
                            previous_digest=asset.content.sha256, reviewed=reviewed)
    with pytest.raises(ValueError, match="image_in_use"):
        edit(change("delete", linked.bindings))
    with pytest.raises(ValueError, match="image_scope_changed"):
        edit(change("replace", linked.bindings[:1]), picture("JPEG"))
    result = edit(change("replace", linked.bindings), picture("JPEG"))
    assert result.bindings == linked.bindings
    assert result.assets[0].content != asset.content
    assert registry.undo_history(sid, expected_history_revision=revision()).project.document.image_library == linked
    assert registry.redo_history(sid, expected_history_revision=revision()).project.document.image_library == result
    registry.undo_history(sid, expected_history_revision=revision())
    assert len(attach("alex", []).bindings) == 1
    attach("sam", [])
    assert not edit(change("delete", [])).assets
    registry.save(sid, expected_revision=0, reason="manual")
    assert store.get(asset.content) == picture()
    assert registry.undo_history(sid, expected_history_revision=revision()).project.document.image_library == original


def test_history_eviction_and_failed_save_do_not_lose_live_content(project, monkeypatch):
    registry, sid, store = project
    def revision():
        return registry.inspect_history(sid).history_revision
    def upload(fmt):
        return edit_images(registry, sid, ImportImage(action="import", revision=revision(),
                           credits=Credits(name=fmt)), picture(fmt)).assets[-1]
    removed = upload("PNG")
    edit_images(registry, sid, GlobalChange(action="delete", asset_id=removed.id, reviewed=[],
                previous_digest=removed.content.sha256, revision=revision()))
    live = upload("JPEG")
    for index in range(10):
        edit_images(registry, sid, EditCredits(action="credits", asset_id=live.id,
                    credits=Credits(name=str(index)), revision=revision()))
    assert registry.inspect_history(sid).undo_depth == 10
    with monkeypatch.context() as patch:
        def fail(*args):
            raise OSError("no space")
        patch.setattr(registry, "_stage_checkpoint", fail)
        with pytest.raises(ValueError, match="project_save_failed"):
            registry.save(sid, expected_revision=0, reason="manual")
    assert store.get(removed.content) == picture()
    registry.save(sid, expected_revision=0, reason="manual")
    assert store.get(live.content) == picture("JPEG")
    with pytest.raises(ImageStoreError):
        store.get(removed.content)


def test_node_deletion_unlinks_in_one_command_and_legacy_updates_preserve_library(project):
    from services.runtime.stt_runtime.api.crud import delete_node, update_project
    from services.runtime.stt_runtime.schemas.resources import ProjectUpdate

    registry, sid, store = project
    library = edit_images(registry, sid, ImportImage(action="import", revision=0,
                          credits=Credits(name="Shared")), picture())
    binding = ImageBinding(node_id="sam", asset_id=library.assets[0].id, role="portrait", primary=True, order=0)
    linked = edit_images(registry, sid, OwnerImages(action="gallery", revision=1, node_id="sam", bindings=[binding]))
    with registry.unit_of_work(sid) as uow:
        current = uow.projects.get(store.project_id)
        update_project(uow, current.id, ProjectUpdate(name=current.name, path=current.path,
                                                      format_version=current.format_version))
    assert registry.inspect(sid).document.image_library == linked
    with registry.authoring_unit_of_work(sid, command_kind="delete_node", label_key="history.command.deleteNode") as uow:
        delete_node(uow, "sam")
    assert registry.inspect(sid).document.image_library == library
    assert registry.undo_history(sid, expected_history_revision=3).project.document.image_library == linked


def test_names_follow_credits_history_and_discard(project, monkeypatch):
    registry, sid, store = project

    def revision():
        return registry.inspect_history(sid).history_revision

    asset = edit_images(registry, sid, ImportImage(action="import", revision=revision(),
        credits=Credits(name="Portrait.PNG")), picture()).assets[0]
    content = asset.content
    original = store.path / f"Portrait-{content.sha256[:8]}.png"
    assert original.read_bytes() == picture()
    registry.save(sid, expected_revision=0, reason="manual")

    def rename(name):
        edit_images(registry, sid, EditCredits(action="credits", revision=revision(),
            asset_id=asset.id, credits=Credits(name=name)))

    rename("Илья Восс")
    new = store.path / f"Илья Восс-{content.sha256[:8]}.png"
    assert new.read_bytes() == picture() and not original.exists()
    registry.undo_history(sid, expected_history_revision=revision())
    assert original.exists() and not new.exists()
    registry.redo_history(sid, expected_history_revision=revision())
    assert new.exists() and not original.exists()
    registry.discard(sid)
    assert original.exists() and not new.exists()
    # Do not read every original when reopening a library with correct filenames.
    registry.close(sid)
    with monkeypatch.context() as patch:
        patch.setattr(LocalOriginals, "managed_digest", lambda *_: pytest.fail("unnecessary hash"))
        patch.setattr(LocalOriginals, "_read", lambda *_: pytest.fail("unnecessary image read"))
        registry.open(store.path.parent.parent)
    assert store.get(content) == picture()


def test_collision_and_unsafe_title_never_overwrite_another_file(project):
    registry, sid, store = project
    asset = edit_images(registry, sid, ImportImage(action="import", revision=0,
        credits=Credits(name="Old")), picture("WEBP")).assets[0]
    digest = asset.content.sha256
    other = store.path / f"New title-{digest[:8]}.webp"
    other.write_bytes(b"personal")
    edit_images(registry, sid, EditCredits(action="credits",
        revision=registry.inspect_history(sid).history_revision, asset_id=asset.id,
        credits=Credits(name="../New:title.jpg")))
    expected = store.path / f"New title-{digest[:12]}.webp"
    assert expected.read_bytes() == store.get(asset.content) == picture("WEBP")
    assert other.read_bytes() == b"personal"
    store.collect(set())
    assert not expected.exists() and other.read_bytes() == b"personal"
