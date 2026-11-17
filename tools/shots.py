#!/usr/bin/env -S uv run
"""Screenshot the threshold pages and the board into out/shots/ for design review."""

import argparse
import json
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
    passage = objs.line(route="elbow", label="Passage", points=[objs.attached_end(nave["id"]), objs.attached_end(chapel["id"])])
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


def board_clear(page: Page, server: ServerProcess) -> None:
    board_entered(page, server.base)
    page.get_by_role("button", name="clear", exact=True).click()
    page.get_by_role("alertdialog").wait_for()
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


SURFACES: dict[str, Capture] = {
    "landing-initial": landing_initial,
    "landing-error": landing_error,
    "landing-reveal": landing_reveal,
    "join-initial": join_initial,
    "join-error": join_error,
    "board": board,
    "board-notes": board_notes,
    "board-name": board_name,
    "board-clear": board_clear,
    "board-notice": board_notice,
    "board-disconnected": board_disconnected,
    "board-rejoin": board_rejoin,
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
