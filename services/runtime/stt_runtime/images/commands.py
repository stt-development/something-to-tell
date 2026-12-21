"""Pure image-library edits. Session history owns publication and reversibility."""

from typing import Annotated, Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field

from ..schemas.image_library import ImageAsset, ImageBinding, ImageContent, ImageLibrary, Id


class Credits(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(max_length=255, pattern=r"\S")
    description: str = Field(default="", max_length=4096)
    creator: str = Field(default="", max_length=512)
    source: str = Field(default="", max_length=2048)
    license: str = Field(default="", max_length=512)


class _Edit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int = Field(ge=0)


class ImportImage(_Edit):
    action: Literal["import"]
    credits: Credits


class EditCredits(_Edit):
    action: Literal["credits"]
    asset_id: Id
    credits: Credits


class OwnerImages(_Edit):
    """Replace one owner's ordered gallery atomically; [] means unlink all."""

    action: Literal["gallery"]
    node_id: Id
    stage_id: Id | None = None
    bindings: list[ImageBinding]


class GlobalChange(_Edit):
    """Require the precise scope the user reviewed, even after a project reopen."""

    action: Literal["replace", "delete"]
    asset_id: Id
    previous_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    reviewed: list[ImageBinding]


ImageEdit = Annotated[ImportImage | EditCredits | OwnerImages | GlobalChange, Field(discriminator="action")]


def apply_edit(library: ImageLibrary, command: ImageEdit, content: ImageContent | None = None) -> ImageLibrary:
    assets = list(library.assets)
    bindings = list(library.bindings)
    if command.action in {"import", "replace"} and content is None:
        raise ValueError("image_content_missing")
    if isinstance(command, ImportImage):
        if any(asset.content == content for asset in assets):
            return library
        assets.append(ImageAsset(id=str(uuid4()), content=content, **command.credits.model_dump()))
    elif isinstance(command, OwnerImages):
        def selected(binding):
            return (binding.node_id, binding.stage_id) == (command.node_id, command.stage_id)
        if not all(selected(item) for item in command.bindings):
            raise ValueError("image_foreign_owner")
        bindings = [item for item in bindings if not selected(item)] + command.bindings
    else:
        index = next((i for i, a in enumerate(assets) if a.id == command.asset_id), None)
        if index is None:
            raise ValueError("image_unknown")
        if isinstance(command, EditCredits):
            assets[index] = assets[index].model_copy(update=command.credits.model_dump())
        else:
            affected = [b for b in bindings if b.asset_id == command.asset_id]
            if command.previous_digest != assets[index].content.sha256 or affected != command.reviewed:
                raise ValueError("image_scope_changed")
            if command.action == "replace":
                assets[index] = assets[index].model_copy(update={"content": content})
            elif affected:
                raise ValueError("image_in_use")
            else:
                assets.pop(index)
    bindings.sort(key=lambda b: (b.node_id, b.stage_id or "", b.order))
    return ImageLibrary(project_id=library.project_id, assets=assets, bindings=bindings)


def unlink_removed_owners(uow, node, *, remaining_stages: set[str] | None = None):
    """Remove only bindings whose canonical owner is deleted in this same command."""
    from dataclasses import replace
    from ..schemas.image_library import LIBRARY_KEY

    project = uow.projects.get(node.project_id)
    if project is None or LIBRARY_KEY not in project.metadata:
        return
    library = ImageLibrary.model_validate(project.metadata[LIBRARY_KEY])
    kept = [binding for binding in library.bindings
            if binding.node_id != node.id or (remaining_stages is not None and
                (binding.stage_id is None or binding.stage_id in remaining_stages))]
    if len(kept) != len(library.bindings):
        library.bindings = kept
        uow.projects.update(replace(project, metadata={
            **project.metadata, LIBRARY_KEY: library.model_dump(mode="json"),
        }))
