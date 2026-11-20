#!/usr/bin/env -S uv run
"""Screenshot the threshold pages and the board into out/shots/ for design review."""

import argparse
import json
import math
import re
import sys
import tempfile
from collections.abc import Callable
from pathlib import Path

from playwright.sync_api import Browser, Locator, Page, Route, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tests"))

from steps import objects as objs  # noqa: E402
from steps.harness import ServerProcess, launch_chromium  # noqa: E402

SHOTS = ROOT / "out" / "shots"
OPS_PATH = re.compile(r"/c/[^/]+/ops$")
WIDTHS: dict[str, dict[str, int]] = {
    "desktop": {"width": 1440, "height": 900},
    "narrow": {"width": 390, "height": 844},
}
CHAMBER_NAME = "The Iron Vault"
TOO_LONG_NAME = "x" * 121
WRONG_OBOL = "not-an-obol"
MEMBER_NAME = "Brother Anselm"
TOO_LONG_MEMBER_NAME = "Brother Anselm of the Seventh Sealed Ossuary"
REFUSED_LABEL = "Sealed crypt"
REFUSAL = "invalid_size"
SETTLE_MS = 300

Capture = Callable[[Page, ServerProcess], None]


def settle(page: Page) -> None:
    page.evaluate("document.fonts.ready")
    page.wait_for_timeout(SETTLE_MS)


def open_page(page: Page, url: str) -> None:
    page.goto(url)
    settle(page)


def landing_initial(page: Page, server: ServerProcess) -> None:
    open_page(page, f"{server.base}/")


def landing_error(page: Page, server: ServerProcess) -> None:
    open_page(page, f"{server.base}/")
    page.locator("#create input[name=name]").fill(TOO_LONG_NAME)
    page.locator("#create button").click()
    page.locator("#join input[name=obol]").fill(WRONG_OBOL)
    page.locator("#join button").click()
    page.locator('#create [role="alert"]').wait_for()
    page.locator('#join [role="alert"]').wait_for()
    settle(page)


def landing_reveal(page: Page, server: ServerProcess) -> None:
    open_page(page, f"{server.base}/")
    page.locator("#create input[name=name]").fill(CHAMBER_NAME)
    page.locator("#create button").click()
    page.locator('[aria-label="obol"]').wait_for()
    settle(page)


def create_chamber(page: Page, base: str) -> dict[str, str]:
    created = page.request.post(f"{base}/chambers", data={"name": CHAMBER_NAME})
    assert created.ok, f"could not create a chamber: {created.status} {created.text()}"
    return created.json()


def join_initial(page: Page, server: ServerProcess) -> None:
    chamber = create_chamber(page, server.base)
    open_page(page, f"{server.base}/c/{chamber['id']}")


def join_error(page: Page, server: ServerProcess) -> None:
    join_initial(page, server)
    page.locator("input[name=obol]").fill(WRONG_OBOL)
    page.locator("form button").click()
    page.locator('[role="alert"]').wait_for()
    settle(page)


def sample_objects() -> list[objs.JSON]:
    """A small map: two rooms, a polygon room, a POI, a dark polygon POI, a line between rooms, and a note."""
    crypt = objs.room(x=120, y=120, w=220, h=160, label="Crypt")
    nave = objs.room(x=340, y=150, w=180, h=100, label="Nave")
    chapel = objs.room(x=620, y=120, w=160, h=180, shape="poly", label="Chapel", points=objs.poly_points([(0, 0), (1, 0.1), (0.9, 1), (0.1, 0.9)]))
    well = objs.poi(x=420, y=240, w=20, h=20, label="Well")
    idol_points = objs.poly_points([(0.5, 0), (0.9, 0.2), (1, 0.5), (0.9, 0.8), (0.5, 1), (0.1, 0.8), (0, 0.5), (0.1, 0.2)])
    idol = objs.poi(x=200, y=330, w=60, h=60, shape="poly", points=idol_points, color="#2b2420", label="Idol")
    passage = objs.line(label="Passage", points=[objs.attached_end(nave["id"]), objs.attached_end(chapel["id"])])
    note = objs.note(x=840, y=160, w=180, h=90, text="The vault door is barred from within.")
    return [crypt, nave, chapel, well, idol, passage, note]


