#!/usr/bin/env -S uv run
"""Screenshot the threshold pages and the board into spec/design/shots/ for design review."""

import argparse
import sys
import tempfile
from collections.abc import Callable
from pathlib import Path

from playwright.sync_api import Browser, Page, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tests"))

from steps import objects as objs  # noqa: E402
from steps.harness import ServerProcess, chromium_executable  # noqa: E402

SHOTS = ROOT / "spec" / "design" / "shots"
WIDTHS: dict[str, dict[str, int]] = {
    "desktop": {"width": 1440, "height": 900},
    "narrow": {"width": 390, "height": 844},
}
CHAMBER_NAME = "The Iron Vault"
TOO_LONG_NAME = "x" * 121
WRONG_OBOL = "not-an-obol"
MEMBER_NAME = "Brother Anselm"
SETTLE_MS = 300

Capture = Callable[[Page, str], None]


def settle(page: Page) -> None:
    page.evaluate("document.fonts.ready")
    page.wait_for_timeout(SETTLE_MS)


def open_page(page: Page, url: str) -> None:
    page.goto(url)
    settle(page)


def landing_initial(page: Page, base: str) -> None:
    open_page(page, f"{base}/")


def landing_error(page: Page, base: str) -> None:
    open_page(page, f"{base}/")
    page.locator("#create input[name=name]").fill(TOO_LONG_NAME)
    page.locator("#create button").click()
    page.locator("#join input[name=obol]").fill(WRONG_OBOL)
    page.locator("#join button").click()
    page.locator('#create [role="alert"]').wait_for()
    page.locator('#join [role="alert"]').wait_for()
    settle(page)


def landing_reveal(page: Page, base: str) -> None:
    open_page(page, f"{base}/")
    page.locator("#create input[name=name]").fill(CHAMBER_NAME)
    page.locator("#create button").click()
    page.locator('[aria-label="obol"]').wait_for()
    settle(page)


def create_chamber(page: Page, base: str) -> dict[str, str]:
    created = page.request.post(f"{base}/chambers", data={"name": CHAMBER_NAME})
    assert created.ok, f"could not create a chamber: {created.status} {created.text()}"
    return created.json()


def join_initial(page: Page, base: str) -> None:
    chamber = create_chamber(page, base)
    open_page(page, f"{base}/c/{chamber['id']}")


def join_error(page: Page, base: str) -> None:
    join_initial(page, base)
    page.locator("input[name=obol]").fill(WRONG_OBOL)
    page.locator("form button").click()
    page.locator('[role="alert"]').wait_for()
    settle(page)


def sample_objects() -> list[objs.JSON]:
    """A small map: two rooms, a polygon room, a feature, a dark shape, a line between rooms, and a note."""
    crypt = objs.room(x=120, y=120, w=220, h=160, label="Crypt")
    nave = objs.room(x=340, y=150, w=180, h=100, label="Nave")
    chapel = objs.room(x=620, y=120, w=160, h=180, shape="poly", label="Chapel", points=objs.poly_points([(0, 0), (1, 0.1), (0.9, 1), (0.1, 0.9)]))
    well = objs.feature(x=420, y=240, w=20, h=20, label="Well")
    idol = objs.shape(x=200, y=330, w=60, h=60, shape="ellipse", color="#2b2420", label="Idol")
    passage = objs.line(route="elbow", label="Passage", points=[objs.attached_end(nave["id"]), objs.attached_end(chapel["id"])])
    note = objs.note(x=840, y=160, w=180, h=90, text="The vault door is barred from within.")
    return [crypt, nave, chapel, well, idol, passage, note]


def board(page: Page, base: str) -> None:
    chamber = create_chamber(page, base)
    joined = page.request.post(f"{base}/join", data={"obol": chamber["obol"]})
    assert joined.ok, f"could not join the chamber: {joined.status} {joined.text()}"

    for obj in sample_objects():
        added = page.request.post(f"{base}/c/{chamber['id']}/ops", data=objs.add_op(obj))
        assert added.ok, f"could not add a {obj['kind']}: {added.status} {added.text()}"

    open_page(page, f"{base}/c/{chamber['id']}")
    canvas = page.locator("canvas").first
    canvas.wait_for()
    name = page.get_by_role("dialog", name="name", exact=True).get_by_role("textbox", name="Thy name", exact=True)
    name.fill(MEMBER_NAME)
    name.press("Enter")
    settle(page)
    canvas.click(position={"x": 160, "y": 150})
    settle(page)


SURFACES: dict[str, Capture] = {
    "landing-initial": landing_initial,
    "landing-error": landing_error,
    "landing-reveal": landing_reveal,
    "join-initial": join_initial,
    "join-error": join_error,
    "board": board,
}


def selects(pattern: str, surface: str) -> bool:
    return surface == pattern or surface.startswith(f"{pattern}-")


def capture_all(browser: Browser, base: str, out: Path, only: list[str]) -> list[Path]:
    written: list[Path] = []

    for width_name, viewport in WIDTHS.items():
        for surface, capture in SURFACES.items():
            if only and not any(selects(pattern, surface) for pattern in only):
                continue

            context = browser.new_context(viewport=viewport, device_scale_factor=1, locale="en-US")
            try:
                page = context.new_page()
                capture(page, base)
                path = out / f"{surface}-{width_name}.png"
                page.screenshot(path=str(path), full_page=True)
                written.append(path)
            finally:
                context.close()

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
                browser = playwright.chromium.launch(executable_path=chromium_executable())
                try:
                    written = capture_all(browser, server.base, options.out, options.surfaces)
                finally:
                    browser.close()
        finally:
            server.stop()

    for path in written:
        print(path.relative_to(ROOT) if path.is_relative_to(ROOT) else path)

    return 0


if __name__ == "__main__":
    sys.exit(main())
