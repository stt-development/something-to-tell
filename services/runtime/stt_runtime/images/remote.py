"""Project-bound immutable originals inside the caller's fenced SQL transaction."""

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert

from ..db.remote_ownership import image_originals as images
from ..schemas.image_library import ImageContent
from .codec import inspect_original
from .storage import ImageStoreError, verify_original


class RemoteOriginals:
    def __init__(self, session, project_id: str):
        self.session = session
        self.project_id = project_id

    def get(self, content: ImageContent) -> bytes:
        value = self.session.scalar(select(images.c.original).where(
            images.c.project_id == self.project_id,
            images.c.digest == content.sha256,
            func.length(images.c.original) == content.byte_length,
        ))
        if value is None:
            raise ImageStoreError("image_missing")
        return verify_original(content, bytes(value))

    def put(self, data: bytes) -> ImageContent:
        content = inspect_original(data)
        self.session.execute(insert(images).values(
            project_id=self.project_id, digest=content.sha256, original=data,
        ).on_conflict_do_nothing(index_elements=["project_id", "digest"]))
        self.get(content)
        return content