def open_board(page: Page, base: str, objects: list[objs.JSON] | None = None) -> Locator:
    chamber = create_chamber(page, base)
    joined = page.request.post(f"{base}/join", data={"obol": chamber["obol"]})
    assert joined.ok, f"could not join the chamber: {joined.status} {joined.text()}"

    for obj in objects if objects is not None else sample_objects():
        added = page.request.post(f"{base}/c/{chamber['id']}/ops", data=objs.add_op(obj))
        assert added.ok, f"could not add a {obj['kind']}: {added.status} {added.text()}"

    open_page(page, f"{base}/c/{chamber['id']}")
    canvas = page.locator("canvas").first
    canvas.wait_for()
    return canvas


def name_field(page: Page) -> Locator:
    return page.get_by_role("dialog", name="name", exact=True).get_by_role("textbox", name="Thy name", exact=True)


def board_entered(page: Page, base: str) -> Locator:
    canvas = open_board(page, base)
    name_field(page).fill(MEMBER_NAME)
    name_field(page).press("Enter")
    settle(page)
    return canvas


def board_notes(page: Page, server: ServerProcess) -> None:
    sheet = objs.note(
        x=200,
        y=660,
        w=300,
        h=150,
        text="# Inventory\n|---|---|\nHP   12   AC   14\nPotion  **2**\nRope   1",
        color="#f2e3bd",
    )
    reminder = objs.note(x=520, y=660, w=180, h=100, text="The vault door is barred from within.", color="#f2e3bd")
    canvas = open_board(page, server.base, [sheet, reminder])
    name_field(page).fill(MEMBER_NAME)
    name_field(page).press("Enter")
    settle(page)
    canvas.click(position={"x": 200, "y": 660})
    settle(page)


def board(page: Page, server: ServerProcess) -> None:
    canvas = board_entered(page, server.base)
    canvas.click(position={"x": 160, "y": 150})
    settle(page)


def board_name(page: Page, server: ServerProcess) -> None:
    open_board(page, server.base)
    name_field(page).fill(TOO_LONG_MEMBER_NAME)
    name_field(page).press("Enter")
    page.get_by_role("dialog", name="name", exact=True).get_by_role("alert").wait_for()
    settle(page)


def refuse_ops(route: Route) -> None:
    route.fulfill(status=422, content_type="application/json", body=json.dumps({"error": REFUSAL}))


def board_notice(page: Page, server: ServerProcess) -> None:
    canvas = board_entered(page, server.base)
    page.get_by_role("button", name="room", exact=True).click()
    canvas.click(position={"x": 160, "y": 150})
    page.route(OPS_PATH, refuse_ops)
    label = page.get_by_label("label", exact=True)
    label.fill(REFUSED_LABEL)
    label.press("Enter")
    page.get_by_role("list", name="notices", exact=True).get_by_role("listitem").first.wait_for()
    settle(page)


def board_disconnected(page: Page, server: ServerProcess) -> None:
    board_entered(page, server.base)
    server.stop()
    page.get_by_role("alert").filter(has_text=re.compile("disconnected", re.IGNORECASE)).wait_for()
    settle(page)


def board_rejoin(page: Page, server: ServerProcess) -> None:
    canvas = board_entered(page, server.base)
    page.context.clear_cookies()
    canvas.click(position={"x": 160, "y": 150})
    label = page.get_by_label("label", exact=True)
    label.fill(REFUSED_LABEL)
    label.press("Enter")
    page.get_by_role("dialog", name="rejoin", exact=True).wait_for()
    settle(page)


LINE_COLOR = "#4a4036"


