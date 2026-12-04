#!/usr/bin/env -S uv run
"""Screenshot the threshold pages and the board into out/shots/ for design review."""

import argparse
import json
import math
import re
import sys
import tempfile
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path

from playwright.sync_api import Browser, Locator, Page, Route, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tests"))

from steps import images  # noqa: E402
from steps import objects as objs  # noqa: E402
from steps.harness import ServerProcess, launch_chromium  # noqa: E402

SHOTS = ROOT / "out" / "shots"
OPS_PATH = re.compile(r"/c/[^/]+/ops$")
WIDTHS: dict[str, dict[str, int]] = {
    "desktop": {"width": 1440, "height": 900},
    "reported": {"width": 1280, "height": 900},
    "compact": {"width": 800, "height": 900},
    "min": {"width": 640, "height": 900},
    "narrow": {"width": 390, "height": 844},
    "tiny": {"width": 320, "height": 800},
}
CHAMBER_NAME = "The Iron Vault"
LONG_CHAMBER_NAME = "The Drowned Hall of the Seventh Sealed Ossuary beneath the Ashen Abbey where the Iron Choir keeps its vigils until dawn."
WRONG_OBOL = "not-an-obol"
DANAKE = "obol-of-the-dead"
WRONG_DANAKE = "not-a-danake"
MEMBER_NAME = "Brother Anselm"
TOO_LONG_MEMBER_NAME = "Brother Anselm of the Seventh Sealed Ossuary"
REFUSED_LABEL = "Sealed crypt"
REFUSAL = "invalid_size"
MISSING_PATH = "/nowhere"
UNREADABLE_CHAMBER_ID = "UNREADAB"
SETTLE_MS = 300

Capture = Callable[[Page, ServerProcess], Locator | None]


def settle(page: Page) -> None:
    page.evaluate("document.fonts.ready")
    page.wait_for_timeout(SETTLE_MS)


def open_page(page: Page, url: str) -> None:
    page.goto(url)
    settle(page)


def landing_initial(page: Page, server: ServerProcess) -> None:
    open_page(page, f"{server.base}/")


def refuse_for_chamber_limit(route: Route) -> None:
    route.fulfill(status=429, content_type="application/json", body=json.dumps({"error": "chamber_limit"}))


def landing_error(page: Page, server: ServerProcess) -> None:
    page.route(f"{server.base}/chambers", refuse_for_chamber_limit)
    open_page(page, f"{server.base}/")
    page.locator("#create button").click()
    page.locator("#join input[name=obol]").fill(WRONG_OBOL)
    page.locator("#join button").click()
    page.locator('#create [role="alert"]').wait_for()
    page.locator('#join [role="alert"]').wait_for()
    settle(page)


def landing_reveal(page: Page, server: ServerProcess) -> None:
    open_page(page, f"{server.base}/")
    page.locator("#create button").click()
    page.locator('[aria-label="obol"]').wait_for()
    settle(page)


@contextmanager
def danake_server(server: ServerProcess) -> Iterator[ServerProcess]:
    """A second server, in its own directory, that gates creation behind the danake."""
    with tempfile.TemporaryDirectory(prefix="cudgelvtt-shots-danake-") as workdir:
        gated = ServerProcess(server.binary, Path(workdir))
        gated.configure("creation.mode", "danake")
        gated.configure("creation.danake", DANAKE)
        gated.start()

        try:
            yield gated
        finally:
            gated.stop()


def open_pay_step(page: Page, gated: ServerProcess) -> None:
    open_page(page, f"{gated.base}/")
    page.locator("#create button").click()
    page.locator("#pay").wait_for()
    settle(page)


def landing_danake_initial(page: Page, server: ServerProcess) -> None:
    with danake_server(server) as gated:
        open_page(page, f"{gated.base}/")


def landing_pay(page: Page, server: ServerProcess) -> None:
    with danake_server(server) as gated:
        open_pay_step(page, gated)


def landing_pay_error(page: Page, server: ServerProcess) -> None:
    with danake_server(server) as gated:
        open_pay_step(page, gated)
        page.locator('#pay input[name="danake"]').fill(WRONG_DANAKE)
        page.get_by_role("button", name="Open the Chamber").click()
        page.locator('#pay [role="alert"]').wait_for()
        settle(page)


