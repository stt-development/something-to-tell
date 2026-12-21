"""Metadata-only validation must not require codecs or a filesystem."""

import pytest

from services.runtime.stt_runtime.schemas.image_library import ImageLibrary


def test_credits_are_independent_but_content_is_immutable() -> None:
    content = dict(sha256="f" * 64, byte_length=23, width=1, height=2, mime="image/png")
    first = dict(id="a", name="First", creator="Writer", content=content)
    second = dict(id="b", name="Second", creator="Artist", content=content)
    library = ImageLibrary.model_validate(dict(project_id="p", assets=[first, second]))
    assert library.assets[0].content == library.assets[1].content
    assert library.assets[0].creator != library.assets[1].creator
    for invalid in [first, {**second, "content": {**content, "width": 3}},
                    {**second, "path": "/tmp/source.png"}]:
        with pytest.raises(ValueError):
            ImageLibrary.model_validate(dict(project_id="p", assets=[first, invalid]))


@pytest.mark.parametrize("override", [
    {"sha256": "bad"}, {"width": 8193}, {"height": 0}, {"byte_length": 20971521},
    {"width": 6000, "height": 5000}, {"mime": "image/gif"},
])
def test_invalid_content_is_rejected_before_publication(override: dict) -> None:
    content = dict(sha256="a" * 64, byte_length=77, width=32, height=32, mime="image/webp")
    with pytest.raises(ValueError):
        ImageLibrary.model_validate(dict(
            project_id="p", assets=[dict(id="a", name="Art", content={**content, **override})],
        ))
