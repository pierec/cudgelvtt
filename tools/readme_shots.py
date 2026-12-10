#!/usr/bin/env -S uv run
"""Retake the README screenshots into doc/screenshots/ from a fresh server and a staged chamber."""

import argparse
import sys
import tempfile
from collections.abc import Callable
from pathlib import Path

from playwright.sync_api import Browser, Page, sync_playwright

from shots import (
    beckon_at,
    create_chamber,
    labelled_point,
    name_field,
    open_page,
    settle,
)

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tests"))

from steps import objects as objs  # noqa: E402
from steps.harness import ServerProcess, launch_chromium  # noqa: E402

SCREENSHOTS = ROOT / "doc" / "screenshots"
DEFAULT_PICTURE = ROOT / "tools" / "readme_shots_img_00.png"
PICTURE_TYPES = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
}

THRESHOLD_VIEWPORT = {"width": 1024, "height": 1024}
BOARD_VIEWPORT = {"width": 1500, "height": 1300}
MEMBER_NAME = "Brother Anselm"
CALLER_NAME = "Sister Agnes"

INK = "#4a4036"
DOOR = "#c9a66b"
PARCHMENT = "#f2e3bd"
MOSS = "#6b7a5e"
WATER = "#9fb0b8"
BLOOD = "#a62c21"


class Staging:
    """What every shot needs: the server, the board's picture, and the chamber's name."""

    def __init__(self, server: ServerProcess, picture: Path, chamber_name: str) -> None:
        self.server = server
        self.picture = picture
        self.chamber_name = chamber_name


Shot = Callable[[Page, Staging], None]


def landing(page: Page, staging: Staging) -> None:
    open_page(page, f"{staging.server.base}/")


def join(page: Page, staging: Staging) -> None:
    chamber = create_chamber(page, staging.server.base, staging.chamber_name)
    open_page(page, f"{staging.server.base}/c/{chamber['id']}")


def obol_reveal(page: Page, staging: Staging) -> None:
    open_page(page, f"{staging.server.base}/")
    page.locator("#create button").click()
    page.locator('[aria-label="obol"]').wait_for()
    page.mouse.move(0, 0)
    settle(page)


def character_sheet() -> objs.JSON:
    text = "\n".join(
        [
            "# Brother Anselm",
            "the penitent",
            "---",
            " **HP**: 4/6",
            "  **A**: 1",
            "**STR**: 12/14",
            "**DEX**: 9/9",
            "**WIL**: 15/15",
            "",
            "[x] Deprived",
            "---",
            "**Inventory**",
            " 1. Mace (d6)",
            " 2. Censer",
            " 3. Holy water (2)",
            " 4. Torches (3)",
            " 5. Rations (1)",
            " 6. Crowbar",
            " 7. ---",
            " 8. 40GP",
            " 9. ",
            "10. ",
        ]
    )
    return objs.note(x=12.5, y=25, w=57.5, h=110, text=text, color=PARCHMENT)


def place(name: str, x: float, y: float, color: str = INK) -> objs.JSON:
    return objs.poi(x=x, y=y, w=0, h=0, shape="point", label=name, color=color)


def trail(
    start: objs.JSON,
    end: objs.JSON,
    *,
    bends: list[tuple[float, float]],
    dash: str = "solid",
    weight: str = "fine",
    label: str = "",
    color: str = INK,
) -> objs.JSON:
    props = {
        "weight": weight,
        "dash": dash,
        "color": color,
        "label": label,
        "points": [
            objs.attached_end(start["id"]),
            objs.attached_end(end["id"]),
        ],
        "bends": objs.bends_at(bends),
    }
    return objs.line(x=0, y=0, props=props)


def overland() -> list[objs.JSON]:
    """Four places joined by trails of each style, the keep's ford marked in red."""
    highwater = place("Highwater", 110, 32.5)
    mill = place("the drowned mill", 185, 22.5)
    ford = place("Gallows Ford", 245, 45, color=BLOOD)
    keep = place("the Sunken Keep", 140, 92.5)
    return [
        highwater,
        mill,
        ford,
        keep,
        trail(
            highwater,
            mill,
            bends=[(145, 15)],
            dash="dotted",
            label="(3 watches)",
        ),
        trail(
            mill,
            ford,
            bends=[(220, 25), (225, 42.5)],
            dash="dashed",
            label="(1 watch)",
        ),
        trail(
            highwater,
            keep,
            bends=[(127.5, 55), (122.5, 75)],
            weight="bold",
            label="(2 watches)",
        ),
        trail(
            ford,
            keep,
            bends=[(215, 80)],
            dash="dotted",
            color="#4f6470",
            label="(2 watches)",
        ),
    ]