def create_chamber(page: Page, base: str, name: str = CHAMBER_NAME) -> dict[str, str]:
    created = page.request.post(f"{base}/chambers", data={"name": name})
    assert created.ok, f"could not create a chamber: {created.status} {created.text()}"
    return created.json()


def join_initial(page: Page, server: ServerProcess) -> None:
    chamber = create_chamber(page, server.base)
    open_page(page, f"{server.base}/c/{chamber['id']}")


def unfold_privacy(page: Page) -> None:
    page.locator("details.privacy summary").click()
    settle(page)


def landing_privacy(page: Page, server: ServerProcess) -> None:
    open_page(page, f"{server.base}/")
    unfold_privacy(page)


def join_privacy(page: Page, server: ServerProcess) -> None:
    join_initial(page, server)
    unfold_privacy(page)


def join_error(page: Page, server: ServerProcess) -> None:
    join_initial(page, server)
    page.locator("#chamber-join input[name=obol]").fill(WRONG_OBOL)
    page.locator("#chamber-join button").click()
    page.locator('#chamber-join [role="alert"]').wait_for()
    settle(page)


def error_404(page: Page, server: ServerProcess) -> None:
    open_page(page, f"{server.base}{MISSING_PATH}")


def plant_unreadable_chamber(server: ServerProcess) -> str:
    """A chamber whose database is not a database, so opening it fails."""
    directory = server.data_dir / "chambers" / UNREADABLE_CHAMBER_ID
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "chamber.db").write_bytes(b"This chamber's database is not a database at all.\n" * 8)
    return UNREADABLE_CHAMBER_ID


def error_500(page: Page, server: ServerProcess) -> None:
    open_page(page, f"{server.base}/c/{plant_unreadable_chamber(server)}")


def sample_objects() -> list[objs.JSON]:
    """A small map: two rooms, a polygon room, a POI, a dark polygon POI, a line between rooms, and a note."""
    crypt = objs.room(x=30, y=30, w=55, h=40, label="Crypt")
    nave = objs.room(x=85, y=37.5, w=45, h=25, label="Nave")
    chapel = objs.room(x=155, y=30, w=40, h=45, shape="poly", label="Chapel", points=objs.poly_points([(0, 0), (1, 0.1), (0.9, 1), (0.1, 0.9)]))
    well = objs.poi(x=105, y=60, w=5, h=5, label="Well")
    idol_points = objs.poly_points([(0.5, 0), (0.9, 0.2), (1, 0.5), (0.9, 0.8), (0.5, 1), (0.1, 0.8), (0, 0.5), (0.1, 0.2)])
    idol = objs.poi(x=50, y=82.5, w=15, h=15, shape="poly", points=idol_points, color="#2b2420", label="Idol")
    passage = objs.line(label="Passage", points=[objs.attached_end(nave["id"]), objs.attached_end(chapel["id"])])
    note = objs.note(x=210, y=40, w=45, h=22.5, text="The vault door is barred from within.")
    return [crypt, nave, chapel, well, idol, passage, note]


def open_board(page: Page, base: str, objects: list[objs.JSON] | None = None, chamber: dict[str, str] | None = None) -> Locator:
    chamber = chamber or create_chamber(page, base)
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
        x=50,
        y=165,
        w=75,
        h=37.5,
        text="# Inventory\n|---|---|\nHP   12   AC   14\nPotion  **2**\nRope   1",
        color="#f2e3bd",
    )
    reminder = objs.note(x=130, y=165, w=45, h=25, text="The vault door is barred from within.", color="#f2e3bd")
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


def board_long_name(page: Page, server: ServerProcess) -> None:
    open_board(page, server.base, chamber=create_chamber(page, server.base, LONG_CHAMBER_NAME))
    name_field(page).fill(MEMBER_NAME)
    name_field(page).press("Enter")
    settle(page)


def board_help(page: Page, server: ServerProcess) -> None:
    board_entered(page, server.base)
    page.get_by_role("button", name="help", exact=True).click()
    page.get_by_role("dialog", name="help", exact=True).wait_for()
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


