"""Stateless previews. Never send project metadata, library entries or conversation history."""

from base64 import b64decode
from http.client import HTTPException, HTTPSConnection
import json
import re
from secrets import token_hex

from pydantic import BaseModel, ConfigDict, Field

from ..schemas.image_library import MAX_IMAGE_BYTES

_ENCODED_LIMIT = 4 * ((MAX_IMAGE_BYTES + 2) // 3)


class PreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    prompt: str = Field(min_length=1, max_length=4000)
    previous: str | None = Field(default=None, min_length=1, max_length=_ENCODED_LIMIT)


class PreviewError(ValueError):
    """Only stable codes may reach the UI; provider responses can echo private prompts."""


def is_image_model(model: str | None) -> bool:
    return bool(re.fullmatch(r"gpt-image-[0-9][a-z0-9.-]*", model or ""))


def _png(encoded: str) -> bytes:
    from .codec import inspect_original

    if not isinstance(encoded, str) or len(encoded) > _ENCODED_LIMIT:
        raise ValueError("invalid image")
    data = b64decode(encoded, validate=True)
    if inspect_original(data).mime != "image/png":
        raise ValueError("expected PNG")
    return data


def _edit(fields: dict[str, str], previous: bytes) -> tuple[str, bytes]:
    boundary = token_hex(24)
    parts = [
        f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode()
        for name, value in fields.items()
    ]
    parts.extend((
        (f'--{boundary}\r\nContent-Disposition: form-data; name="image[]"; '
         'filename="preview.png"\r\nContent-Type: image/png\r\n\r\n').encode(),
        previous, f"\r\n--{boundary}--\r\n".encode(),
    ))
    return f"multipart/form-data; boundary={boundary}", b"".join(parts)


def generate_preview(request: PreviewRequest, model: str, api_key: str) -> bytes:
    fields = {"model": model, "prompt": request.prompt}
    endpoint = "generations"
    mime, body = "application/json", json.dumps(fields).encode()
    if request.previous is not None:
        try:
            mime, body = _edit(fields, _png(request.previous))
        except ValueError:
            raise PreviewError("invalidPreview") from None
        endpoint = "edits"

    # No redirects or automatic retries: the provider may already have billed this request.
    connection = HTTPSConnection("api.openai.com", timeout=180)
    try:
        connection.request("POST", "/v1/images/" + endpoint, body, {
            "Content-Type": mime, "Authorization": "Bearer " + api_key,
        })
        result = connection.getresponse()
        if result.status != 200:
            raise PreviewError({401: "imageAuth", 403: "imageAuth", 429: "imageLimit",
                                400: "imageRejected"}.get(result.status, "generationFailed"))
        limit = _ENCODED_LIMIT + 65536
        raw = result.read(limit + 1)
        if len(raw) > limit:
            raise PreviewError("generationFailed")
        return _png(json.loads(raw)["data"][0]["b64_json"])
    except PreviewError:
        raise
    except (HTTPException, OSError, ValueError, TypeError, IndexError, KeyError, RecursionError):
        raise PreviewError("generationFailed") from None
    finally:
        connection.close()
