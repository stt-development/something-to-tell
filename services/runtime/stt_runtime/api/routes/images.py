"""Session-bound image reads and one reversible metadata mutation per request."""

from base64 import b64decode
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from ...canon.agent_profiles import CanonProviderProfileError
from ...images.generation import PreviewError, PreviewRequest, generate_preview, is_image_model
from ...images.commands import ImageEdit
from ...images.codec import InvalidImage
from ...images.storage import ImageStoreError, ThumbnailCache
from ...project_history.service import ProjectHistoryError
from ...project_session.errors import ProjectSessionError
from ...project_session.image_commands import edit_images
from ...project_session.image_transfer import originals_for
from ...project_session.service import ProjectSessionRegistry
from ...schemas.image_library import ImageLibrary, LIBRARY_KEY, MAX_IMAGE_BYTES, ThumbnailCrop
from .project_sessions import get_project_session_registry

router = APIRouter(prefix="/images", tags=["images"])
Registry = Annotated[ProjectSessionRegistry, Depends(get_project_session_registry)]
SessionId = Annotated[str, Header(alias="X-Project-Session-Id")]


class ImageRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    command: ImageEdit
    data: str | None = Field(default=None, max_length=4 * ((MAX_IMAGE_BYTES + 2) // 3))


class Catalog(BaseModel):
    library: ImageLibrary
    revision: int


def _error(code, status=409):
    return HTTPException(status, detail={"code": code, "message_key": "images." + code, "parameters": {}})


def _library(registry, active):
    # Never materialize the full graph for a thumbnail.
    project_id = active.manifest.project_id
    with registry.unit_of_work(active.state.session_id) as uow:
        raw = uow.projects.get(project_id).metadata.get(LIBRARY_KEY)
    library = ImageLibrary.model_validate(raw) if raw is not None else ImageLibrary(project_id=project_id)
    if library.project_id != project_id:
        raise _error("image_foreign_owner")
    return library


@router.get("")
def image_catalog(registry: Registry, session_id: SessionId) -> Catalog:
    try:
        active = registry._require_session(session_id)
        with active.write_guard:
            return Catalog(library=_library(registry, active), revision=active.history.summary().history_revision)
    except ProjectSessionError as error:
        raise _error(error.code) from error


@router.post("/generate")
def generate_image_preview(request: Request, body: PreviewRequest, registry: Registry,
                           session_id: SessionId) -> Response:
    try:
        active = registry._require_session(session_id)
        with active.write_guard:
            providers = active.manifest.settings.agent_providers
            agent = providers.agents.image_generator
            if not agent or not is_image_model(agent.model_id):
                raise _error("imageSetup")
            profile_id = agent.provider_profile_override_id or providers.default_provider_profile_id
            if not profile_id:
                raise _error("imageSetup")
            profile = request.app.state.canon_provider_profiles.resolve(profile_id)
            if profile.provider != "openai":
                raise _error("imageSetup")
        # Never hold the session lock while waiting for an external service.
        data = generate_preview(body, agent.model_id, profile.api_key)
        return Response(data, media_type="image/png", headers={"Cache-Control": "no-store"})
    except ProjectSessionError as error:
        raise _error(error.code) from error
    except CanonProviderProfileError:
        raise _error("imageSetup") from None
    except PreviewError as error:
        raise _error(str(error), 502) from None


@router.get("/{asset_id}")
def image_bytes(asset_id: str, registry: Registry, session_id: SessionId, original: bool = False,
                node_id: str | None = None, stage_id: str | None = None) -> Response:
    try:
        active = registry._require_session(session_id)
        with active.write_guard:
            library = _library(registry, active)
            asset = next((a for a in library.assets if a.id == asset_id), None)
            if not asset:
                raise _error("image_missing", 404)
            crop = ThumbnailCrop()
            if node_id is not None:
                binding = next((b for b in library.bindings if b.asset_id == asset.id
                                and b.node_id == node_id and b.stage_id == stage_id), None)
                if not binding:
                    raise _error("image_missing", 404)
                crop = binding.crop
            with originals_for(active) as store:
                data = store.get(asset.content) if original else ThumbnailCache(active.path).render(
                    asset.content, crop, store.get)
            return Response(data, media_type=asset.content.mime if original else "image/webp",
                            headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})
    except ProjectSessionError as error:
        raise _error(error.code) from error
    except (ImageStoreError, InvalidImage, OSError) as error:
        raise _error("image_missing", 404) from error


@router.post("/commands")
def change_project_images(payload: ImageRequest, registry: Registry, session_id: SessionId) -> Catalog:
    try:
        data = b64decode(payload.data, validate=True) if payload.data is not None else None
        active = registry._require_session(session_id)
        with active.write_guard:
            library = edit_images(registry, session_id, payload.command, data)
            return Catalog(library=library, revision=active.history.summary().history_revision)
    except (ProjectSessionError, ProjectHistoryError) as error:
        raise _error(error.code) from error
    except (InvalidImage, ImageStoreError, ValueError) as error:
        code = str(error)
        raise _error(code if code in {"image_in_use", "image_scope_changed", "image_dimensions",
                     "image_length", "image_animated"} else "image_invalid", 422) from error