def board_notice_mixed(page: Page, server: ServerProcess) -> None:
    """Another member enters, this seat's change is refused, then the other member beckons: every notice in one stack."""
    chamber = create_chamber(page, server.base)
    canvas = open_board(page, server.base, chamber=chamber)
    name_field(page).fill(MEMBER_NAME)
    name_field(page).press("Enter")
    settle(page)
    notices = page.get_by_role("list", name="notices", exact=True).get_by_role("listitem")

    assert page.context.browser is not None
    other = page.context.browser.new_context(viewport=page.viewport_size, device_scale_factor=1, locale="en-US")
    try:
        caller = other.new_page()
        open_board(caller, server.base, objects=[], chamber=chamber)
        name_field(caller).fill(CALLER_NAME)
        name_field(caller).press("Enter")
        settle(caller)
        notices.first.wait_for()

        page.get_by_role("button", name="room", exact=True).click()
        canvas.click(position={"x": 160, "y": 150})
        page.route(OPS_PATH, refuse_ops)
        label = page.get_by_label("label", exact=True)
        label.fill(REFUSED_LABEL)
        label.press("Enter")
        notices.nth(1).wait_for()
        page.unroute(OPS_PATH)
        page.keyboard.press("Escape")

        beckon_at(caller, caller.locator("canvas").first, (300, 300))
        notices.nth(2).wait_for()
    finally:
        other.close()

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


CALLER_NAME = "Sister Agnes"


def labelled_point(page: Page, label: str) -> tuple[float, float]:
    """The canvas position of what is drawn labelled `label`: a line's path midpoint, or anything else's centre."""
    return page.evaluate(
        """(label) => {
          const item = window.__vtt.renderList.find((entry) => entry.label?.text === label);
          const at = item.path ? item.path[Math.floor(item.path.length / 2)] : item.center;
          const screen = window.__vtt.worldToScreen(at.x, at.y);
          return [screen.x, screen.y];
        }""",
        label,
    )


def beckon_at(page: Page, canvas: Locator, at: tuple[float, float]) -> None:
    page.get_by_role("button", name="beckon", exact=True).click()
    canvas.click(position={"x": at[0], "y": at[1]})


