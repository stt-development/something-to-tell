"""Original geometric walkthrough art. SPDX-License-Identifier: GPL-3.0-or-later."""

from io import BytesIO
from pathlib import Path

from .storage import LocalOriginals
from ..schemas.image_library import ImageAsset, ImageBinding, ImageLibrary


def _pictures():
    # Draw once inside the staging folder, never on project open or startup import.
    from PIL import Image, ImageDraw

    ink, sea, gold, paper = "#192f46", "#25747c", "#ffc268", "#fff3d4"
    portrait = Image.new("RGB", (320, 384), sea)
    d = ImageDraw.Draw(portrait)
    d.ellipse((26, 34, 294, 302), gold)
    d.ellipse((2, 260, 318, 550), ink)
    d.polygon([(90, 245), (160, 360), (230, 245)], paper)
    d.rounded_rectangle((76, 80, 244, 284), 80, "#cd805a")
    d.polygon([(76, 152), (105, 212), (158, 196), (213, 212), (244, 152),
               (235, 250), (160, 302), (85, 250)], ink)
    d.arc((135, 205, 185, 225), 0, 180, paper, 4)
    for x in (118, 202):
        d.ellipse((x-6, 159, x+6, 171), ink)
        d.line((x-16, 149, x+16, 145), ink, 7)
    d.ellipse((51, 35, 269, 140), ink)
    d.rounded_rectangle((72, 96, 249, 134), 10, ink)
    d.line((78, 105, 243, 105), gold, 6)
    d.polygon([(160, 55), (177, 74), (160, 93), (143, 74)], gold)
    yield "node-dockmaster", "portrait", "Ilya Voss", portrait

    book = Image.new("RGB", (256, 256), paper)
    d = ImageDraw.Draw(book)
    d.rounded_rectangle((43, 21, 213, 235), 16, ink)
    d.rounded_rectangle((51, 194, 206, 225), 10, gold)
    d.rectangle((69, 32, 201, 188), sea)
    d.rectangle((80, 42, 190, 178), outline=gold, width=3)
    d.rectangle((44, 99, 211, 121), ink)
    d.ellipse((99, 74, 171, 146), "#b94334", gold, 5)
    d.polygon([(135, 88), (151, 110), (135, 132), (119, 110)], gold)
    yield "node-sealed-ledger", "icon", "Sealed Ledger", book

    harbor = Image.new("RGB", (960, 320), "#f6ab79")
    d = ImageDraw.Draw(harbor)
    d.ellipse((575, 32, 747, 204), paper)
    d.polygon([(0, 105), (140, 72), (395, 165), (520, 132), (795, 180),
               (960, 85), (960, 230), (0, 230)], "#82677a")
    d.rectangle((0, 212, 960, 320), sea)
    for x in range(0, 360, 60):
        y = 116 + x % 53
        d.rectangle((x, y, x+60, 222), ink)
        d.polygon([(x, y), (x+30, y-28), (x+60, y)], ink)
        d.rectangle((x+15, y+13, x+25, y+30), gold)
    d.polygon([(390, 208), (562, 208), (531, 237), (427, 237)], ink)
    d.line((464, 54, 464, 210), ink, 7)
    d.polygon([(473, 59), (473, 196), (561, 196)], paper)
    d.polygon([(454, 96), (454, 196), (389, 196)], gold)
    for y in range(222, 320, 13):
        width = 25+y % 46
        d.line((661-width, y, 661+width, y), gold, 5)
    d.polygon([(748, 256), (956, 184), (960, 320), (855, 320)], ink)
    for x in (801, 893, 946):
        d.rectangle((x, 154, x+14, 271), ink)
    yield "node-opening", "cover", "Glass Harbor", harbor


def install_art(directory: Path, project_id: str) -> ImageLibrary:
    store = LocalOriginals(directory, project_id)
    assets, bindings = [], []
    for owner, role, name, image in _pictures():
        stream = BytesIO()
        image.save(stream, format="PNG")
        key = f"gate-{role}"
        assets.append(ImageAsset(id=key, content=store.put(stream.getvalue()), name=name,
                                 creator="stt-development", source="Aurora Gate", license="GPL-3.0-or-later"))
        bindings.append(ImageBinding(node_id=owner, role=role, asset_id=key, primary=True, order=0))
    return ImageLibrary(project_id=project_id, assets=assets, bindings=bindings)
