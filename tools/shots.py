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

from steps.harness import ServerProcess, chromium_executable  # noqa: E402

SHOTS = ROOT / "spec" / "design" / "shots"
WIDTHS: dict[str, dict[str, int]] = {
    "desktop": {"width": 1440, "height": 900},
    "narrow": {"width": 390, "height": 844},
}
CHAMBER_NAME = "The Iron Vault"
TOO_LONG_NAME = "x" * 121
WRONG_OBOL = "not-an-obol"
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


def board(page: Page, base: str) -> None:
    chamber = create_chamber(page, base)
    joined = page.request.post(f"{base}/join", data={"obol": chamber["obol"]})
    assert joined.ok, f"could not join the chamber: {joined.status} {joined.text()}"
    open_page(page, f"{base}/c/{chamber['id']}")
    page.locator("canvas").first.wait_for()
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