def board_beckon(page: Page, server: ServerProcess) -> None:
    """Another member beckons to the Crypt and the Idol; this seat beckons to a spot, its confirmation among theirs."""
    chamber = create_chamber(page, server.base)
    canvas = open_board(page, server.base, chamber=chamber)
    name_field(page).fill(MEMBER_NAME)
    name_field(page).press("Enter")
    settle(page)

    assert page.context.browser is not None
    other = page.context.browser.new_context(viewport=page.viewport_size, device_scale_factor=1, locale="en-US")
    try:
        caller = other.new_page()
        caller_canvas = open_board(caller, server.base, objects=[], chamber=chamber)
        name_field(caller).fill(CALLER_NAME)
        name_field(caller).press("Enter")
        settle(caller)
        beckon_at(caller, caller_canvas, labelled_point(caller, "Crypt"))
        beckon_at(caller, caller_canvas, labelled_point(caller, "Idol"))
    finally:
        other.close()

    beckon_at(page, canvas, (labelled_point(page, "Crypt")[0], labelled_point(page, "Idol")[1] + 60))
    page.get_by_role("list", name="notices", exact=True).get_by_role("listitem").nth(3).wait_for()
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
    crypt = objs.room(x=20, y=25, w=55, h=37.5, label="Crypt")
    nave = objs.room(x=110, y=15, w=50, h=32.5, label="Nave")
    vestry = objs.room(x=107.5, y=82.5, w=37.5, h=27.5, label="Vestry")
    lever = objs.note(x=22.5, y=95, w=45, h=17.5, text="A lever hides behind the altar.")
    hollow = place("Hollow", 195, 35)
    mill = place("Mill", 250, 27.5)
    barrow = place("Barrow", 305, 57.5)
    tower = place("Tower", 232.5, 95)
    ford = place("Ford", 290, 117.5)
    shrine = place("Shrine", 200, 147.5)
    places = [hollow, mill, barrow, tower, ford, shrine]
    trails = [
        trail(crypt, nave, bends=[(92.5, 52.5)]),
        trail(nave, vestry, bends=[(140, 65)]),
        trail(lever, crypt),
        trail(hollow, mill, bends=[(222.5, 25)], weight="bold", label="King's road"),
        trail(mill, barrow, bends=[(277.5, 37.5)], weight="bold"),
        trail(hollow, tower, bends=[(205, 65), (220, 82.5)], weight="hair", dash="dashed"),
        trail(tower, ford, bends=[(260, 100)], dash="dashed", label="Drovers' path"),
        trail(barrow, ford, bends=[(312.5, 85), (295, 100)], weight="bold", color="#4f6470", label="Wyrm"),
        trail(tower, shrine, bends=[(225, 125)], dash="dotted", color="#8c3a2e"),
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


POINT_ICONS = (("Well", "circle", "#6f8fa6"), ("Shrine", "square", "#c9a66b"), ("Camp", "triangle", "#7d9a6a"), ("Ruin", "diamond", "#b9b1a3"), ("Tower", "star", "#d9a441"), ("Grave", "cross", "#8c3a2e"))


def icon_objects() -> list[objs.JSON]:
    """POIs marked with icons (visual decision 50): rect and polygon POIs from a chest to a pit, on light and dark fills,
    and a row of point POIs, one per icon, beside a plain point and joined by a trail."""
    crypt = objs.room(x=15, y=15, w=85, h=55, label="Crypt")
    hall = objs.room(x=115, y=15, w=125, h=85, label="Hall")
    chest = objs.poi(x=25, y=25, w=5, h=5, label="Chest", icon="square")
    trap = objs.poi(x=40, y=25, w=10, h=10, color="#8c3a2e", label="Trap", icon="cross")
    altar = objs.poi(x=60, y=22.5, w=25, h=20, shape="poly", points=objs.poly_points([(0.5, 0), (1, 0.4), (0.8, 1), (0.2, 1), (0, 0.4)]), label="Altar", icon="star")
    idol = objs.poi(x=25, y=45, w=15, h=15, color="#2b2420", label="Idol", icon="triangle")
    pit = objs.poi(x=125, y=35, w=45, h=35, color="#2b2420", label="Pit", icon="circle")
    statue = objs.poi(x=185, y=40, w=20, h=20, label="Statue", icon="diamond")
    hoard = objs.poi(x=215, y=30, w=20, h=55, color="#d9a441", label="Hoard", icon="star")
    points = [objs.poi(x=25 + 30 * index, y=130, w=0, h=0, shape="point", color=color, label=name, icon=icon) for index, (name, icon, color) in enumerate(POINT_ICONS)]
    ford = place("Ford", 205, 130)
    road = trail(points[0], points[4], bends=[(85, 150)], label="Road")
    return [crypt, hall, chest, trap, altar, idol, pit, statue, hoard, *points, ford, road]


def icons_board(page: Page, server: ServerProcess) -> Locator:
    canvas = open_board(page, server.base, icon_objects())
    name_field(page).fill(MEMBER_NAME)
    name_field(page).press("Enter")
    settle(page)
    return canvas


def board_icons(page: Page, server: ServerProcess) -> None:
    icons_board(page, server)
    park_pointer(page)


def wheel_at(page: Page, canvas: Locator, at: tuple[float, float], notches: int) -> None:
    """Turns the wheel over `at` on the canvas, `notches` toward the board to zoom in, away to zoom out."""
    box = canvas.bounding_box()
    assert box is not None
    page.mouse.move(box["x"] + at[0], box["y"] + at[1])
    for _ in range(abs(notches)):
        page.mouse.wheel(0, -120 if notches > 0 else 120)
        page.wait_for_timeout(50)
    settle(page)


def board_icons_far(page: Page, server: ServerProcess) -> None:
    wheel_at(page, icons_board(page, server), (40, 40), -8)


def board_icons_near(page: Page, server: ServerProcess) -> None:
    wheel_at(page, icons_board(page, server), (500, 295), 6)


def inspected_board(page: Page, base: str, target: Callable[[objs.JSON], list[objs.JSON]]) -> Locator:
    """A board holding what `target` builds from an uploaded picture, entered under a name."""
    chamber = create_chamber(page, base)
    joined = page.request.post(f"{base}/join", data={"obol": chamber["obol"]})
    assert joined.ok, f"could not join the chamber: {joined.status} {joined.text()}"
    uploaded = page.request.post(f"{base}/c/{chamber['id']}/img", data=images.png_solid(160, 120, (120, 96, 72)), headers={"Content-Type": "image/png"})
    assert uploaded.ok, f"could not upload a picture: {uploaded.status} {uploaded.text()}"

    for obj in target(uploaded.json()):
        added = page.request.post(f"{base}/c/{chamber['id']}/ops", data=objs.add_op(obj))
        assert added.ok, f"could not add a {obj['kind']}: {added.status} {added.text()}"

    open_page(page, f"{base}/c/{chamber['id']}")
    canvas = page.locator("canvas").first
    canvas.wait_for()
    name_field(page).fill(MEMBER_NAME)
    name_field(page).press("Enter")
    settle(page)
    return canvas


def park_pointer(page: Page) -> None:
    """Move the pointer onto the canvas, clear of every bar, so no button shows its hover."""
    viewport = page.viewport_size
    assert viewport is not None
    page.mouse.move(viewport["width"] / 2, viewport["height"] - 60)


def board_toolbar(page: Page, server: ServerProcess) -> Locator:
    """The tool bar with the select tool pressed and snap off."""
    board_entered(page, server.base)
    page.locator("#snap").click()
    page.locator('#snap[aria-pressed="false"]').wait_for()
    park_pointer(page)
    return page.get_by_role("toolbar")


def board_toolbar_snap_hover(page: Page, server: ServerProcess) -> Locator:
    """The tool bar with snap on and under the pointer: pressed keeps its look on hover."""
    board_entered(page, server.base)
    page.locator('#snap[aria-pressed="true"]').hover()
    return page.get_by_role("toolbar")


def board_header_skull_lit(page: Page, server: ServerProcess) -> Locator:
    """The top bar's member controls with the skull lit."""
    board_entered(page, server.base)
    page.locator("#skull").click()
    page.locator('#skull[aria-pressed="true"]').wait_for()
    park_pointer(page)
    return page.locator("header .member-controls")


INSPECTED_AT = {"x": 110, "y": 110}


def inspected(build: Callable[[objs.JSON], list[objs.JSON]], *, shift_at: tuple[float, float] | None = None) -> Capture:
    """Selects the object under INSPECTED_AT, and with `shift_at`, Shift-clicks another."""

    def capture(page: Page, server: ServerProcess) -> None:
        canvas = inspected_board(page, server.base, build)
        canvas.click(position=INSPECTED_AT)
        if shift_at is not None:
            canvas.click(position={"x": shift_at[0], "y": shift_at[1]}, modifiers=["Shift"])
        settle(page)

    return capture


def placing(tool: str, shape: str | None = None) -> Capture:
    def capture(page: Page, server: ServerProcess) -> None:
        canvas = inspected_board(page, server.base, lambda _: [objs.room(x=15, y=15, w=25, h=25, label="Crypt")])
        canvas.click(position=INSPECTED_AT)
        page.locator(f'button[data-tool="{tool}"]').click()
        if shape is not None:
            page.get_by_role("combobox", name="shape", exact=True).select_option(shape)
        settle(page)

    return capture


def ellipse_room(_: objs.JSON) -> list[objs.JSON]:
    return [objs.room(x=12.5, y=17.5, w=30, h=20, shape="ellipse", label="Cistern", color="#c9d3c0")]


def poly_room(_: objs.JSON) -> list[objs.JSON]:
    return [objs.room(x=10, y=12.5, w=35, h=30, shape="poly", label="Chapel", points=objs.poly_points([(0, 0), (1, 0.1), (0.9, 1), (0.1, 0.9)]))]


def inspected_image(picture: objs.JSON) -> list[objs.JSON]:
    return [objs.image(file=picture["file"], natural_w=picture["natural_w"], natural_h=picture["natural_h"], x=10, y=15, w=40, h=30, label="Map of the vault")]


def inspected_line(_: objs.JSON) -> list[objs.JSON]:
    crypt = objs.room(x=2.5, y=37.5, w=15, h=15, label="Crypt")
    nave = objs.room(x=37.5, y=2.5, w=15, h=15, label="Nave")
    return [crypt, nave, trail(crypt, nave, weight="bold", dash="dashed", label="Passage")]


def room_under_image(picture: objs.JSON) -> list[objs.JSON]:
    return [
        objs.image(file=picture["file"], natural_w=picture["natural_w"], natural_h=picture["natural_h"], x=35, y=25, w=30, h=22.5, label="Map of the vault"),
        objs.room(x=15, y=15, w=30, h=25, label="Crypt", z=10),
    ]


def mixed_poi(_: objs.JSON) -> list[objs.JSON]:
    return [objs.room(x=15, y=15, w=25, h=25, label="Crypt"), objs.poi(x=5, y=50, w=5, h=5, label="Chest")]


def mixed(_: objs.JSON) -> list[objs.JSON]:
    return [objs.room(x=15, y=15, w=25, h=25, label="Crypt"), objs.note(x=5, y=47.5, w=35, h=15, text="Barred.")]


POPOVER_SURFACES: dict[str, Capture] = {
    "board-popover-room": inspected(lambda _: [objs.room(x=10, y=15, w=40, h=27.5, label="Crypt")]),
    "board-popover-room-ellipse": inspected(ellipse_room),
    "board-popover-room-poly": inspected(poly_room),
    "board-popover-poi-point": inspected(lambda _: [objs.poi(x=27.5, y=27.5, w=0, h=0, shape="point", label="Altar")]),
    "board-popover-poi-rect": inspected(lambda _: [objs.poi(x=25, y=25, w=5, h=5, label="Chest")]),
    "board-popover-poi-icon": inspected(lambda _: [objs.poi(x=22.5, y=22.5, w=10, h=10, label="Chest", icon="star")]),
    "board-popover-poi-icon-point": inspected(lambda _: [objs.poi(x=27.5, y=27.5, w=0, h=0, shape="point", label="Altar", icon="star")]),
    "board-popover-line": inspected(inspected_line),
    "board-popover-image": inspected(inspected_image),
    "board-popover-note": inspected(lambda _: [objs.note(x=10, y=15, w=45, h=22.5, text="The vault door is barred from within.")]),
    "board-popover-multi": inspected(mixed, shift_at=(50, 220)),
    "board-popover-multi-poi": inspected(mixed_poi, shift_at=(30, 210)),
    "board-popover-room-under-image": inspected(room_under_image),
    "board-popover-tool-room": placing("room"),
    "board-popover-tool-room-poly": placing("room", "poly"),
    "board-popover-tool-poi": placing("poi"),
    "board-popover-tool-poi-point": placing("poi", "point"),
    "board-popover-tool-line": placing("line"),
}


SURFACES: dict[str, Capture] = {
    "landing-initial": landing_initial,
    "landing-error": landing_error,
    "landing-reveal": landing_reveal,
    "landing-danake-initial": landing_danake_initial,
    "landing-pay": landing_pay,
    "landing-pay-error": landing_pay_error,
    "landing-privacy": landing_privacy,
    "join-initial": join_initial,
    "join-error": join_error,
    "join-privacy": join_privacy,
    "error-404": error_404,
    "error-500": error_500,
    "board": board,
    "board-notes": board_notes,
    "board-help": board_help,
    "board-name": board_name,
    "board-long-name": board_long_name,
    "board-notice": board_notice,
    "board-notice-mixed": board_notice_mixed,
    "board-disconnected": board_disconnected,
    "board-rejoin": board_rejoin,
    "board-beckon": board_beckon,
    "board-lines": board_lines,
    "board-lines-far": board_lines_far,
    "board-lines-tool": board_lines_tool,
    "board-lines-stroke": board_lines_stroke,
    "board-lines-drawn": board_lines_drawn,
    "board-lines-moved": board_lines_moved,
    "board-icons": board_icons,
    "board-icons-far": board_icons_far,
    "board-icons-near": board_icons_near,
    "board-toolbar": board_toolbar,
    "board-toolbar-snap-hover": board_toolbar_snap_hover,
    "board-header-skull-lit": board_header_skull_lit,
    **POPOVER_SURFACES,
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
                element = capture(page, server)
                path = out / f"{surface}-{width_name}.png"
                if element is None:
                    page.screenshot(path=str(path), full_page=True)
                else:
                    settle(page)
                    element.screenshot(path=str(path))
                written.append(path)
            finally:
                context.close()
                server.ensure_started()

    return written


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("surfaces", nargs="*", metavar="surface", help=f"a page (landing, join, error, board) or one of {', '.join(SURFACES)} (default: all)")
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