def trail(start: objs.JSON, end: objs.JSON, *, bends: tuple[tuple[float, float], ...] = (), weight: str = "fine", dash: str = "solid", color: str = LINE_COLOR, label: str = "") -> objs.JSON:
    """A line anchored at the world origin between two objects, bending through world points."""
    props = {"weight": weight, "dash": dash, "color": color, "label": label, "points": [objs.attached_end(start["id"]), objs.attached_end(end["id"])]}
    if bends:
        props["bends"] = objs.bends_at(list(bends))
    return objs.line(x=0, y=0, props=props)


def place(name: str, x: float, y: float) -> objs.JSON:
    return objs.poi(x=x, y=y, w=0, h=0, shape="point", label=name)


def line_objects() -> list[objs.JSON]:
    """Rooms joined by lines, a note pinned to a room, and an overland map of places joined by trails of each style."""
    crypt = objs.room(x=80, y=100, w=220, h=150, label="Crypt")
    nave = objs.room(x=440, y=60, w=200, h=130, label="Nave")
    vestry = objs.room(x=430, y=330, w=150, h=110, label="Vestry")
    lever = objs.note(x=90, y=380, w=180, h=70, text="A lever hides behind the altar.")
    hollow = place("Hollow", 780, 140)
    mill = place("Mill", 1000, 110)
    barrow = place("Barrow", 1220, 230)
    tower = place("Tower", 930, 380)
    ford = place("Ford", 1160, 470)
    shrine = place("Shrine", 800, 590)
    places = [hollow, mill, barrow, tower, ford, shrine]
    trails = [
        trail(crypt, nave, bends=[(370, 210)]),
        trail(nave, vestry, bends=[(560, 260)]),
        trail(lever, crypt),
        trail(hollow, mill, bends=[(890, 100)], weight="bold", label="King's road"),
        trail(mill, barrow, bends=[(1110, 150)], weight="bold"),
        trail(hollow, tower, bends=[(820, 260), (880, 330)], weight="hair", dash="dashed"),
        trail(tower, ford, bends=[(1040, 400)], dash="dashed", label="Drovers' path"),
        trail(barrow, ford, bends=[(1250, 340), (1180, 400)], weight="bold", color="#4f6470", label="Wyrm"),
        trail(tower, shrine, bends=[(900, 500)], dash="dotted", color="#8c3a2e"),
    ]
    return [crypt, nave, vestry, lever, *places, *trails]


def lines_board(page: Page, server: ServerProcess) -> Locator:
    canvas = open_board(page, server.base, line_objects())
    name_field(page).fill(MEMBER_NAME)
    name_field(page).press("Enter")
    settle(page)
    return canvas


def drag_along(page: Page, canvas: Locator, points: list[tuple[float, float]], release: bool = True) -> None:
    box = canvas.bounding_box()
    assert box is not None
    page.mouse.move(box["x"] + points[0][0], box["y"] + points[0][1])
    page.mouse.down()
    for x, y in points[1:]:
        page.mouse.move(box["x"] + x, box["y"] + y)
    if release:
        page.mouse.up()


def sweep() -> list[tuple[float, float]]:
    """A smooth S-shaped hand stroke, sampled as a pointer reports it, with a little jitter."""
    return [(60 + 640 * (step / 80), 690 + 70 * math.sin(step / 80 * 2 * math.pi + 0.6) + 1.5 * math.sin(step * 2.3)) for step in range(81)]


NEAR_STRAIGHT = [(180, 420), (240, 417), (300, 423), (360, 418), (420, 422), (480, 419)]


def board_lines(page: Page, server: ServerProcess) -> None:
    """The crypt-to-nave line selected, with its bend and span handles."""
    canvas = lines_board(page, server)
    canvas.click(position={"x": 372, "y": 205})
    settle(page)


def board_lines_tool(page: Page, server: ServerProcess) -> None:
    lines_board(page, server)
    page.get_by_role("button", name="line", exact=True).click()
    settle(page)