def door(x: float, y: float) -> objs.JSON:
    return objs.poi(x=x, y=y, w=5, h=5, color=DOOR)


def dungeon() -> list[objs.JSON]:
    """The keep's first level."""
    stair = objs.room(
        x=127.5,
        y=125,
        w=60,
        h=30,
        shape="poly",
        label="the antechamber",
        points=objs.poly_points([(0.33, 0), (1, 0), (0.67, 1), (0, 1)]),
    )
    gatehouse = objs.room(
        x=127.5,
        y=155,
        w=50,
        h=50,
        label="ritual site",
    )
    cloister = objs.room(
        x=177.5,
        y=170,
        w=30,
        h=10,
        label="mossy corridor",
        color=MOSS,
    )
    cistern = objs.room(
        x=207.5,
        y=160,
        w=35,
        h=30,
        shape="ellipse",
        label="flooded cistern",
        color=WATER,
    )
    yew = objs.poi(
        x=221,
        y=179,
        w=7.5,
        h=7.5,
        shape="poly",
        color="#2f5a2a",
        label="a drowned yew",
        points=objs.poly_points(
            [
                (0.4, 0),
                (1, 0.25),
                (0.9, 0.8),
                (0.45, 1),
                (0, 0.6),
                (0.1, 0.15),
            ]
        ),
    )
    altar = objs.poi(x=135, y=185, w=5, h=10, color="#1f1a17", label="black altar")
    relic = place("Anselm", 152.5, 167.5, color="#1d2a6b")
    doors = [
        door(162.5, 152.5),
        door(175, 172.5),
        door(205, 172.5),
        door(240, 172.5),
        door(160, 122.5),
    ]
    return [stair, gatehouse, cloister, cistern, yew, altar, relic, *doors]


def upload_picture(
    page: Page, base: str, chamber: dict[str, str], picture: Path
) -> objs.JSON:
    content_type = PICTURE_TYPES.get(picture.suffix.lower())
    assert content_type, (
        f"cannot tell the picture's type from {picture.name}: use one of {', '.join(PICTURE_TYPES)}"
    )
    uploaded = page.request.post(
        f"{base}/c/{chamber['id']}/img",
        data=picture.read_bytes(),
        headers={"Content-Type": content_type},
    )
    assert uploaded.ok, (
        f"could not upload the picture: {uploaded.status} {uploaded.text()}"
    )
    return uploaded.json()


def handout(picture: objs.JSON, cistern: objs.JSON) -> list[objs.JSON]:
    """A picture pinned to the cistern by a note, the way a GM shares what the players just found."""
    width = 55
    height = width * picture["natural_h"] / picture["natural_w"]
    image = objs.image(
        file=picture["file"],
        natural_w=picture["natural_w"],
        natural_h=picture["natural_h"],
        x=200,
        y=217.5,
        w=width,
        h=height,
    )
    note = objs.note(
        x=157.5,
        y=222.5,
        w=37.5,
        h=20,
        text="this weird lil' guy dwells within the cistern",
        color=PARCHMENT,
    )
    return [
        image,
        note,
        trail(
            note,
            cistern,
            bends=[(185, 212.5), (215, 200)],
            dash="dotted",
            color="#5a4a6b",
        ),
    ]


def hexmap() -> list[objs.JSON]:
    """A small hexmap of woodland, marshes, a lake, and a few landmarks."""
    size = 22.5
    height = size * 3**0.5 / 2
    terrain = [
        [MOSS, MOSS, MOSS, "#87917a", "#87917a"],
        [MOSS, MOSS, "#87917a", WATER, WATER],
        [MOSS, "#87917a", "#87917a", WATER, WATER],
        [MOSS, "#87917a", "#87917a", WATER, WATER],
    ]
    tiles = [
        {
            "id": objs.new_id(), "kind": "hex", "parent": "", "rot": 0,
            "x": 250 + column * size * 0.75,
            "y": 85 + row * height + (column % 2) * height / 2,
            "w": size, "h": height, "z": 0,
            "props": {"orientation": "flat", "label": "", "color": terrain[row][column]},
        }
        for column in range(len(terrain[0]))
        for row in range(len(terrain))
    ]
    landmarks = [
        place("Old watchtower", 278.125, 123.97),
        place("Witch's ford", 311.875, 143.2, color=BLOOD),
        place("Reed shrine", 328.75, 162.94),
    ]
    return [*tiles, *landmarks]


def reminder() -> objs.JSON:
    return objs.note(
        x=12.5,
        y=140,
        w=50,
        h=22.5,
        text="next session: the ferryman calls in his debt",
        color=PARCHMENT,
    )


