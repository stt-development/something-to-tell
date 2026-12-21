"""Decode only static, bounded rasters; never modify a user's source bytes."""

from contextlib import contextmanager
from hashlib import sha256
from io import BytesIO

from ..schemas.image_library import (
    MAX_AXIS, MAX_IMAGE_BYTES, MAX_PIXELS, ImageContent, ThumbnailCrop,
)

THUMB_AXIS = 384
THUMB_BYTES = 128 * 1024
MIMES = {"PNG": "image/png", "JPEG": "image/jpeg", "WEBP": "image/webp"}


class InvalidImage(ValueError):
    """Stable failure independent of codec-specific exception text."""


def _check_size(width: int, height: int) -> None:
    if min(width, height) < 1 or max(width, height) > MAX_AXIS or width * height > MAX_PIXELS:
        raise InvalidImage("image_dimensions")


def _webp_header(data: bytes) -> None:
    # Pillow initializes the WebP animation decoder on open. Reject an oversized
    # canvas or animation before passing the container to the native codec.
    if len(data) < 30 or int.from_bytes(data[4:8], "little") + 8 != len(data):
        raise InvalidImage("image_invalid")
    tag = data[12:16]
    if tag == b"VP8X":
        if data[20] & 2:
            raise InvalidImage("image_animated")
        _check_size(1 + int.from_bytes(data[24:27], "little"), 1 + int.from_bytes(data[27:30], "little"))
    elif tag == b"VP8L":
        packed = int.from_bytes(data[21:25], "little")
        _check_size(1 + (packed & 16383), 1 + ((packed >> 14) & 16383))
    elif tag == b"VP8 ":
        _check_size(int.from_bytes(data[26:28], "little") & 16383,
                    int.from_bytes(data[28:30], "little") & 16383)
    else:
        raise InvalidImage("image_invalid")


@contextmanager
def _decode(data: bytes):
    if not 0 < len(data) <= MAX_IMAGE_BYTES:
        raise InvalidImage("image_length")
    if data.startswith(b"RIFF"):
        _webp_header(data)

    from PIL import Image, ImageOps

    try:
        with Image.open(BytesIO(data), formats=tuple(MIMES)) as image:
            _check_size(*image.size)
            if getattr(image, "n_frames", 1) != 1 or image.get_format_mimetype() == "image/apng":
                raise InvalidImage("image_animated")
            mime = MIMES[image.format]
            if image.format == "PNG":
                # load() alone can ignore a damaged CRC or missing final chunk.
                if not data.endswith(b"\x00\x00\x00\x00IEND\xaeB\x60\x82"):
                    raise InvalidImage("image_invalid")
                with Image.open(BytesIO(data), formats=("PNG",)) as check:
                    check.verify()
            image.load()
            ImageOps.exif_transpose(image, in_place=True)
            yield mime, image
    except InvalidImage:
        raise
    except (OSError, ValueError, SyntaxError, EOFError, Image.DecompressionBombError) as exc:
        raise InvalidImage("image_invalid") from exc


def inspect_original(data: bytes) -> ImageContent:
    """Identify by bytes alone; neither extension nor browser MIME is trusted."""
    with _decode(data) as (mime, image):
        return ImageContent(sha256=sha256(data).hexdigest(), mime=mime,
                            byte_length=len(data), width=image.width, height=image.height)


def thumbnail(data: bytes, crop: ThumbnailCrop) -> bytes:
    """Render a fresh oriented WebP without embedding EXIF, comments or profiles."""
    with _decode(data) as (_, image):
        from math import ceil
        from PIL import Image

        box = (int(image.width * crop.left), int(image.height * crop.top),
               ceil(image.width * crop.right), ceil(image.height * crop.bottom))
        with image.crop(box) as selected:
            selected.thumbnail((THUMB_AXIS, THUMB_AXIS), Image.Resampling.LANCZOS)
            with selected.convert("RGBA") as small:
                small.info.clear()
                # Noisy alpha channels can exceed the byte budget at full resolution.
                for side in (THUMB_AXIS, 256, 128):
                    small.thumbnail((side, side))
                    output = BytesIO()
                    small.save(output, "WEBP", quality=80)
                    if output.tell() <= THUMB_BYTES:
                        return output.getvalue()
    raise InvalidImage("thumbnail_limit")