def board_lines_stroke(page: Page, server: ServerProcess) -> None:
    canvas = lines_board(page, server)
    page.get_by_role("button", name="line", exact=True).click()
    drag_along(page, canvas, sweep(), release=False)
    settle(page)


def board_lines_drawn(page: Page, server: ServerProcess) -> None:
    canvas = lines_board(page, server)
    for stroke in (NEAR_STRAIGHT, sweep()):
        page.get_by_role("button", name="line", exact=True).click()
        drag_along(page, canvas, stroke)
        settle(page)
    page.get_by_role("button", name="select", exact=True).click()
    canvas.click(position={"x": 60 + 640 * 0.4, "y": 690 + 70 * math.sin(0.4 * 2 * math.pi + 0.6)})
    settle(page)


def board_lines_moved(page: Page, server: ServerProcess) -> None:
    """The crypt dragged away: its lines' ends follow it, their bends stay where they were."""
    canvas = lines_board(page, server)
    drag_along(page, canvas, [(150, 140), (150, 330), (150, 520)])
    settle(page)


def board_lines_far(page: Page, server: ServerProcess) -> None:
    canvas = lines_board(page, server)
    box = canvas.bounding_box()
    assert box is not None
    page.mouse.move(box["x"] + 40, box["y"] + 40)
    for _ in range(3):
        page.mouse.wheel(0, 120)
        page.wait_for_timeout(50)
    settle(page)


SURFACES: dict[str, Capture] = {
    "landing-initial": landing_initial,
    "landing-error": landing_error,
    "landing-reveal": landing_reveal,
    "join-initial": join_initial,
    "join-error": join_error,
    "board": board,
    "board-notes": board_notes,
    "board-name": board_name,
    "board-notice": board_notice,
    "board-disconnected": board_disconnected,
    "board-rejoin": board_rejoin,
    "board-lines": board_lines,
    "board-lines-far": board_lines_far,
    "board-lines-tool": board_lines_tool,
    "board-lines-stroke": board_lines_stroke,
    "board-lines-drawn": board_lines_drawn,
    "board-lines-moved": board_lines_moved,
}


def selects(pattern: str, surface: str) -> bool:
    return surface == pattern or surface.startswith(f"{pattern}-")


def capture_all(browser: Browser, server: ServerProcess, out: Path, only: list[str]) -> list[Path]:
    written: list[Path] = []

    for width_name, viewport in WIDTHS.items():
        for surface, capture in SURFACES.items():
            if only and not any(selects(pattern, surface) for pattern in only):
                continue

            context = browser.new_context(viewport=viewport, device_scale_factor=1, locale="en-US")
            try:
                page = context.new_page()
                capture(page, server)
                path = out / f"{surface}-{width_name}.png"
                page.screenshot(path=str(path), full_page=True)
                written.append(path)
            finally:
                context.close()
                server.ensure_started()

    return written


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("surfaces", nargs="*", metavar="surface", help=f"a page (landing, join, board) or one of {', '.join(SURFACES)} (default: all)")
    parser.add_argument("--binary", default=str(ROOT / "out" / "cudgelvtt"))
    parser.add_argument("--out", type=Path, default=SHOTS)
    options = parser.parse_args()

    unknown = [pattern for pattern in options.surfaces if not any(selects(pattern, surface) for surface in SURFACES)]
    if unknown:
        parser.error(f"unknown surfaces: {', '.join(unknown)}")

    options.out.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="cudgelvtt-shots-") as workdir:
        server = ServerProcess(options.binary, Path(workdir))
        server.start()

        try:
            with sync_playwright() as playwright:
                browser = launch_chromium(playwright)
                try:
                    written = capture_all(browser, server, options.out, options.surfaces)
                finally:
                    browser.close()
        finally:
            server.stop()

    for path in written:
        print(path.relative_to(ROOT) if path.is_relative_to(ROOT) else path)

    return 0


if __name__ == "__main__":
    sys.exit(main())