def stage_board(page: Page, base: str, chamber: dict[str, str], picture: Path) -> None:
    joined = page.request.post(f"{base}/join", data={"obol": chamber["obol"]})
    assert joined.ok, f"could not join the chamber: {joined.status} {joined.text()}"

    rooms = dungeon()
    cistern = next(
        obj for obj in rooms if obj["props"].get("label") == "flooded cistern"
    )
    staged = [
        character_sheet(),
        reminder(),
        *overland(),
        *hexmap(),
        *rooms,
        *handout(upload_picture(page, base, chamber, picture), cistern),
    ]

    for obj in staged:
        added = page.request.post(
            f"{base}/c/{chamber['id']}/ops", data=objs.add_op(obj)
        )
        assert added.ok, f"could not add a {obj['kind']}: {added.status} {added.text()}"


def take_seat(page: Page, base: str, chamber: dict[str, str], name: str) -> None:
    joined = page.request.post(f"{base}/join", data={"obol": chamber["obol"]})
    assert joined.ok, f"could not join the chamber: {joined.status} {joined.text()}"
    open_page(page, f"{base}/c/{chamber['id']}")
    page.locator("canvas").first.wait_for()
    name_field(page).fill(name)
    name_field(page).press("Enter")
    settle(page)


def board(page: Page, staging: Staging) -> None:
    """Two members at the table: the other one beckons to the cistern while this seat has the ritual site selected."""
    base = staging.server.base
    chamber = create_chamber(page, base, staging.chamber_name)
    stage_board(page, base, chamber, staging.picture)
    take_seat(page, base, chamber, MEMBER_NAME)

    assert page.context.browser is not None
    other = page.context.browser.new_context(
        viewport=page.viewport_size, device_scale_factor=1, locale="en-US"
    )
    caller = other.new_page()
    take_seat(caller, base, chamber, CALLER_NAME)

    canvas = page.locator("canvas").first
    canvas.click(
        position={
            "x": labelled_point(page, "ritual site")[0],
            "y": labelled_point(page, "ritual site")[1] + 60,
        }
    )
    beckon_at(
        caller,
        caller.locator("canvas").first,
        labelled_point(caller, "flooded cistern"),
    )
    page.mouse.move(0, 0)
    settle(page)


SHOTS: dict[str, tuple[Shot, dict[str, int]]] = {
    "landing": (landing, THRESHOLD_VIEWPORT),
    "obolreveal": (obol_reveal, THRESHOLD_VIEWPORT),
    "join": (join, THRESHOLD_VIEWPORT),
    "board": (board, BOARD_VIEWPORT),
}


def take_all(
    browser: Browser,
    staging: Staging,
    out: Path,
    only: list[str],
    scale: float,
) -> list[Path]:
    written: list[Path] = []

    for name, (shot, viewport) in SHOTS.items():
        if only and name not in only:
            continue

        context = browser.new_context(
            viewport=viewport,
            device_scale_factor=scale,
            locale="en-US",
        )
        try:
            page = context.new_page()
            shot(page, staging)
            path = out / f"{name}.png"
            page.screenshot(path=str(path))
            written.append(path)
        finally:
            for other in browser.contexts:
                other.close()

    return written


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "shots",
        nargs="*",
        metavar="shot",
        help=f"one of {', '.join(SHOTS)} (default: all)",
    )
    parser.add_argument(
        "--binary",
        default=str(ROOT / "out" / "cudgelvtt"),
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=SCREENSHOTS,
    )
    parser.add_argument(
        "--picture",
        type=Path,
        default=DEFAULT_PICTURE,
        help="the handout pinned on the board (default: tools/readme_shots_img_00.png)",
    )
    parser.add_argument("--chamber-name", default="The Sunken Keep")
    parser.add_argument(
        "--scale",
        type=float,
        default=1,
        help="device pixels per CSS pixel; 2 gives retina-sharp shots",
    )
    options = parser.parse_args()

    unknown = [shot for shot in options.shots if shot not in SHOTS]
    if unknown:
        parser.error(f"unknown shots: {', '.join(unknown)}")

    options.out.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="cudgelvtt-readme-") as workdir:
        server = ServerProcess(options.binary, Path(workdir))
        server.start()

        try:
            with sync_playwright() as playwright:
                browser = launch_chromium(playwright)
                try:
                    written = take_all(
                        browser,
                        Staging(server, options.picture, options.chamber_name),
                        options.out,
                        options.shots,
                        options.scale,
                    )
                finally:
                    browser.close()
        finally:
            server.stop()

    for path in written:
        print(path.relative_to(ROOT) if path.is_relative_to(ROOT) else path)

    return 0


if __name__ == "__main__":
    sys.exit(main())
