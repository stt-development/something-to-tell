"""Versioned project-local image references. Original bytes never live in this model."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

LIBRARY_KEY = "stt.image_library"
MAX_IMAGE_BYTES = 20 * 1024 * 1024
MAX_AXIS = 8192
MAX_PIXELS = 24_000_000
Id = Annotated[str, Field(min_length=1, max_length=255, pattern=r"^\S+$")]
ROLES = {
    "Character": "portrait", "Item": "icon", "Faction": "emblem",
    "Lore": "illustration", "Event": "illustration", "Quest": "cover",
    "Scene": "cover", "Location": "cover",
}


class _Record(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)


class ImageContent(_Record):
    """Metadata for a digest of the original, with orientation-corrected dimensions."""

    sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    mime: Literal["image/png", "image/jpeg", "image/webp"]
    byte_length: int = Field(gt=0, le=MAX_IMAGE_BYTES)
    width: int = Field(gt=0, le=MAX_AXIS)
    height: int = Field(gt=0, le=MAX_AXIS)

    @model_validator(mode="after")
    def check_area(self) -> "ImageContent":
        if self.width * self.height > MAX_PIXELS:
            raise ValueError("image pixel limit exceeded")
        return self


class ImageAsset(_Record):
    """Credits belong to the library entry, not to the underlying binary."""

    id: Id
    content: ImageContent
    name: str = Field(max_length=255, pattern=r"\S")
    description: str = Field(default="", max_length=4096)
    creator: str = Field(default="", max_length=512)
    source: str = Field(default="", max_length=2048)
    license: str = Field(default="", max_length=512)


class ThumbnailCrop(_Record):
    """Normalized boundaries in oriented coordinates, independent of resolution."""

    left: float = Field(default=0, ge=0, lt=1)
    top: float = Field(default=0, ge=0, lt=1)
    right: float = Field(default=1, gt=0, le=1)
    bottom: float = Field(default=1, gt=0, le=1)

    @model_validator(mode="after")
    def check_bounds(self) -> "ThumbnailCrop":
        if self.left >= self.right or self.top >= self.bottom:
            raise ValueError("empty image crop")
        return self


class ImageBinding(_Record):
    """A placement reuses its canonical node; a stage is scoped to its quest."""

    asset_id: Id
    node_id: Id
    stage_id: Id | None = None
    role: Literal["portrait", "icon", "emblem", "illustration", "cover", "stage"]
    order: int = Field(ge=0)
    primary: bool
    crop: ThumbnailCrop = Field(default_factory=ThumbnailCrop)


class ImageLibrary(_Record):
    version: Literal[1] = 1
    project_id: Id
    assets: list[ImageAsset] = Field(default_factory=list)
    bindings: list[ImageBinding] = Field(default_factory=list)

    @model_validator(mode="after")
    def check_references(self) -> "ImageLibrary":
        ids = set()
        originals = {}
        for asset in self.assets:
            if asset.id in ids:
                raise ValueError("duplicate image asset")
            ids.add(asset.id)
            if originals.setdefault(asset.content.sha256, asset.content) != asset.content:
                raise ValueError("conflicting image metadata for digest")

        groups: dict[tuple[str, str | None], list[ImageBinding]] = {}
        for binding in self.bindings:
            if binding.asset_id not in ids:
                raise ValueError("unknown image asset")
            groups.setdefault((binding.node_id, binding.stage_id), []).append(binding)
        for group in groups.values():
            if len({item.asset_id for item in group}) != len(group):
                raise ValueError("duplicate image binding")
            if {item.order for item in group} != set(range(len(group))):
                raise ValueError("image order must be contiguous")
            if sum(item.primary for item in group) != 1:
                raise ValueError("expected one primary image per owner")
        return self

    def check_owners(
        self, project_id: str, types: dict[str, str], stages: set[tuple[str, str]]
    ) -> None:
        if project_id != self.project_id:
            raise ValueError("image library belongs to another project")
        for item in self.bindings:
            expected = ROLES.get(types.get(item.node_id, ""))
            if item.stage_id is not None:
                if (item.node_id, item.stage_id) not in stages:
                    raise ValueError("unknown image stage")
                expected = "stage"
            if item.role != expected:
                raise ValueError("invalid image owner or role")
