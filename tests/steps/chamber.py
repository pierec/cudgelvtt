"""The browser side of a `@ui` scenario: one Playwright page per member.

Conventions the step layer can rely on:

- The canvas is observed only through `window.__vtt` ([UI-13]); the DOM is touched only through
  the locator table below.
- `worldToScreen(x, y)` returns CSS pixels relative to the top-left of the `<canvas>` element.
  `Chamber.screen_point` is the only place that adds the canvas offset to get viewport coordinates.
- `window.__probe` (installed before any page script, see `fetch_probe.js`) wraps `fetch`: it records
  op and upload POSTs, gates the event stream, delays op responses and injects rejections. The
  client must use the page's `fetch` for ops and for the event stream. Every op POST is also counted
  from the network (`context.on("request")`) and `sent_ops` fails if the two counts disagree.
- Gestures that end in a release settle by default (`settle=False` to opt out, e.g. while the
  event stream is paused). Other gestures are raw: call `settle()` when a later step needs their
  ops answered and echoed, and `barrier()` before asserting that something did not happen.
- `*_visible()`, `*_open()` and `*_disabled()` read the DOM once and do not wait; poll them with
  `expect_eventually`.
"""

import atexit
import base64
import json
import os
import re
import threading
import time
from collections.abc import Callable
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Literal
from urllib.parse import urlsplit

from playwright.sync_api import Browser, BrowserContext, Dialog, Error as PlaywrightError, Locator, Page, Playwright, Request, Response, expect, sync_playwright

from steps import curves
from steps import images
from steps import objects as objs
from steps.harness import expect_eventually, launch_chromium
from steps.members import Reply

JSON = dict[str, Any]
Point = tuple[float, float]

VIEWPORT = {"width": 1280, "height": 800}
PRIVACY_LABEL = "privacy"
ACTION_TIMEOUT_MS = 5000
ECHO_SECONDS = 5.0
RESEND_QUIET_SECONDS = 0.4  # longer than the client's first resend delay of 250 ms
UNANSWERED_STATUSES = (0, 502, 503, 504)
AGREEMENT_SECONDS = 1.0
TOUCH_MOVE_STEPS = 8
TOUCH_MOVE_SECONDS = 0.02
DEFAULT_REJECTION = "invalid_size"
PICK_INSET = 3.0
READ_RETRIES = 5
TRANSIENT_READ_ERRORS = ("Execution context was destroyed", "Cannot find context", "navigat")
PROBE_SCRIPT = Path(__file__).with_name("fetch_probe.js").read_text()
SOUND_PROBE_SCRIPT = Path(__file__).with_name("sound_probe.js").read_text()
OPS_PATH = re.compile(r"/c/[^/]+/ops$")
IMAGE_PATH = re.compile(r"/c/[^/]+/img/[^/]+$")
# A cross-origin write a page may send without a CORS preflight: no-cors, a plain-text body, the browser's cookies.
_SIBLING_POST = """async ([url, body]) => {
  await fetch(url, { method: "POST", mode: "no-cors", credentials: "include", headers: { "Content-Type": "text/plain" }, body });
}"""


class _SiblingPage(BaseHTTPRequestHandler):
    """A blank page served from a real loopback port. A page Playwright fulfils has no address, and Chromium refuses
    its no-cors requests to the loopback server outright, so the server never sees them."""

    BODY = b"<!doctype html><title>sibling</title>"

    def do_GET(self) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.send_header("Content-Length", str(len(self.BODY)))
        self.end_headers()
        self.wfile.write(self.BODY)

    def log_message(self, format: str, *args: Any) -> None:
        pass

POPOVER_PARTS = ("w", "h", "shape", "orientation", "size", "icon", "weight", "dash", "double", "crossed", "color", "square scale", "hex scale", "label", "front", "back", "delete")
CHOICE_PARTS = ("weight", "dash", "icon")
CHECKBOX_PARTS = ("double", "crossed")
SWATCH_BUTTON = re.compile(r'^\s*- button "([^"]*)"', re.M)
HANDLE_CORNER: dict[str, int] = {"top-left": 0, "top-right": 1, "bottom-right": 2, "bottom-left": 3}
HANDLE_REACH = 0.5
FRAME_BORDER_REACH = 0.5
LINE_BODY_CLEARANCE = 12
NOTE_LATTICE: list[Point] = [(15.0 + 50.0 * column, 15.0 + 35.0 * row) for row in range(5) for column in range(6)]
NOTE_FOOTPRINT = (-15.0, -10.0, 35.0, 25.0)
ZOOM_GROUP_CORNER_MARGIN = 24
VISIBLE_LABEL_JS = """(button) => { const copy = button.cloneNode(true); copy.querySelectorAll("kbd").forEach((chip) => chip.remove()); return copy.textContent.trim(); }"""
TOOLBAR_OVERFLOWS_JS = r"""(toolbar) => [...toolbar.querySelectorAll("button")].filter((button) => {
  const box = button.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(button);
  const content = range.getBoundingClientRect();
  return content.left < box.left - 0.5 || content.right > box.right + 0.5 || content.top < box.top - 0.5 || content.bottom > box.bottom + 0.5;
}).map((button) => { const copy = button.cloneNode(true); copy.querySelectorAll("kbd").forEach((chip) => chip.remove()); return copy.textContent.trim(); })"""
NOT_FULLY_VISIBLE_JS = r"""() => {
  const owns = (control, hit) => hit !== null && (hit === control || control.contains(hit) || (hit instanceof HTMLLabelElement && hit.control === control));
  const name = (control) => control.getAttribute("aria-label") || control.textContent.trim() || control.id || control.tagName;
  const notFullyVisible = (controls) => controls.filter((control) => {
    const r = control.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return true;
    if (r.left < 0 || r.top < 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) return true;
    const inset = Math.min(2, r.width / 4, r.height / 4);
    const points = [
      [(r.left + r.right) / 2, (r.top + r.bottom) / 2],
      [r.left + inset, r.top + inset],
      [r.right - inset, r.top + inset],
      [r.left + inset, r.bottom - inset],
      [r.right - inset, r.bottom - inset],
    ];
    return !points.every(([x, y]) => owns(control, document.elementFromPoint(x, y)));
  }).map(name);
"""


def _name(role: Any, name: str) -> Callable[[Page], Locator]:
    return lambda page: page.get_by_role(role, name=name, exact=True)


LOCATORS: dict[str, Callable[[Page], Locator]] = {
    "canvas": lambda page: page.locator("canvas").first,
    **{f"tool.{tool}": _name("button", "POI" if tool == "poi" else tool) for tool in ("pan", "select", "room", "hex", "frame", "poi", "note", "line", "beckon", "ruler")},
    "help": _name("button", "help"),
    "help_dialog": _name("dialog", "help"),
    "help_close": lambda page: page.get_by_role("dialog", name="help", exact=True).get_by_role("button", name="close", exact=True),
    "help_shortcuts": lambda page: page.get_by_role("dialog", name="help", exact=True).get_by_role("table", name="keyboard shortcuts", exact=True).get_by_role("row"),
    "zoom_reset": _name("button", "reset zoom"),
    "zoom_in": _name("button", "zoom +"),
    "zoom_out": _name("button", "zoom -"),
    "wordmark": _name("link", "Cudgel VTT"),
    "chamber_name": lambda page: page.get_by_label("chamber name", exact=True),
    "snap": lambda page: page.get_by_role("toolbar", name="tools", exact=True).get_by_role("button", name="snap to grid", exact=True),
    "roster_count": lambda page: page.get_by_role("button", name=re.compile(r"^\d+ connected$")),
    "roster": _name("list", "roster"),
    "roster_item": lambda page: page.get_by_role("list", name="roster", exact=True).get_by_role("listitem"),
    "skull": _name("button", "skull"),
    "scale_button": _name("button", "chamber scale"),
    "scale_panel": _name("region", "Chamber scale"),
    "scale_panel.square": lambda page: page.get_by_role("region", name="Chamber scale", exact=True).get_by_label("square scale", exact=True),
    "scale_panel.hex": lambda page: page.get_by_role("region", name="Chamber scale", exact=True).get_by_label("hex scale", exact=True),
    "notice_list": _name("list", "notices"),
    "zoom_group": _name("group", "zoom"),
    "popover": _name("form", "properties"),
    "popover.title": lambda page: page.get_by_role("form", name="properties", exact=True).get_by_role("heading"),
    "popover.layer": lambda page: page.get_by_role("form", name="properties", exact=True).get_by_role("paragraph"),
    "popover.w": lambda page: page.get_by_label("w", exact=True),
    "popover.h": lambda page: page.get_by_label("h", exact=True),
    "popover.label": lambda page: page.get_by_label("label", exact=True),
    "popover.shape": _name("combobox", "shape"),
    "popover.orientation": _name("combobox", "orientation"),
    "popover.size": lambda page: page.get_by_label("size", exact=True),
    "popover.color": lambda page: page.get_by_label("color", exact=True),
    "popover.square scale": lambda page: page.get_by_role("form", name="properties", exact=True).get_by_label("square scale", exact=True),
    "popover.hex scale": lambda page: page.get_by_role("form", name="properties", exact=True).get_by_label("hex scale", exact=True),
    "popover.follow chamber": lambda page: page.get_by_role("form", name="properties", exact=True).get_by_role("button", name="follow chamber", exact=True),
    "popover.weight": _name("group", "weight"),
    "popover.dash": _name("group", "dash"),
    "popover.icon": _name("group", "icon"),
    "popover.double": _name("checkbox", "double"),
    "popover.crossed": _name("checkbox", "crossed"),
    "recent_colors": _name("list", "recent colors"),
    "default_color": _name("button", "default color"),
    "popover.front": _name("button", "front"),
    "popover.back": _name("button", "back"),
    "popover.delete": _name("button", "delete"),
    "popover.wrap": _name("checkbox", "wrap"),
    "note_page": _name("region", "note page"),
    "note_page_header": lambda page: page.get_by_role("region", name="note page", exact=True).locator("header"),
    "note_page_wrap": lambda page: page.get_by_role("region", name="note page", exact=True).get_by_role("checkbox", name="wrap", exact=True),
    "note_page_wrap_label": lambda page: page.get_by_role("region", name="note page", exact=True).locator("header").get_by_text("wrap", exact=True),
    "note_page_close": lambda page: page.get_by_role("region", name="note page", exact=True).get_by_role("button", name="close", exact=True),
    "note_page_legend": lambda page: page.get_by_role("region", name="note page", exact=True).get_by_role("list", name="note formatting", exact=True),
    "note_editor": lambda page: page.get_by_role("region", name="note page", exact=True).get_by_role("textbox", name="note text", exact=True),
    "rejoin_overlay": _name("dialog", "rejoin"),
    "disconnected_banner": lambda page: page.get_by_role("alert").filter(has_text=re.compile("disconnected", re.IGNORECASE)).first,
    "resyncing_indicator": lambda page: page.get_by_role("status").filter(has_text=re.compile("resyncing", re.IGNORECASE)).first,
    "unconfirmed_chip": lambda page: page.get_by_role("status", name=re.compile(r"^\d+ changes? unconfirmed$")),
    "join.obol": _name("textbox", "Obol"),
    "join.enter": _name("button", "Enter the Chamber"),
    "join.failure": lambda page: page.get_by_role("alert").filter(has_not_text=re.compile("disconnected", re.IGNORECASE)).filter(has_text=re.compile(r"\S")).first,
    "landing.create": _name("button", "Open a New Chamber"),
    "landing.join": _name("button", "Enter the Chamber"),
    "name_prompt": _name("dialog", "name"),
    "name_prompt.name": lambda page: page.get_by_role("dialog", name="name", exact=True).get_by_role("textbox", name="Thy name", exact=True),
    "name_prompt.refusal": lambda page: page.get_by_role("dialog", name="name", exact=True).get_by_role("alert").filter(has_text=re.compile(r"\S")).first,
    "rename": _name("button", "rename"),
    "landing.obol": _name("region", "obol"),
    "landing.copy_obol": lambda page: page.get_by_role("region", name="obol", exact=True).get_by_role("button"),
    "landing.obol_warning": lambda page: page.get_by_text(re.compile("cannot be shown again", re.IGNORECASE)).first,
    "landing.chamber_link": lambda page: page.get_by_role("region", name="obol", exact=True).get_by_role("link"),
    "landing.danake_step": _name("heading", "Pay the Ferryman"),
    "landing.danake": _name("textbox", "Danake"),
    "landing.open": _name("button", "Open the Chamber"),
    "landing.back": _name("button", "Back"),
    "links": lambda page: page.locator("a[href]"),
    "privacy": lambda page: page.locator("details").filter(has=page.get_by_text(PRIVACY_LABEL, exact=True)),
    "landing.alert": lambda page: page.get_by_role("alert").filter(has_text=re.compile(r"\S")).first,
}

CELL_GLYPHS = {"square": "□", "hex": "⬡"}
# The text a member reads in an element, whitespace collapsed. A scale's cell glyph counts whether it is drawn as the
# character itself or as an element marked `data-cell="square"` or `data-cell="hex"`, such as an icon, and reads apart
# from the text beside it.
_SHOWN_TEXT_OF = r"""(root) => {
  const glyphs = { square: "□", hex: "⬡" };
  const read = (node) => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent;
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const cell = node.getAttribute("data-cell");
    if (cell in glyphs) return ` ${glyphs[cell]} `;
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return "";
    const inner = [...node.childNodes].map(read).join("");
    return style.display === "inline" ? inner : ` ${inner} `;
  };
  return read(root).replace(/\s*([□⬡])\s*/g, " $1 ").replace(/\s+/g, " ").trim();
}"""
_SHOWN_TEXT = "(root) => (" + _SHOWN_TEXT_OF + ")(root)"
# The shown text of the form and of every visible element in it, as _SHOWN_TEXT reads it.
_SHOWN_TEXTS = "(form) => { const shown = " + _SHOWN_TEXT_OF + '; return [form, ...form.querySelectorAll("*")].filter((element) => element.getClientRects().length > 0).map(shown).filter((text) => text !== ""); }'



def _cell_text(entry: Any, between: str) -> str:
    """A scale entry `{cell, text}` of the test seam ([UI-13e]) as it reads, its cell glyph then `between` then the scale."""
    assert isinstance(entry, dict) and entry.get("cell") in CELL_GLYPHS and isinstance(entry.get("text"), str), (
        f"UI-13e: a scale entry is {{cell: square | hex, text}}, found {entry!r}"
    )
    return f"{CELL_GLYPHS[entry['cell']]}{between}{entry['text']}"


_OBJECTS_OF = "(m) => (Array.isArray(m) ? m : m instanceof Map ? [...m.values()] : Object.values(m || {}))"
_MODEL_OBJECTS = f"() => JSON.parse(JSON.stringify(({_OBJECTS_OF})(window.__vtt.model.objects)))"
_STABLE_MODEL = f"""async () => {{
  const objectsOf = {_OBJECTS_OF};
  const fingerprint = () => JSON.stringify([objectsOf(window.__vtt.model.objects), window.__vtt.model.meta, window.__vtt.renderList, window.__vtt.notices]);
  const frame = () => new Promise((done) => {{ requestAnimationFrame(() => done()); setTimeout(done, 100); }});
  const before = fingerprint();
  await frame();
  await frame();
  await new Promise((done) => setTimeout(done, 50));
  return before === fingerprint();
}}"""


class BrowserHost:
    """One Chromium per test session, started on first use, relaunched if it died, always stopped at the end."""

    def __init__(self) -> None:
        self._playwright: Playwright | None = None
        self._browser: Browser | None = None

    def new_context(self, *, touch: bool = False) -> BrowserContext:
        if self._browser is not None and not self._browser.is_connected():
            self.shutdown()
        if self._browser is None:
            self._playwright = sync_playwright().start()
            self._browser = launch_chromium(
                self._playwright,
                headless=os.environ.get("VTT_HEADED", "") in ("", "0"),
                slow_mo=float(os.environ.get("VTT_SLOWMO", "0")),
            )
        options: dict[str, Any] = {
            "viewport": VIEWPORT,
            "device_scale_factor": 1,
            "locale": "en-US",
            "service_workers": "block",
            "permissions": ["clipboard-read", "clipboard-write"],
        }
        if touch:
            options.update(has_touch=True, is_mobile=True)
        context = self._browser.new_context(**options)
        context.set_default_timeout(ACTION_TIMEOUT_MS)
        context.add_init_script(PROBE_SCRIPT)
        context.add_init_script(SOUND_PROBE_SCRIPT)
        return context

    def shutdown(self) -> None:
        browser, playwright = self._browser, self._playwright
        self._browser = self._playwright = None
        try:
            if browser is not None:
                browser.close()
        except PlaywrightError:
            pass
        finally:
            if playwright is not None:
                playwright.stop()


host = BrowserHost()
atexit.register(host.shutdown)


def shutdown_browser() -> None:
    host.shutdown()


_CANVAS_BOX = """() => {
  const box = document.querySelector("canvas")?.getBoundingClientRect();
  return box && box.width > 0 && box.height > 0 ? { x: box.x, y: box.y, width: box.width, height: box.height } : null;
}"""

# The index of the first world point that is on the canvas and where the canvas, not chrome, is the element pressed; -1 if none.
_FIRST_CLICKABLE = """(points) => {
  const canvas = document.querySelector("canvas");
  const box = canvas?.getBoundingClientRect();
  if (!box || box.width <= 0 || box.height <= 0) return -1;
  return points.findIndex(([x, y]) => {
    const s = window.__vtt.worldToScreen(x, y);
    if (!(s.x >= 0 && s.x <= box.width && s.y >= 0 && s.y <= box.height)) return false;
    return document.elementFromPoint(box.x + s.x, box.y + s.y)?.tagName === "CANVAS";
  });
}"""

# The probe's requests after the first `count`, or all of them when the page holds a different probe than `instance`.
_PROBE_REQUESTS_AFTER = """([instance, count]) => {
  const probe = window.__probe;
  return { instance: probe.instance, tail: probe.requests.slice(probe.instance === instance ? count : 0) };
}"""

# `settle`'s common case in one call: the live sends all answered, none unanswered, no more queued, and the stream delivering
# the latest seq. Anything else, or running out of time, returns false and `settle` waits from Python instead.
_SETTLE_IN_PAGE = """async ([unanswered, timeoutMs]) => {
  const probe = window.__probe;
  const deadline = performance.now() + timeoutMs;
  const tick = () => new Promise((done) => setTimeout(done, 5));
  const flush = () => new Promise((done) => { requestAnimationFrame(() => setTimeout(done, 0)); setTimeout(done, 100); });
  const sends = () => probe.requests.filter((r) => r.kind === "op" || r.kind === "upload");
  let quiet = false;
  while (!quiet) {
    if (performance.now() > deadline) return false;
    const before = sends();
    if (before.some((r) => r.end === null)) { await tick(); continue; }
    if (!before.length || unanswered.includes(before.at(-1).status)) return false;
    await flush();
    const after = sends();
    quiet = after.length === before.length && after.every((r) => r.end !== null);
  }
  const seqs = sends().filter((r) => r.kind === "op" && r.seq !== null).map((r) => r.seq);
  if (!seqs.length || probe.gated || probe.lost) return false;
  const seq = Math.max(...seqs);
  while (probe.deliveredSeq < seq) {
    if (performance.now() > deadline) return false;
    await tick();
  }
  await new Promise((done) => { requestAnimationFrame(() => setTimeout(done, 20)); setTimeout(done, 200); });
  return true;
}"""

_SCREEN_POINT = """([x, y]) => {
  const box = document.querySelector("canvas")?.getBoundingClientRect();
  if (!box || box.width <= 0 || box.height <= 0) return null;
  return { box: { x: box.x, y: box.y, width: box.width, height: box.height }, screen: window.__vtt.worldToScreen(x, y) };
}"""

# Lets the handlers a step's input queued run, and anything they send reach the probe, before `settle` reads it again.
_FLUSH = """() => new Promise((done) => { requestAnimationFrame(() => setTimeout(done, 0)); setTimeout(done, 100); })"""

# Builds a `DataTransfer` holding `[base64, name, type]` files, in order.
_DATA_TRANSFER = """(files) => {
  const transfer = new DataTransfer();
  for (const [data, name, type] of files) {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    transfer.items.add(new File([bytes], name, { type }));
  }
  return transfer;
}"""

CLOCK_DISARM_SECONDS = 1.0


def _encoded_files(files: list[tuple[bytes, str, str]]) -> list[list[str]]:
    return [[base64.b64encode(content).decode(), name, mime] for content, name, mime in files]

_CANVAS_PIXEL = """(canvas, [x, y]) => {
  const screen = window.__vtt.worldToScreen(x, y);
  const ratio = window.devicePixelRatio || 1;
  const px = Math.floor(screen.x !== undefined ? screen.x * ratio : screen[0] * ratio);
  const py = Math.floor(screen.y !== undefined ? screen.y * ratio : screen[1] * ratio);
  if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) {
    return { error: `device pixel (${px}, ${py}) is outside the ${canvas.width}x${canvas.height} canvas` };
  }
  const context = canvas.getContext("2d");
  if (context === null) {
    return { error: "UI contract: the board canvas must use a 2d context" };
  }
  return { rgba: Array.from(context.getImageData(px, py, 1, 1).data), px, py };
}"""


def _point(value: Any) -> Point:
    if isinstance(value, dict):
        return float(value["x"]), float(value["y"])
    return float(value[0]), float(value[1])


def _lerp(a: Point, b: Point, t: float) -> Point:
    return a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t


def _inside(point: Point, polygon: list[Point]) -> bool:
    x, y = point
    inside = False
    for index, (x1, y1) in enumerate(polygon):
        x2, y2 = polygon[(index + 1) % len(polygon)]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            inside = not inside
    return inside


def _on_border(entry: JSON, point: Point, reach: float = FRAME_BORDER_REACH) -> bool:
    """Whether `point` lies within `reach` world units of the entry's box edges."""
    left, top, right, bottom = _bounds([_point(c) for c in entry["corners"]])
    x, y = point
    within_x, within_y = left - reach <= x <= right + reach, top - reach <= y <= bottom + reach
    return (within_x and (abs(y - top) <= reach or abs(y - bottom) <= reach)) or (within_y and (abs(x - left) <= reach or abs(x - right) <= reach))


def _hit(entry: JSON, point: Point) -> bool:
    """Whether a click at `point` lands on the entry's drawn outline: polygon, ellipse, box, or a frame's border."""
    if entry.get("kind") == "frame":
        return _on_border(entry, point)
    outline = entry.get("outline")
    if outline:
        return _inside(point, [_point(v) for v in outline])
    radii = entry.get("radii")
    if radii:
        (cx, cy), (rx, ry) = _point(entry["center"]), _point(radii)
        return ((point[0] - cx) / rx) ** 2 + ((point[1] - cy) / ry) ** 2 <= 1
    return _inside(point, [_point(c) for c in entry["corners"]])


def _hit_near(entry: JSON, point: Point, reach: float = 1.0) -> bool:
    """Whether `point` or a point within `reach` of it hits the entry, so an entry's edge counts as covering its border."""
    x, y = point
    return any(_hit(entry, (x + dx, y + dy)) for dx in (-reach, 0, reach) for dy in (-reach, 0, reach))


def _frame_border_points(entry: JSON, steps: int = 8) -> list[Point]:
    """Points on a frame's drawn border, the bottom edge's middle first and its top edge, where the label sits, last."""
    left, top, right, bottom = _bounds([_point(c) for c in entry["corners"]])
    fractions = sorted((i / steps for i in range(1, steps)), key=lambda f: abs(f - 0.5))
    bottom_edge = [(left + (right - left) * f, bottom) for f in fractions]
    sides = [(x, top + (bottom - top) * f) for f in fractions for x in (left, right)]
    top_edge = [(left + (right - left) * f, top) for f in fractions]
    return [*bottom_edge, *sides, *top_edge]


def _grid_over(polygon: list[Point], steps: int = 9) -> list[Point]:
    """Points of a coarse grid over the polygon's bounds that lie inside it, nearest the bounds' center first."""
    left, top, right, bottom = _bounds(polygon)
    middle = ((left + right) / 2, (top + bottom) / 2)
    grid = [(left + (right - left) * (i + 0.5) / steps, top + (bottom - top) * (j + 0.5) / steps) for i in range(steps) for j in range(steps)]
    return sorted((p for p in grid if _inside(p, polygon)), key=lambda p: (p[0] - middle[0]) ** 2 + (p[1] - middle[1]) ** 2)


def _near(a: Point, b: Point, reach: float) -> bool:
    return abs(a[0] - b[0]) <= reach and abs(a[1] - b[1]) <= reach


def _bounds(polygon: list[Point]) -> tuple[float, float, float, float]:
    xs, ys = [p[0] for p in polygon], [p[1] for p in polygon]
    return min(xs), min(ys), max(xs), max(ys)


class Chamber:
    """One member's tab on a chamber page, or on the join form or landing page before joining."""

    def __init__(self, vtt: Any, name: str, context: BrowserContext, page: Page, owns_context: bool = True) -> None:
        self.vtt = vtt
        self.name = name
        self.context = context
        self.page = page
        self.owns_context = owns_context
        self.joined = False
        self.image_responses: list[JSON] = []
        self._page_errors: list[str] = []
        self._archive: list[JSON] = []
        self._finished: tuple[str | None, list[JSON]] = (None, [])
        self._network_ops: list[str] = []
        self.requested_urls: list[str] = []
        self._mark = 0
        self._network_mark = 0
        self._sound_mark = 0
        self._snapshot_mark = 0
        self._unconfirmed_mark = 0.0
        self._held_pointer: Point | None = None
        self._note_slot = 0
        self._canvas_checked = False
        self._dialog: Dialog | None = None
        self.chamber_path: str | None = None
        page.on("pageerror", lambda error: self._page_errors.append(str(error)))
        page.on("dialog", self._on_dialog)
        page.on("response", self._on_response)
        context.on("request", self._on_request)

    @classmethod
    def open(cls, vtt: Any, who: str, display_name: str | None = None) -> "Chamber":
        """Load the page as `who`: the member `who` already joined here if any, else a fresh join with its name taken."""
        access = vtt.current_chamber
        context = host.new_context()
        try:
            member = vtt.members.get(who)
            if display_name is None and member is not None and member.chamber == access:
                cls._share_session(context, vtt.server.base, member, access)
            else:
                cls._join(context, vtt.server.base, who, display_name or who, access)
            tab = cls(vtt, who, context, context.new_page())
            tab.joined = True
            tab.load_chamber_page()
            if not vtt.clipboard_cleared:
                tab.clear_clipboard()
                vtt.clipboard_cleared = True
            return tab
        except BaseException:
            context.close()
            raise

    @classmethod
    def open_touch(cls, vtt: Any, who: str) -> "Chamber":
        """Move `who`'s board into a touch-emulated context, keeping the same member and session."""
        previous = vtt.chamber_page(who)
        context = host.new_context(touch=True)
        try:
            context.add_cookies(previous.context.cookies())
            tab = cls(vtt, who, context, context.new_page())
            tab.joined = True
            tab.load_chamber_page()
            return tab
        except BaseException:
            context.close()
            raise

    @staticmethod
    def _join(context: BrowserContext, base: str, who: str, name: str, access: Any) -> None:
        """Join and take a name over the context's own request API, so the real cookie lands in the context."""
        joined = context.request.post(f"{base}/join", data={"obol": access.obol})
        assert joined.status == 200, f"{who} could not join: {joined.status} {joined.text()}"
        renamed = context.request.post(f"{base}{access.path}/name", data={"name": name})
        assert renamed.status == 200, f"{who} could not take a name: {renamed.status} {renamed.text()}"

    @staticmethod
    def _share_session(context: BrowserContext, base: str, member: Any, access: Any) -> None:
        """One person is one member: the browser carries the session cookie `member` already holds."""
        cookies = member.cookies.for_path(access.path)
        assert cookies, f"{member.name} holds no session cookie for {access.path}"
        domain = urlsplit(base).hostname
        context.add_cookies(
            [
                {
                    "name": c.name,
                    "value": c.value,
                    "domain": domain,
                    "path": c.path,
                    "httpOnly": "httponly" in c.attributes,
                    "secure": "secure" in c.attributes,
                    "sameSite": c.attributes.get("samesite", "Lax").capitalize(),
                }
                for c in cookies
            ]
        )

    @classmethod
    def open_join_form(cls, vtt: Any, who: str, path: str | None = None) -> "Chamber":
        """A tab with no session, showing the chamber join page at `path`, by default the current one's."""
        return cls._open_unjoined(vtt, who, path or vtt.current_chamber.path + "/join")

    def visit(self, path: str) -> None:
        """Navigate this tab to another page of the server, keeping its context and so its cookies and storage."""
        self._drain_probe()
        self.page.goto(f"{self.vtt.server.base}{path}")

    @classmethod
    def open_landing(cls, vtt: Any, who: str) -> "Chamber":
        vtt.server.ensure_started()
        return cls._open_unjoined(vtt, who, "/")

    @classmethod
    def open_path(cls, vtt: Any, who: str, path: str) -> "Chamber":
        """A tab with no session, showing whatever the server answers a browser at `path`."""
        vtt.server.ensure_started()
        return cls._open_unjoined(vtt, who, path)

    @classmethod
    def _open_unjoined(cls, vtt: Any, who: str, path: str) -> "Chamber":
        context = host.new_context()
        try:
            tab = cls(vtt, who, context, context.new_page())
            tab.page.goto(f"{vtt.server.base}{path}")
            return tab
        except BaseException:
            context.close()
            raise

    def join_chamber(self, access: Any) -> None:
        """Join another chamber in this tab's context, taking this member's name there too."""
        self._join(self.context, self.vtt.server.base, self.name, self.name, access)

    def tab_in_chamber(self, path: str) -> "Chamber":
        """Another tab in the same context, on the board of the chamber at `path`, which this context has joined."""
        tab = Chamber(self.vtt, self.name, self.context, self.context.new_page(), owns_context=False)
        tab.joined = True
        tab.chamber_path = path
        tab.load_chamber_page()
        return tab

    def new_tab(self) -> "Chamber":
        """Another tab in the same context, so the same session; it has its own history and probe."""
        tab = Chamber(self.vtt, self.name, self.context, self.context.new_page(), owns_context=False)
        tab.joined = True
        tab.load_chamber_page()
        return tab

    def close(self) -> None:
        try:
            self.context.remove_listener("request", self._on_request)
            if self.owns_context:
                self.context.close()
            else:
                self.page.close()
        except PlaywrightError:
            pass

    def _on_dialog(self, dialog: Dialog) -> None:
        if dialog.type == "confirm":
            self._dialog = dialog
        else:
            dialog.dismiss()

    def _on_response(self, response: Response) -> None:
        path = urlsplit(response.url).path
        if IMAGE_PATH.search(path):
            self.image_responses.append({"url": response.url, "status": response.status, "content_type": response.headers.get("content-type", "")})

    def _on_request(self, request: Request) -> None:
        try:
            if request.frame.page is self.page:
                self.requested_urls.append(request.url)
            if request.method == "POST" and OPS_PATH.search(urlsplit(request.url).path) and request.frame.page is self.page:
                self._network_ops.append(request.url)
        except PlaywrightError:
            pass

    def collected_page_errors(self) -> list[str]:
        try:
            self.page.evaluate("0")
        except PlaywrightError:
            pass
        return list(self._page_errors)

    @property
    def url(self) -> str:
        return f"{self.vtt.server.base}{self.chamber_path or self.vtt.current_chamber.path}"

    def loc(self, key: str) -> Locator:
        return LOCATORS[key](self.page)

    def _eval(self, expression: str, arg: Any = None) -> Any:
        """`page.evaluate` that rides out a navigation destroying the execution context."""
        for attempt in range(READ_RETRIES):
            try:
                return self.page.evaluate(expression, arg)
            except PlaywrightError as error:
                if attempt == READ_RETRIES - 1 or not any(text in str(error) for text in TRANSIENT_READ_ERRORS):
                    raise
                self.page.wait_for_timeout(100)

    def load_chamber_page(self) -> JSON:
        """Navigate to the chamber page; returns the document's status and raw HTML."""
        self._drain_probe()
        response = self.page.goto(self.url)
        assert response is not None, "the chamber page did not answer"
        html = response.text()
        if self.joined:
            self.await_snapshot()
        return {"status": response.status, "html": html}

    def reload(self) -> None:
        self._drain_probe()
        self.page.reload()
        if self.joined:
            self.await_snapshot()

    def await_snapshot(self) -> None:
        expect_eventually(
            lambda: self._eval("() => Boolean(window.__vtt && window.__vtt.model && window.__probe && window.__probe.snapshots > 0)"),
            ECHO_SECONDS,
            f"{self.name}'s snapshot reaching window.__vtt",
        )
        self._check_geometry()

    def _check_geometry(self) -> None:
        if not self._canvas_checked:
            box = self._eval(_CANVAS_BOX)
            assert box is not None, "UI contract: the board page must show a <canvas>"
            assert all(box[key] == round(box[key]) for key in ("x", "y")), (
                f"UI contract: the canvas must sit at integer CSS-pixel offsets (found {box['x']}, {box['y']}), or mouse input is truncated"
            )
            self._canvas_checked = True
        view = self.view()
        assert float(view["x"]).is_integer() and float(view["y"]).is_integer(), f"UI contract: a new view starts at integer screen offsets (found {view})"

    def expire_session(self) -> None:
        self.context.clear_cookies()

    def _drain_probe(self) -> None:
        if self.page.url == "about:blank":
            return
        drained = self._eval("() => (window.__probe ? window.__probe.drain() : [])")
        for entry in drained:
            if entry["end"] is None:
                entry.update(end=entry["start"], status=0, aborted=True)
        self._archive += drained
        self._finished = (None, [])

    def _seam(self, path: str) -> Any:
        return self._eval(f"() => {{ const v = window.__vtt.{path}; return v === undefined ? null : JSON.parse(JSON.stringify(v)); }}")

    def model_objects(self) -> dict[str, JSON]:
        """The only place that knows whether `model.objects` is an array or a map."""
        return {obj["id"]: obj for obj in self._eval(_MODEL_OBJECTS)}

    def model_object(self, object_id: str) -> JSON | None:
        return self.model_objects().get(object_id)

    def model_object_count(self) -> int:
        return len(self.model_objects())

    def model_meta(self) -> JSON:
        return self._seam("model.meta") or {}

    def grid(self) -> JSON | None:
        return self._seam("grid")

    def render_list(self) -> list[JSON]:
        return self._seam("renderList") or []

    def render_entry(self, object_id: str) -> JSON:
        entry = next((e for e in self.render_list() if e["id"] == object_id), None)
        assert entry is not None, f"{object_id} is not in {self.name}'s render list"
        return entry

    def draw_order(self) -> list[str]:
        return [entry["id"] for entry in self.render_list()]

    def render_center(self, object_id: str) -> Point:
        return _point(self.render_entry(object_id)["center"])

    def render_corners(self, object_id: str) -> list[Point]:
        return [_point(corner) for corner in self.render_entry(object_id)["corners"]]

    def render_end(self, object_id: str, index: int = -1) -> Point:
        """A line's resolved end: the world point of its object's center, or its Free position."""
        return _point(self.render_entry(object_id)["ends"][index])

    def render_outline(self, object_id: str) -> list[Point] | None:
        """The entry's outline vertices; None when the render list has no `outline`."""
        outline = self.render_entry(object_id).get("outline")
        return None if outline is None else [_point(vertex) for vertex in outline]

    def render_radii(self, object_id: str) -> Point | None:
        radii = self.render_entry(object_id).get("radii")
        return None if radii is None else _point(radii)

    def render_label(self, object_id: str) -> JSON | None:
        """The drawn label `{text, x, y}`; None when the entry has none."""
        return self.render_entry(object_id).get("label")

    def canvas_pixel(self, point: Point) -> JSON:
        """The canvas pixel under a world point: `rgba`, or `error` when it cannot be read."""
        return self.loc("canvas").evaluate(_CANVAS_PIXEL, list(point))

    def notices(self) -> list[Any]:
        return self._seam("notices") or []

    def undo_depth(self) -> int:
        return int(self._seam("undoDepth"))

    def redo_depth(self) -> int:
        return int(self._seam("redoDepth"))

    def selection(self) -> list[str]:
        result = self._eval(
            "() => { const s = window.__vtt.selection; return Array.isArray(s) ? { list: JSON.parse(JSON.stringify(s)) } : { kind: Object.prototype.toString.call(s) }; }"
        )
        assert "list" in result, f"UI contract: window.__vtt.selection must be an array, found {result.get('kind')}"
        return [item["id"] if isinstance(item, dict) else item for item in result["list"]]

    def tool(self) -> str:
        return self._seam("tool")

    def view(self) -> JSON:
        return self._seam("view")

    def snapping(self) -> bool:
        return bool(self._seam("snapping"))

    def seam_member_exposed(self, member: str, nullable: bool = False) -> bool:
        """The member is on `window.__vtt`; a `nullable` member may hold null, any other must hold a value."""
        return bool(
            self._eval(
                "([m, nullable]) => Boolean(window.__vtt) && m in window.__vtt && window.__vtt[m] !== undefined && (nullable || window.__vtt[m] !== null)",
                [member, nullable],
            )
        )

    def nullable_seam(self, member: str) -> tuple[bool, Any]:
        """Whether `window.__vtt` exposes `member` at all, and its value; null is a legitimate value."""
        exposed = self.seam_member_exposed(member, nullable=True)
        return exposed, (self._seam(member) if exposed else None)

    def drawing(self) -> tuple[bool, list[Point] | None]:
        """Whether `window.__vtt` exposes `drawing`, and the vertices of the polygon being drawn, if any."""
        exposed, value = self.nullable_seam("drawing")
        return exposed, None if value is None else [_point(vertex) for vertex in value]

    def ruler_measurement(self) -> JSON | None:
        """The live ruler measurement from the read-only test seam; fail clearly until the feature exposes it."""
        exposed, value = self.nullable_seam("ruler")
        assert exposed, (
            "UI-98 observability is missing: expose read-only window.__vtt.ruler as null or "
            "{from: {x, y}, to: {x, y}, text: string}"
        )
        if value is None:
            return None
        assert isinstance(value, dict) and {"from", "to", "text"} <= value.keys(), (
            f"UI-98: window.__vtt.ruler must be null or {{from, to, text}}, found {value!r}"
        )
        for endpoint in ("from", "to"):
            point = value[endpoint]
            assert isinstance(point, dict) and isinstance(point.get("x"), (int, float)) and isinstance(point.get("y"), (int, float)), (
                f"UI-98: window.__vtt.ruler.{endpoint} must be a world point {{x, y}}, found {point!r}"
            )
        assert isinstance(value["text"], str), f"UI-98: window.__vtt.ruler.text must be text, found {value['text']!r}"
        return value

    def size_readout(self) -> tuple[bool, JSON | None]:
        return self.nullable_seam("sizeReadout")

    def ruler_step(self) -> str | None:
        """The step line of the ruler measurement under way ([UI-13e]), read as `□ = 5 ft`; None when it shows none."""
        measurement = self.ruler_measurement()
        assert measurement is not None, f"{self.name} has no active ruler measurement"
        assert "step" in measurement, f"UI-13e: window.__vtt.ruler must carry step as {{cell, text}} or null, found {measurement!r}"
        return None if measurement["step"] is None else _cell_text(measurement["step"], " = ")

    def render_legend(self, object_id: str) -> str | None:
        """The legend drawn on a frame ([UI-13e]), read as `□ 1.5 m ⬡ 6 mi`; None when it has none."""
        legend = self.render_entry(object_id).get("legend")
        if legend is None:
            return None
        assert isinstance(legend, list), f"UI-13e: a render-list legend is a list of {{cell, text}}, found {legend!r}"
        return " ".join(_cell_text(entry, " ") for entry in legend)

    def handles(self) -> list[Point]:
        """Where the handles drawn for the one selected object sit, as world points ([UI-13])."""
        assert self.seam_member_exposed("handles"), f"window.__vtt.handles is missing on {self.name}'s page"
        return [_point(handle) for handle in self._seam("handles")]

    def world_to_screen(self, point: Point) -> Point:
        return _point(self._eval("([x, y]) => window.__vtt.worldToScreen(x, y)", list(point)))

    def pixels_per_unit(self) -> float:
        """The screen pixels one world unit spans in the current view."""
        span = self._eval("() => window.__vtt.worldToScreen(1, 0).x - window.__vtt.worldToScreen(0, 0).x")
        return abs(span) or 1.0

    def _canvas_box(self) -> JSON:
        box = self._eval(_CANVAS_BOX)
        assert box is not None, "the canvas is not visible"
        return box

    def _on_screen(self, point: Point) -> bool:
        box = self._canvas_box()
        sx, sy = self.world_to_screen(point)
        return 0 <= sx <= box["width"] and 0 <= sy <= box["height"]

    def on_screen(self, point: Point) -> bool:
        return self._on_screen(point)

    def screen_point(self, point: Point) -> Point:
        """Viewport coordinates of a world point: `worldToScreen` is canvas-relative, the mouse is not."""
        placed = self._eval(_SCREEN_POINT, list(point))
        assert placed is not None, "the canvas is not visible"
        box, (sx, sy) = placed["box"], _point(placed["screen"])
        assert 0 <= sx <= box["width"] and 0 <= sy <= box["height"], f"world {point} is off-screen at ({sx}, {sy}); pan first"
        return box["x"] + sx, box["y"] + sy

    def canvas_center(self) -> Point:
        box = self._canvas_box()
        return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2

    def _requests(self) -> list[JSON]:
        """The archive and the live probe log; entries with an `end` never change again, so only the ones after them are read."""
        instance, finished = self._finished
        live = self._eval(_PROBE_REQUESTS_AFTER, [instance, len(finished)])
        if live["instance"] != instance:
            finished = []
        tail = live["tail"]
        settled = next((i for i, entry in enumerate(tail) if entry["end"] is None), len(tail))
        finished = finished + tail[:settled]
        self._finished = (live["instance"], finished)
        return self._archive + finished + tail[settled:]

    def _verified_requests(self, since_mark: bool) -> list[JSON]:
        """The probe's log, once it agrees with the network's count of op POSTs (a Worker would make them differ)."""
        start, network_start = (self._mark, self._network_mark) if since_mark else (0, 0)
        deadline = time.monotonic() + AGREEMENT_SECONDS
        while True:
            scoped = self._requests()[start:]
            probe_count = sum(1 for r in scoped if r["kind"] == "op" and not r["synthetic"])
            network_count = len(self._network_ops) - network_start
            if probe_count == network_count:
                return scoped
            if time.monotonic() >= deadline:
                raise AssertionError(
                    f"{self.name}: the probe saw {probe_count} op POST(s) but the network saw {network_count}; "
                    "the client must send ops with the page's fetch"
                )
            self.page.wait_for_timeout(20)

    def mark(self) -> None:
        self.settle()
        requests = self._verified_requests(since_mark=False)
        self._mark = len(requests)
        self._network_mark = len(self._network_ops)
        self._sound_mark = len(self.sound_plays())
        self._snapshot_mark = self.snapshots_received()
        self._unconfirmed_mark = float(self._eval("() => window.__probe.now()"))

    def sent_requests(self, since_mark: bool = True) -> list[JSON]:
        return self._verified_requests(since_mark)

    def sent_ops(self, since_mark: bool = True) -> list[JSON]:
        return [r["body"] for r in self.sent_requests(since_mark) if r["kind"] == "op"]

    def max_ops_in_flight(self, since_mark: bool = True) -> int:
        ops = [r for r in self.sent_requests(since_mark) if r["kind"] == "op"]
        never = float("inf")
        return max(
            (sum(1 for o in ops if o["start"] <= r["start"] < (o["end"] if o["end"] is not None else never)) for r in ops),
            default=0,
        )

    def sent_object_ops(self, since_mark: bool = True) -> list[JSON]:
        """The object ops this tab sent, each batch counted as the ops it holds."""
        return objs.flattened(self.sent_ops(since_mark))

    def _added_ids(self) -> list[str]:
        return [op["object"]["id"] for op in self.sent_object_ops(since_mark=False) if op["type"] == "add"]

    def new_object_id(self) -> str:
        """The id of the object in the newest `add` op this tab sent."""
        return expect_eventually(lambda: (self._added_ids() or [None])[-1], ECHO_SECONDS, f"{self.name} sending an add")

    def new_object_id_of_kind(self, kind: str) -> str:
        """The id of the object in the newest `add` op of that kind this tab sent."""

        def newest() -> str | None:
            ids = [op["object"]["id"] for op in self.sent_object_ops(since_mark=False) if op["type"] == "add" and op["object"]["kind"] == kind]
            return ids[-1] if ids else None

        return expect_eventually(newest, ECHO_SECONDS, f"{self.name} sending an add of a {kind}")

    def adopt_new_object(self, nick: str) -> str:
        object_id = self.new_object_id()
        self.vtt.objects.adopt(nick, object_id)
        return object_id

    def image_loaded(self, file: str) -> bool:
        return any(r["url"].endswith(f"/img/{file}") and r["status"] == 200 and r["content_type"].startswith("image/") for r in self.image_responses)

    def image_failures(self, file: str) -> list[JSON]:
        return [r for r in self.image_responses if r["url"].endswith(f"/img/{file}") and r["status"] != 200]

    def record_gif_frame_paints(self) -> None:
        self._eval(
            """() => {
              if (globalThis.__gifFramePaints) return;
              globalThis.__gifFramePaints = [];
              const original = CanvasRenderingContext2D.prototype.drawImage;
              let previous;
              CanvasRenderingContext2D.prototype.drawImage = function(image, ...args) {
                if (typeof VideoFrame !== "undefined" && image instanceof VideoFrame && image !== previous) {
                  previous = image;
                  globalThis.__gifFramePaints.push({ at: performance.now(), timestamp: image.timestamp });
                }
                return original.call(this, image, ...args);
              };
            }"""
        )

    def gif_frame_paints(self) -> list[JSON]:
        return list(self._eval("() => globalThis.__gifFramePaints || []"))

    def first_gif_frame_elapsed(self) -> float | None:
        return self._eval(
            """() => {
              const paints = globalThis.__gifFramePaints || [];
              return paints.length ? performance.now() - paints[0].at : null;
            }"""
        )

    def fail_gif_decoding(self, mode: str) -> None:
        """Install a test-only WebCodecs fault before the next page's scripts run."""
        script = f"""(() => {{
          const mode = {json.dumps(mode)};
          if (mode === "no decoder") {{
            Object.defineProperty(globalThis, "ImageDecoder", {{ value: undefined, configurable: true }});
            return;
          }}
          const Native = globalThis.ImageDecoder;
          if (!Native) {{
            globalThis.__gifDecoderProbeError = "Chromium has no native ImageDecoder to wrap";
            return;
          }}
          const failAt = mode === "before the first frame" ? 0 : 2;
          globalThis.ImageDecoder = class extends Native {{
            decode(options) {{
              if (options.frameIndex >= failAt) return Promise.reject(new RangeError("injected GIF decode failure"));
              return super.decode(options);
            }}
          }};
        }})()"""
        self.context.add_init_script(script)
        self.reload()
        problem = self._eval("() => globalThis.__gifDecoderProbeError")
        assert not problem, problem

    def set_document_hidden(self, hidden: bool) -> None:
        self._eval(
            """(hidden) => {
              if (!globalThis.__gifVisibilityProbe) {
                globalThis.__gifVisibilityProbe = { hidden: false };
                Object.defineProperty(document, "hidden", {
                  configurable: true,
                  get: () => globalThis.__gifVisibilityProbe.hidden,
                });
              }
              globalThis.__gifVisibilityProbe.hidden = hidden;
              document.dispatchEvent(new Event("visibilitychange"));
            }""",
            hidden,
        )

    def hold_paints(self) -> None:
        self._eval(
            """() => {
              if (!globalThis.__gifPaintHold) {
                const state = {
                  held: false,
                  queue: [],
                  nextId: -1,
                  resumeAt: 0,
                  native: window.requestAnimationFrame.bind(window),
                  nativeCancel: window.cancelAnimationFrame.bind(window),
                };
                globalThis.__gifPaintHold = state;
                window.requestAnimationFrame = (callback) => {
                  if (state.held) {
                    const id = state.nextId--;
                    state.queue.push({ id, callback });
                    return id;
                  }
                  return state.native(callback);
                };
                window.cancelAnimationFrame = (id) => {
                  if (id < 0) {
                    const index = state.queue.findIndex((entry) => entry.id === id);
                    if (index >= 0) state.queue.splice(index, 1);
                  } else {
                    state.nativeCancel(id);
                  }
                };
              }
              globalThis.__gifPaintHold.queue = [];
              globalThis.__gifPaintHold.resumeAt = 0;
              globalThis.__gifPaintHold.held = true;
            }"""
        )

    def resume_paints(self) -> None:
        self._eval(
            """() => {
              const state = globalThis.__gifPaintHold;
              if (!state || !state.held) return;
              state.held = false;
              const queued = state.queue.splice(0);
              const at = performance.now();
              state.resumeAt = at;
              for (const entry of queued) entry.callback(at);
            }"""
        )

    def gif_frame_after_resume_interval(self) -> float | None:
        result = self._eval(
            """() => ({
              resumeAt: globalThis.__gifPaintHold?.resumeAt || 0,
              paints: (globalThis.__gifFramePaints || []).map((paint) => paint.at),
            })"""
        )
        paints = [at for at in result["paints"] if at >= result["resumeAt"]] if result["resumeAt"] else []
        if len(paints) < 2:
            return None
        return paints[1] - paints[0]

    def post_op(self, op: JSON) -> Reply:
        """Post one op through this tab's own session, as the member the page joined as."""
        response = self.context.request.post(
            f"{self.vtt.server.base}{self.vtt.current_chamber.path}/ops",
            data=json.dumps(op),
            headers={"Content-Type": "application/json"},
        )
        return Reply(response.status, {k.lower(): v for k, v in response.headers.items()}, response.body())

    def upload(self, content: bytes, content_type: str) -> Reply:
        """Upload through this tab's own session, as the member the page joined as."""
        response = self.context.request.post(f"{self.vtt.server.base}{self.vtt.current_chamber.path}/img", data=content, headers={"Content-Type": content_type})
        return Reply(response.status, {k.lower(): v for k, v in response.headers.items()}, response.body())

    def fetch_image(self, file: str) -> JSON:
        """Fetch the image from inside the page, bypassing the HTTP cache."""
        url = f"{self.vtt.current_chamber.path}/img/{file}"
        return self._eval(
            "async (url) => { const r = await fetch(url, { cache: 'no-store' }); return { status: r.status, content_type: r.headers.get('content-type') || '' }; }",
            url,
        )

    def await_seq(self, seq: int, timeout: float = ECHO_SECONDS) -> None:
        """Wait until the event stream delivered `seq` to the page, then let its handlers run."""
        expect_eventually(
            lambda: self._eval("(seq) => window.__probe.deliveredSeq >= seq", seq),
            timeout,
            f"seq {seq} reaching {self.name}'s page",
        )
        self._eval("() => new Promise((done) => { requestAnimationFrame(() => setTimeout(done, 20)); setTimeout(done, 200); })")

    def _stream_held(self) -> bool:
        return bool(self._eval("() => window.__probe.gated || window.__probe.lost"))

    def stream_held(self) -> bool:
        """Whether the probe holds back or has dropped the event stream, so no echo can arrive."""
        return self._stream_held()

    def settle(self, timeout: float = ECHO_SECONDS) -> None:
        """Wait until every op and upload sent so far is answered and, unless the stream is held, echoed."""
        if self._eval(_SETTLE_IN_PAGE, [list(UNANSWERED_STATUSES), timeout * 1000]):
            return

        def sends() -> list[JSON]:
            return [r for r in self._requests() if r["kind"] in ("op", "upload")]

        def quiet() -> bool:
            before = sends()
            if any(r["end"] is None for r in before):
                return False
            if before and before[-1]["status"] in UNANSWERED_STATUSES:
                time.sleep(RESEND_QUIET_SECONDS)
            else:
                self._eval(_FLUSH)
            after = sends()
            return len(after) == len(before) and all(r["end"] is not None for r in after)

        expect_eventually(quiet, timeout, f"{self.name}'s ops being answered")
        seqs = [r["seq"] for r in sends() if r["kind"] == "op" and r["seq"] is not None]
        if seqs and not self._stream_held():
            self.await_seq(max(seqs), timeout)

    def barrier(self, timeout: float = ECHO_SECONDS) -> None:
        """Settle, then wait until the model and render list stop changing; use before asserting an absence or a count of zero."""
        self.settle(timeout)
        expect_eventually(lambda: self._eval(_STABLE_MODEL), timeout, f"{self.name}'s model going stable")

    def pause_events(self) -> None:
        self._eval("() => window.__probe.pauseEvents()")

    def resume_events(self) -> None:
        self._eval("() => window.__probe.resumeEvents()")

    def lose_connection(self) -> None:
        self._eval("() => window.__probe.loseConnection()")

    def restore_connection(self, hold_snapshot: bool = False) -> None:
        """Let reconnects through; with `hold_snapshot` the new stream is held until `resume_events()`."""
        self._eval("(hold) => window.__probe.restoreConnection(hold)", hold_snapshot)

    def delay_op_responses(self, milliseconds: int) -> None:
        self._eval("(ms) => window.__probe.delayOps(ms)", milliseconds)

    def reject_next_op(self, code: str = DEFAULT_REJECTION) -> None:
        self._eval("(code) => window.__probe.rejectNextOp(code)", code)

    def reject_next_op_after(self, milliseconds: int, code: str = DEFAULT_REJECTION) -> None:
        """The next op request is answered with a synthetic `422 {error}` after `milliseconds`, without reaching the server."""
        self._eval("([code, ms]) => window.__probe.rejectNextOpAfter(code, ms)", [code, milliseconds])

    def rejection_armed(self) -> bool:
        return bool(self._eval("() => window.__probe.rejections.length > 0"))

    def lose_next_ops(self, n: int = 1) -> None:
        """The next `n` op requests fail without reaching the server."""
        self._eval("(n) => window.__probe.loseOps(n)", n)

    def lose_next_reply(self) -> None:
        """The next op request reaches the server, but its reply is lost."""
        self._eval("() => window.__probe.loseReplies(1)")

    def fail_ops(self) -> None:
        """Every op request fails without reaching the server until `restore_connection()`."""
        self._eval("() => window.__probe.failOps()")

    def answer_next_op(self, status: int, body: JSON | None) -> None:
        """The next op request is answered with `status` and `body` (None for an empty body) without reaching the server."""
        self._eval("([status, body]) => window.__probe.answerNextOp(status, body)", [status, body])

    def lose_next_upload(self) -> None:
        self._eval("() => window.__probe.loseUploads(1)")

    def hold_ops_after(self, n: int) -> None:
        """Op requests after the next `n` wait in the tab, unsent and unrecorded, until `release_ops()`."""
        self._eval("(n) => window.__probe.holdOpsAfter(n)", n)

    def release_ops(self) -> None:
        self._eval("() => window.__probe.releaseOps()")

    def hold_next_upload(self) -> None:
        """The next upload waits in the tab, unsent and unrecorded, until `release_uploads()`."""
        self._eval("() => window.__probe.holdUploads(1)")

    def release_uploads(self) -> None:
        self._eval("() => window.__probe.releaseUploads()")

    def held_ops(self) -> int:
        """The op requests waiting in the tab, unsent and unrecorded, until `release_ops()`."""
        return int(self._eval("() => window.__probe.heldOps.length"))

    def held_uploads(self) -> int:
        return int(self._eval("() => window.__probe.heldUploads.length"))

    def aborted_uploads(self) -> int:
        """The uploads whose request was aborted, held or in flight."""
        return int(self._eval("() => window.__probe.abortedUploads"))

    def hold_image_reads(self) -> None:
        """Every script read of a file's bytes waits, unrecorded, until `finish_image_reads()` or `fail_image_reads()`."""
        self._eval("() => window.__probe.holdImageReads()")

    def finish_image_reads(self) -> None:
        """Let the held reads go, and wait until every file read has landed and the page acted on it."""
        self._eval("() => window.__probe.finishImageReads()")
        self._await_reads_landed()

    def fail_image_reads(self) -> None:
        self._eval("() => window.__probe.failImageReads()")
        self._await_reads_landed()

    def _await_reads_landed(self) -> None:
        expect_eventually(lambda: self._eval("() => window.__probe.readsInFlight") == 0, ECHO_SECONDS, f"{self.name}'s file reads landing")
        self._eval(_FLUSH)

    def held_image_reads(self) -> int:
        return int(self._eval("() => window.__probe.heldImageReads.length"))

    def hold_clock_for_image_adds(self, n: int) -> None:
        """The timers the next `n` drops or pastes schedule wait on a held clock that only `advance_clock` moves."""
        self._eval("(n) => window.__probe.holdClockForImageAdds(n)", n)

    def advance_clock(self, milliseconds: float) -> None:
        self._eval("(ms) => window.__probe.advanceClock(ms)", milliseconds)

    def held_timers(self) -> int:
        return int(self._eval("() => window.__probe.heldTimers.length"))

    def marker_samples(self, since_mark: bool = True) -> list[JSON]:
        """The drop-point markers the page drew, sampled each frame while an image-add hold was set, with the probe's `at` time."""
        assert self._eval("() => window.__probe.markerSampling"), f"{self.name}'s markers are sampled only under an image-add hold"
        samples = self._eval("() => window.__probe.markerSamples")
        return [sample for sample in samples if not since_mark or sample["at"] >= self._unconfirmed_mark]

    def ask_for_reduced_motion(self) -> None:
        self.page.emulate_media(reduced_motion="reduce")

    def marker_entries(self) -> list[JSON]:
        """The render-list entries drawn as drop-point markers ([UI-13d])."""
        return [entry for entry in self.render_list() if isinstance(entry.get("marker"), dict)]

    def delay_beckon_responses(self, milliseconds: int) -> None:
        self._eval("(ms) => window.__probe.delayBeckons(ms)", milliseconds)

    def answer_next_beckon(self, status: int, body: JSON | None) -> None:
        """The next beckon request is answered with `status` and `body` without reaching the server."""
        self._eval("([status, body]) => window.__probe.answerNextBeckon(status, body)", [status, body])

    def beckon_requests(self, since_mark: bool = True) -> list[JSON]:
        """The beckon signals this tab sent, answered or not, each with its envelope `body`, the `target` inside it,
        `start`, `end` and `status`."""
        requests = [r for r in self.sent_requests(since_mark) if r["kind"] == "beckon"]
        return [{**r, "target": r["body"].get("target") if isinstance(r["body"], dict) else None} for r in requests]

    def beckons(self) -> list[JSON]:
        """The lit beckon targets of [UI-13]."""
        lights = self._seam("beckons")
        assert isinstance(lights, list), f"UI contract: window.__vtt.beckons must be a list in {self.name}'s board, found {lights!r}"
        return lights

    def beckon_notice_button(self, text: str) -> Locator:
        return self.loc("notice_list").get_by_role("button", name=text, exact=True)

    def op_requests(self, since_mark: bool = True) -> list[JSON]:
        """The op requests this tab made, answered or not, each with its `body`, `start`, `end`, `status` and `synthetic`."""
        return [r for r in self.sent_requests(since_mark) if r["kind"] == "op"]

    def upload_requests(self, since_mark: bool = True) -> list[JSON]:
        return [r for r in self.sent_requests(since_mark) if r["kind"] == "upload"]

    def snapshot_times(self) -> list[float]:
        """When each snapshot reached the page, on the probe's epoch clock."""
        return list(self._eval("() => window.__probe.snapshotTimes"))

    def restored_at(self) -> float | None:
        """When `restore_connection()` last let the connection back, on the probe's epoch clock."""
        return self._eval("() => window.__probe.restoredAt")

    def snapshots_since_mark(self) -> int:
        return self.snapshots_received() - self._snapshot_mark

    def move(self, point: Point) -> None:
        x, y = self.screen_point(point)
        self.page.mouse.move(x, y)

    def click(self, point: Point, shift: bool = False) -> None:
        x, y = self.screen_point(point)
        self.page.mouse.move(x, y)
        if shift:
            self.page.keyboard.down("Shift")
        try:
            self.page.mouse.click(x, y)
        finally:
            if shift:
                self.page.keyboard.up("Shift")

    def double_click(self, point: Point) -> None:
        x, y = self.screen_point(point)
        self.page.mouse.dblclick(x, y)

    def shift_click(self, point: Point) -> None:
        self.click(point, shift=True)

    def drag(
        self,
        start: Point,
        end: Point,
        via: list[Point] | None = None,
        intermediate: int = 0,
        hold: bool = False,
        button: Literal["left", "middle", "right"] = "left",
        settle: bool = True,
    ) -> None:
        """Press at `start`, move through `via` and `intermediate` extra positions per leg, release at `end` unless `hold`."""
        self.move(start)
        self.page.mouse.down(button=button)
        previous = start
        for waypoint in [*(via or []), end]:
            for step in range(1, intermediate + 1):
                self.move(_lerp(previous, waypoint, step / (intermediate + 1)))
            self.move(waypoint)
            previous = waypoint
        if not hold:
            self.page.mouse.up(button=button)
            if settle:
                self.settle()

    def _touch_drag_viewport(self, start: Point, end: Point, via: list[Point]) -> None:
        session = self.context.new_cdp_session(self.page)

        def position(point: Point) -> JSON:
            return {"x": point[0], "y": point[1]}

        try:
            session.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [position(start)]})
            previous = start
            for waypoint in [*via, end]:
                for step in range(1, TOUCH_MOVE_STEPS + 1):
                    moved = _lerp(previous, waypoint, step / TOUCH_MOVE_STEPS)
                    session.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [position(moved)]})
                    time.sleep(TOUCH_MOVE_SECONDS)
                previous = waypoint
            session.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        finally:
            session.detach()

    def touch_tap(self, point: Point) -> None:
        x, y = self.screen_point(point)
        session = self.context.new_cdp_session(self.page)

        try:
            session.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]})
            session.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        finally:
            session.detach()
        self.settle()

    def touch_drag(self, start: Point, end: Point, via: list[Point] | None = None, settle: bool = True) -> None:
        """Press, move and release through real touch events, with world points like `drag`."""
        self._touch_drag_viewport(self.screen_point(start), self.screen_point(end), [self.screen_point(point) for point in via or []])
        if settle:
            self.settle()

    def touch_drag_screen(self, start: Point, end: Point, settle: bool = True) -> None:
        """The same gesture between viewport points, for offsets in screen pixels."""
        self._touch_drag_viewport(start, end, [])
        if settle:
            self.settle()

    def touch_pan(self, dx: float, dy: float) -> None:
        x, y = self.canvas_center()
        self.touch_drag_screen((x, y), (x + dx, y + dy))

    def touch_tap_object(self, object_id: str) -> None:
        self.touch_tap(self.pick_point(object_id))

    def touch_drag_object_by(self, object_id: str, dx: float, dy: float) -> None:
        x, y = self.screen_point(self.pick_point(object_id))
        self.touch_drag_screen((x, y), (x + dx, y + dy))

    def touch_drag_handle(self, object_id: str, handle: str, to: Point) -> None:
        self.touch_drag(self.render_corners(object_id)[HANDLE_CORNER[handle]], to)

    def press_moving(self, start: Point, offsets: list[Point], button: Literal["left", "middle", "right"] = "left", settle: bool = True) -> None:
        """Press at the viewport point `start`, move to each screen-pixel offset from it in turn, and release there."""
        x, y = start
        self.page.mouse.move(x, y)
        self.page.mouse.down(button=button)
        for dx, dy in offsets:
            self.page.mouse.move(x + dx, y + dy)
        self.page.mouse.up(button=button)
        if settle:
            self.settle()

    def double_click_moving(self, start: Point, offsets: list[Point], settle: bool = True) -> None:
        """Click at the viewport point `start`, press again as the second click, move to each screen-pixel offset from
        it in turn, and release there."""
        x, y = start
        self.page.mouse.move(x, y)
        self.page.mouse.down(click_count=1)
        self.page.mouse.up(click_count=1)
        self.page.mouse.down(click_count=2)
        for dx, dy in offsets:
            self.page.mouse.move(x + dx, y + dy)
        self.page.mouse.up(click_count=2)
        if settle:
            self.settle()

    def require_vertex(self, object_id: str, at: Point) -> None:
        vertices = self._vertices_of(object_id)
        assert any(_near(at, vertex, HANDLE_REACH) for vertex in vertices), f"{object_id} has no vertex at {at} in {self.name}'s render list: {vertices}"

    def draw_stroke(self, tool: str, points: list[Point], intermediate: int = 0, settle: bool = True) -> list[Point]:
        """Press at the first point, move through the others with `intermediate` extra positions per leg, and release
        at the last; returns every world position the pointer passed through, in order."""
        self.use_tool(tool)
        self.drag(points[0], points[-1], via=points[1:-1], intermediate=intermediate, settle=settle)
        passed = [points[0]]
        for previous, waypoint in zip(points, points[1:]):
            passed += [_lerp(previous, waypoint, step / (intermediate + 1)) for step in range(1, intermediate + 2)]
        return passed

    def release_mouse(self, settle: bool = True) -> None:
        self.page.mouse.up()
        if settle:
            self.settle()

    def wheel(self, point: Point, delta_y: float = -120) -> None:
        self.move(point)
        self.page.mouse.wheel(0, delta_y)

    def wheel_over_canvas(self, delta_y: float = -120) -> None:
        x, y = self.canvas_center()
        self.page.mouse.move(x, y)
        self.page.mouse.wheel(0, delta_y)

    def pan(self, method: Literal["space-drag", "middle-drag", "right-drag"], dx: float = 120, dy: float = 80) -> None:
        """Pan by a screen offset, from the canvas center."""
        x, y = self.canvas_center()
        buttons: dict[str, Literal["left", "middle", "right"]] = {"middle-drag": "middle", "right-drag": "right"}
        button = buttons.get(method, "left")
        if method == "space-drag":
            self._eval("() => document.activeElement && document.activeElement.blur()")
            self.page.keyboard.down("Space")
        try:
            self.page.mouse.move(x, y)
            self.page.mouse.down(button=button)
            self.page.mouse.move(x + dx / 2, y + dy / 2, steps=3)
            self.page.mouse.move(x + dx, y + dy, steps=3)
            self.page.mouse.up(button=button)
        finally:
            if method == "space-drag":
                self.page.keyboard.up("Space")

    def watch_context_menus(self) -> None:
        """Record, for each `contextmenu` event that bubbles up to the window, whether it was already default-prevented."""
        self._eval("() => { window.__contextMenus = []; window.addEventListener('contextmenu', (e) => window.__contextMenus.push(e.defaultPrevented)); }")

    def right_click_canvas(self) -> None:
        x, y = self.canvas_center()
        self.page.mouse.click(x, y, button="right")

    def context_menus_prevented(self) -> list[bool]:
        return list(self._eval("() => window.__contextMenus || []"))

    def button_chip(self, locator: str) -> tuple[str, str | None]:
        """The visible key chip text of a toolbar button and its `aria-keyshortcuts`."""
        button = self.loc(locator)
        return button.locator("kbd").inner_text(), button.get_attribute("aria-keyshortcuts")

    def press_key(self, key: str) -> None:
        self.page.keyboard.press(key)

    def key_down(self, key: str) -> None:
        self.page.keyboard.down(key)

    def key_up(self, key: str) -> None:
        self.page.keyboard.up(key)

    def hold_key(self, key: str, downs: int) -> None:
        """Press `key` and send `downs` keydowns before releasing it, every one after the first marked as a repeat."""
        for _ in range(downs):
            self.page.keyboard.down(key)
        self.page.keyboard.up(key)

    def type_text(self, text: str) -> None:
        self.page.keyboard.type(text)

    def select_tool(self, tool: str) -> None:
        button = self.loc(f"tool.{tool}")
        if tool == "ruler" and button.count() != 1:
            raise AssertionError("UI-98 missing feature: the ruler tool button is absent")
        expect_eventually(button.is_visible, ECHO_SECONDS, f"the {tool} tool button being visible")
        button.click()

    def use_tool(self, tool: str) -> None:
        if self.tool() != tool:
            self.select_tool(tool)

    def _pick_candidates(self, entry: JSON) -> list[tuple[Point, bool]]:
        if entry.get("kind") == "frame":
            return [(p, False) for p in _frame_border_points(entry)]
        corners = [_point(c) for c in entry["corners"]]
        center = _point(entry["center"])
        scale = self.pixels_per_unit()

        def inset(point: Point) -> Point:
            dx, dy = center[0] - point[0], center[1] - point[1]
            distance = (dx * dx + dy * dy) ** 0.5
            return _lerp(point, center, min(1.0, PICK_INSET / scale / distance)) if distance else point

        edges = [_lerp(corners[i], corners[(i + 1) % len(corners)], 0.5) for i in range(len(corners))]
        path = [_point(p) for p in entry.get("path") or []]
        segments = [_lerp(path[i], path[i + 1], 0.5) for i in range(len(path) - 1)]
        outline = [_point(v) for v in entry.get("outline") or []]
        candidates = [*((p, True) for p in segments), (center, False), *((inset(p), False) for p in edges), *((inset(p), False) for p in corners)]
        if outline:
            candidates += [*((inset(p), False) for p in outline), *((p, False) for p in _grid_over(outline))]
        return candidates

    def pick_point(self, object_id: str) -> Point:
        """A world point where a click lands on this object: on a line's path or inside its drawn outline, on screen, under no later object and not under the popover or other chrome."""
        entries = self.render_list()
        index = next((i for i, e in enumerate(entries) if e["id"] == object_id), None)
        assert index is not None, f"{object_id} is not in {self.name}'s render list"
        entry = entries[index]
        above = entries[index + 1 :]

        uncovered = [
            candidate
            for candidate, on_path in self._pick_candidates(entry)
            if (on_path or _hit(entry, candidate)) and not any(_hit_near(other, candidate) for other in above)
        ]
        first = self._eval(_FIRST_CLICKABLE, [list(c) for c in uncovered]) if uncovered else -1
        if first >= 0:
            return uncovered[first]
        raise AssertionError(f"no point of {object_id} is clickable in {self.name}'s view (covered or off-screen)")

    def click_object(self, object_id: str, shift: bool = False) -> None:
        self.use_tool("select")
        self.click(self.pick_point(object_id), shift=shift)

    def double_click_object(self, object_id: str) -> None:
        self.use_tool("select")
        self.double_click(self.pick_point(object_id))

    def select(self, object_ids: list[str]) -> None:
        self.use_tool("select")
        for index, object_id in enumerate(object_ids):
            self.click(self.pick_point(object_id), shift=index > 0)
        expect_eventually(lambda: sorted(self.selection()) == sorted(object_ids), ECHO_SECONDS, f"{self.name} selecting {object_ids}")

    def drag_object(
        self,
        object_id: str,
        *,
        center_to: Point | None = None,
        anchor_to: Point | None = None,
        via: list[Point] | None = None,
        intermediate: int = 0,
        hold: bool = False,
        settle: bool = True,
    ) -> None:
        """Grab the object at a pickable point and move it so its center, or its top-left anchor, lands on the target.

        `via` are positions the object's center passes through.
        """
        assert (center_to is None) != (anchor_to is None), "give exactly one of center_to and anchor_to"
        self.use_tool("select")
        grab = self.pick_point(object_id)
        center = self.render_center(object_id)
        reference, target = (center, center_to) if center_to is not None else (self.render_corners(object_id)[0], anchor_to)
        offset = (grab[0] - center[0], grab[1] - center[1])
        end = (grab[0] + target[0] - reference[0], grab[1] + target[1] - reference[1])  # type: ignore[index]
        waypoints = [(x + offset[0], y + offset[1]) for x, y in via or []]
        self.drag(grab, end, via=waypoints, intermediate=intermediate, hold=hold, settle=settle)

    def drag_handle(self, object_id: str, handle: str, to: Point, intermediate: int = 0, hold: bool = False, settle: bool = True) -> None:
        """Resize handles are hit-tested at the object's corners from the render list."""
        self.drag(self.render_corners(object_id)[HANDLE_CORNER[handle]], to, intermediate=intermediate, hold=hold, settle=settle)

    def drag_box(self, tool: str, start: Point, end: Point, intermediate: int = 0, hold: bool = False, settle: bool = True, shift: bool = False) -> None:
        self.use_tool(tool)
        if shift:
            self.page.keyboard.down("Shift")
        try:
            self.drag(start, end, intermediate=intermediate, hold=hold, settle=settle)
        finally:
            if shift:
                self.page.keyboard.up("Shift")

    def drag_box_pressing_midway(self, tool: str, start: Point, end: Point, key: str) -> None:
        """Drag a box with `tool`, pressing `key` once the pointer is halfway, before the release."""
        self.use_tool(tool)
        self.drag(start, _lerp(start, end, 0.5), intermediate=2, hold=True)
        self.page.keyboard.press(key)
        self.move(end)
        self.page.mouse.up()
        self.settle()

    def _vertices_of(self, object_id: str) -> list[Point]:
        outline = self.render_outline(object_id)
        assert outline, f"{object_id} has no outline vertices in {self.name}'s render list"
        return outline

    def drag_vertex(self, object_id: str, at: Point, to: Point, intermediate: int = 0, settle: bool = True) -> None:
        """Vertex handles sit at the outline's vertices in the render list."""
        vertices = self._vertices_of(object_id)
        assert any(_near(at, vertex, HANDLE_REACH) for vertex in vertices), f"{object_id} has no vertex at {at} in {self.name}'s render list: {vertices}"
        self.drag(at, to, intermediate=intermediate, settle=settle)

    def double_click_vertex(self, object_id: str, at: Point) -> None:
        self.require_vertex(object_id, at)
        self.double_click(at)

    def drag_edge_handle(self, object_id: str, at: Point, to: Point, intermediate: int = 0, settle: bool = True) -> None:
        """Edge handles sit at the middle of each outline edge in the render list."""
        vertices = self._vertices_of(object_id)
        middles = [_lerp(vertices[i], vertices[(i + 1) % len(vertices)], 0.5) for i in range(len(vertices))]
        assert any(_near(at, middle, HANDLE_REACH) for middle in middles), f"{object_id} has no edge middle at {at} in {self.name}'s render list: {middles}"
        self.drag(at, to, intermediate=intermediate, settle=settle)

    def drag_label(self, object_id: str, delta: Point, intermediate: int = 0, settle: bool = True) -> None:
        """A label is grabbed at its render-list position and dragged by a world offset."""
        label = self.render_label(object_id)
        assert isinstance(label, dict), f"UI contract: the render list entry of {object_id} must carry a label {{text, x, y}}, found {label!r}"
        start = (float(label["x"]), float(label["y"]))
        self.drag(start, (start[0] + delta[0], start[1] + delta[1]), intermediate=intermediate, settle=settle)

    def render_path(self, object_id: str) -> list[Point]:
        entry = self.render_entry(object_id)
        assert "path" in entry, f"{object_id} has no path in {self.name}'s render list: {entry}"
        return [_point(p) for p in entry["path"]]

    def world_anchor(self, obj: JSON) -> Point:
        """An object's anchor in the world: a child's is relative to its room's ([OBJ-2b])."""
        room = self.model_object(obj["parent"]) if obj.get("parent") else None
        offset = (float(room["x"]), float(room["y"])) if room else (0.0, 0.0)
        return (float(obj["x"]) + offset[0], float(obj["y"]) + offset[1])

    def line_bends(self, object_id: str) -> list[Point]:
        """A line's bends in the world, from the model: its world anchor plus each `{dx, dy}`."""
        line = self.model_object(object_id)
        assert line is not None, f"{object_id} is not in {self.name}'s model"
        x, y = self.world_anchor(line)
        return [(x + float(b["dx"]), y + float(b["dy"])) for b in line["props"].get("bends") or []]

    def span_middles(self, object_id: str) -> list[Point]:
        """Where the span handles of a selected line sit: the middle of the drawn part of each span ([UI-54])."""
        return curves.span_middles(self.render_path(object_id), self.line_bends(object_id))

    def _expect_bend(self, object_id: str, at: Point) -> None:
        bends = self.line_bends(object_id)
        assert any(_near(at, bend, HANDLE_REACH) for bend in bends), f"{object_id} has no bend at {at} in {self.name}'s model: {bends}"

    def drag_bend(self, object_id: str, at: Point, to: Point, intermediate: int = 0, settle: bool = True) -> None:
        """Bend handles sit at the line's bends; the line is selected first."""
        self.select([object_id])
        self._expect_bend(object_id, at)
        self.drag(at, to, intermediate=intermediate, settle=settle)

    def double_click_bend(self, object_id: str, at: Point) -> None:
        self.select([object_id])
        self._expect_bend(object_id, at)
        self.double_click(at)
        self.settle()

    def drag_span_handle(self, object_id: str, at: Point, to: Point, intermediate: int = 0, settle: bool = True) -> None:
        """Span handles sit at the middle of the drawn part of each span; `at` must be one of them."""
        self.select([object_id])
        middles = self.span_middles(object_id)
        assert any(_near(at, middle, HANDLE_REACH) for middle in middles), f"{object_id} has no span middle at {at} in {self.name}'s render list: {middles}"
        self.drag(at, to, intermediate=intermediate, settle=settle)

    def line_body_point(self, object_id: str) -> Point:
        """A point on a line's drawn path clear of its ends, bends and span middles, so a press there grabs the line itself."""
        path = self.render_path(object_id)
        handles = [path[0], path[-1], *self.line_bends(object_id), *self.span_middles(object_id)]
        total = curves.length(path)
        reach = LINE_BODY_CLEARANCE / self.pixels_per_unit()
        for fraction in (0.25, 0.75, 0.15, 0.35, 0.65, 0.85, 0.1, 0.4, 0.6, 0.9):
            point = curves.point_along(path, total * fraction)
            if all(curves.distance(point, handle) >= reach for handle in handles) and self._on_screen(point):
                return point
        raise AssertionError(f"no point of {object_id}'s path is clear of its handles in {self.name}'s view: {path}")

    def drag_line_body(self, object_id: str, delta: Point, intermediate: int = 0, settle: bool = True) -> None:
        self.use_tool("select")
        grab = self.line_body_point(object_id)
        self.drag(grab, (grab[0] + delta[0], grab[1] + delta[1]), intermediate=intermediate, settle=settle)

    def drag_by(self, object_id: str, delta: Point, intermediate: int = 0, settle: bool = True) -> None:
        """Grab a line by its body, and any other object at a pickable point, and drag it by a world offset."""
        if self.render_entry(object_id).get("kind") == "line":
            self.drag_line_body(object_id, delta, intermediate=intermediate, settle=settle)
            return
        self.use_tool("select")
        grab = self.pick_point(object_id)
        self.drag(grab, (grab[0] + delta[0], grab[1] + delta[1]), intermediate=intermediate, settle=settle)

    def drag_line_end(self, object_id: str, which: Literal["first", "last"], to: Point, intermediate: int = 0, settle: bool = True) -> None:
        """Once the line is selected, an end is draggable at its resolved position in the render list."""
        self.select([object_id])
        self.drag(self.render_end(object_id, 0 if which == "first" else -1), to, intermediate=intermediate, settle=settle)

    def click_with_tool(self, tool: str, point: Point, settle: bool = True, shift: bool = False) -> None:
        self.use_tool(tool)
        self.click(point, shift=shift)
        if settle:
            self.settle()

    def click_points_with_tool(self, tool: str, points: list[Point], settle: bool = True) -> None:
        self.use_tool(tool)
        for point in points:
            self.click(point)
        if settle:
            self.settle()

    def double_click_with_tool(self, tool: str, point: Point, settle: bool = True) -> None:
        self.use_tool(tool)
        self.double_click(point)
        if settle:
            self.settle()

    def click_object_with_tool(self, tool: str, object_id: str, shift: bool = False, settle: bool = True) -> None:
        self.use_tool(tool)
        self.click(self.pick_point(object_id), shift=shift)
        if settle:
            self.settle()

    def _free_note_point(self) -> Point:
        footprints = [_bounds([_point(c) for c in e["corners"]]) for e in self.render_list()]
        left, top, right, bottom = NOTE_FOOTPRINT
        for _ in NOTE_LATTICE:
            x, y = NOTE_LATTICE[self._note_slot % len(NOTE_LATTICE)]
            self._note_slot += 1
            taken = any(x + left < r and x + right > l and y + top < b and y + bottom > t for l, t, r, b in footprints)
            if not taken and self._on_screen((x + right, y + bottom)):
                return x, y
        return NOTE_LATTICE[self._note_slot % len(NOTE_LATTICE)]

    def try_place_note(self) -> None:
        """Note tool, a click at the next free lattice point, and Esc with no text, expecting nothing to be sent."""
        self.click_with_tool("note", self._free_note_point(), settle=False)
        self.press_key("Escape")
        self.settle()

    def place_note(self, nick: str, at: Point | None = None, settle: bool = True) -> None:
        """Note tool, a click, and Esc with no text; the nickname is attached to the object the add creates.

        Without `at`, the click goes to the next free point of a lattice, so successive notes do not land on each other.
        """
        before = len(self._added_ids())
        self.click_with_tool("note", at or self._free_note_point(), settle=False)
        self.press_key("Escape")
        expect_eventually(lambda: len(self._added_ids()) > before, ECHO_SECONDS, f"{self.name} sending the note's add")
        self.adopt_new_object(nick)
        if settle:
            self.settle()

    def edit_note_text(self, text: str) -> None:
        self.loc("note_editor").press_sequentially(text)

    def note_page_visible(self) -> bool:
        """Whether the note page is on screen."""
        page = self.loc("note_page")
        return page.count() == 1 and page.is_visible()

    def note_page_box(self) -> JSON | None:
        return self.loc("note_page").bounding_box() if self.note_page_visible() else None

    def note_page_field_box(self) -> JSON | None:
        field = self.loc("note_editor")
        return field.bounding_box() if field.count() == 1 and field.is_visible() else None

    def note_editing(self) -> bool:
        """Whether the note page's `note text` field has the keyboard focus ([UI-42b])."""
        field = self.loc("note_editor")
        return field.count() == 1 and bool(field.evaluate("(element) => element === document.activeElement"))

    def note_text_shown(self) -> str | None:
        """The text in the note page's field, or None when no page shows one."""
        field = self.loc("note_editor")
        return field.input_value() if field.count() == 1 and field.is_visible() else None

    def note_page_caret(self) -> int | None:
        field = self.loc("note_editor")
        return int(field.evaluate("(element) => element.selectionStart")) if field.count() == 1 else None

    def note_page_text_scroll(self) -> JSON:
        """The page field's visible and content extents, overflow rules and wrapping mode."""
        return self.loc("note_editor").evaluate(
            """(field) => {
                const style = getComputedStyle(field);
                return {
                    clientHeight: field.clientHeight,
                    scrollHeight: field.scrollHeight,
                    clientWidth: field.clientWidth,
                    scrollWidth: field.scrollWidth,
                    overflowY: style.overflowY,
                    overflowX: style.overflowX,
                    wrap: field.getAttribute("wrap"),
                    whiteSpace: style.whiteSpace,
                    fontSize: style.fontSize,
                    lineHeight: style.lineHeight,
                    paddingTop: style.paddingTop,
                    paddingBottom: style.paddingBottom,
                };
            }"""
        )

    def note_page_near(self, object_id: str) -> bool:
        """Whether the page opens beside the note's drawn box, in viewport CSS pixels."""
        box = self.note_page_box()
        if box is None:
            return False
        obj = self.model_object(object_id)
        assert obj is not None, f"UI contract: {object_id} is missing from the model"
        corners = [self.world_to_screen((x, y)) for x in (obj["x"], obj["x"] + obj["w"]) for y in (obj["y"], obj["y"] + obj["h"])]
        left, top = min(x for x, _ in corners), min(y for _, y in corners)
        return -40 <= box["x"] - left <= 120 and -40 <= box["y"] - top <= 120

    def note_page_in_viewport(self) -> bool:
        """Whether the whole page stays on screen, below the tool bar's last row."""
        box = self.note_page_box()
        if box is None:
            return False
        viewport = self._eval("() => ({ width: innerWidth, height: innerHeight })")
        return box["x"] >= 0 and box["y"] >= self.tool_bar_bottom() - 0.5 and box["x"] + box["width"] <= viewport["width"] + 1 and box["y"] + box["height"] <= viewport["height"] + 1

    def note_page_header_controls(self) -> list[str]:
        return [name for name in ("wrap", "close") if self.loc(f"note_page_{name}").is_visible()]

    def note_page_header_controls_on_right(self) -> bool:
        header = self.loc("note_page_header").bounding_box()
        assert header is not None, "UI contract: the note page must have a header"
        for name in ("wrap", "close"):
            control = self.loc(f"note_page_{name}").bounding_box()
            if control is None or control["x"] + control["width"] / 2 < header["x"] + header["width"] / 2:
                return False
        return True

    def note_page_header_has_no_title(self) -> bool:
        return bool(
            self.loc("note_page_header").evaluate(
                """(header) => {
                    const loose = [...header.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent.trim()).join("");
                    return loose === "" && !header.querySelector("h1, h2, h3, h4, [role=heading]");
                }"""
            )
        )

    def note_page_legend_entries(self) -> list[str] | None:
        """The legend's entry texts in order, or None when the page shows no legend."""
        legend = self.loc("note_page_legend")
        if legend.count() != 1 or not legend.is_visible():
            return None
        return [text.strip() for text in legend.get_by_role("listitem").all_inner_texts()]

    def note_page_legend_below_field(self) -> bool:
        """Whether the legend sits under the text field and inside the page."""
        legend = self.loc("note_page_legend")
        if legend.count() != 1:
            return False
        box, field, page = legend.bounding_box(), self.note_page_field_box(), self.note_page_box()
        if box is None or field is None or page is None:
            return False
        inside = box["x"] >= page["x"] - 0.5 and box["x"] + box["width"] <= page["x"] + page["width"] + 0.5 and box["y"] + box["height"] <= page["y"] + page["height"] + 0.5
        return box["y"] >= field["y"] + field["height"] - 0.5 and inside

    def double_click_note_page_legend_entry(self, text: str) -> None:
        legend = self.loc("note_page_legend")
        expect_eventually(lambda: legend.count() == 1 and legend.is_visible(), ECHO_SECONDS, "UI-46p: the note page showing a `note formatting` legend")
        entry = legend.get_by_role("listitem").filter(has_text=re.compile(rf"^\s*{re.escape(text)}\s*$"))
        expect_eventually(lambda: entry.count() == 1, ECHO_SECONDS, f"UI-46p: the note page legend holding the entry {text!r}")
        entry.dblclick()

    def board_focused(self) -> bool:
        """Whether Esc gave the keyboard back to the canvas."""
        return bool(self.loc("canvas").evaluate("(canvas) => document.activeElement === canvas"))

    def close_note_page(self) -> None:
        self.loc("note_page_close").click()
        self.settle()

    def set_page_wrap(self, on: bool) -> None:
        checkbox = self.loc("note_page_wrap")
        expect_eventually(checkbox.is_visible, ECHO_SECONDS, "UI-46d: the note page header offering a `wrap` checkbox")
        checkbox.set_checked(on)

    def click_page_wrap_label(self) -> None:
        label = self.loc("note_page_wrap_label")
        expect_eventually(label.is_visible, ECHO_SECONDS, "UI-46n: the note page header offering a visible `wrap` label")
        label.click()

    def click_note_text_at(self, object_id: str, line: int, after: int) -> None:
        """Click a drawn line and column of a note, derived from the render list's text metrics."""
        obj = self.model_object(object_id)
        assert obj is not None, f"UI contract: {object_id} is missing from the model"
        entry = self.render_entry(object_id)
        lines = entry.get("lines") or []
        assert 1 <= line <= len(lines), f"UI contract: note {object_id} has {len(lines)} drawn lines, not line {line}"
        drawn = lines[line - 1]
        text = str(drawn.get("text", ""))
        assert 0 <= after <= len(text), f"UI contract: drawn line {line} has {len(text)} characters, not column {after}"
        advance = float(drawn["width"]) / len(text) if text else 1.0
        pad_x = (float(obj["w"]) - float(entry["textWidth"])) / 2
        pad_y = (float(obj["h"]) - float(entry["textHeight"])) / 2
        above = sum(float(part["height"]) for part in lines[: line - 1])
        x = float(obj["x"]) + pad_x + float(drawn.get("offset", 0.0)) + (max(after - 1, 0) + 0.5) * advance
        y = float(obj["y"]) + pad_y + above + float(drawn["height"]) / 2
        self.double_click((x, y))

    def open_note_for_editing(self, object_id: str) -> None:
        """Double-click the note alone, then put the page field's cursor at the end of its text."""
        if self.selection() != [object_id]:
            self.select([object_id])
        self.double_click_object(object_id)
        expect_eventually(self.note_page_visible, ECHO_SECONDS, f"{self.name}'s note page opening")
        expect_eventually(self.note_editing, ECHO_SECONDS, f"{self.name}'s note text field taking the focus")
        self.press_key("Control+End")

    def delete_selection(self) -> None:
        self.press_key("Delete")

    def delete_object(self, object_id: str) -> None:
        self.select([object_id])
        self.delete_selection()
        self.settle()

    def drop_image(self, width: int, height: int, at: Point | None = None) -> None:
        self.drop_image_file(images.png(width, height), "dropped.png", "image/png", at)

    def clear_clipboard(self) -> None:
        """The headless browser shares one system clipboard across contexts, so a scenario starts it empty."""
        self.page.evaluate("() => navigator.clipboard.writeText('')")

    def put_image_on_clipboard(self, content: bytes, mime: str = "image/png") -> None:
        self.page.evaluate(
            """async ([data, type]) => {
              const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
              await navigator.clipboard.write([new ClipboardItem({ [type]: new Blob([bytes], { type }) })]);
            }""",
            [base64.b64encode(content).decode(), mime],
        )

    def view_center(self) -> Point:
        """The world point at the center of the canvas."""
        box = self._canvas_box()
        origin, unit = self.world_to_screen((0, 0)), self.world_to_screen((1, 0))
        scale = unit[0] - origin[0]
        return (box["width"] / 2 - origin[0]) / scale, (box["height"] / 2 - origin[1]) / scale

    def drop_image_file(self, content: bytes, filename: str, mime: str, at: Point | None = None) -> None:
        """A synthetic `DataTransfer` drop on the canvas; `at` is a world point, default the canvas center."""
        self.drop_files([(content, filename, mime)], at)

    def drop_files(self, files: list[tuple[bytes, str, str]], at: Point | None = None) -> None:
        """A synthetic drop of `(content, name, type)` files, in order, on the canvas at world point `at`, default its center."""
        x, y = self.screen_point(at) if at is not None else self.canvas_center()
        transfer = self.page.evaluate_handle(_DATA_TRANSFER, _encoded_files(files))
        for kind in ("dragenter", "dragover", "drop"):
            self.loc("canvas").dispatch_event(kind, {"dataTransfer": transfer, "clientX": x, "clientY": y, "bubbles": True, "cancelable": True})
        self.await_clock_disarm()

    def paste_files(self, files: list[tuple[bytes, str, str]]) -> None:
        """A synthetic paste of `(content, name, type)` files onto the board, as a paste of files copied in the system's
        file manager; the browser's clipboard API cannot hold arbitrary file types."""
        self.page.evaluate(
            f"""(files) => {{
              const transfer = ({_DATA_TRANSFER})(files);
              document.body.dispatchEvent(new ClipboardEvent("paste", {{ clipboardData: transfer, bubbles: true, cancelable: true }}));
            }}""",
            _encoded_files(files),
        )
        self.await_clock_disarm()

    def await_clock_disarm(self) -> None:
        """Wait until the task of a drop or paste under a clock hold is over, so no timer of the harness's own in-page
        waits lands on the held clock."""
        deadline = time.monotonic() + CLOCK_DISARM_SECONDS
        while self._eval("() => window.__probe.clockArmed"):
            assert time.monotonic() < deadline, f"{self.name}'s held clock stayed armed after the drop or paste"
            time.sleep(0.005)

    def hold_drag_by(self, object_id: str, delta: Point, intermediate: int = 0) -> None:
        """Press on the object and move it by a world `delta` without releasing; `move_held_pointer` carries on from there."""
        center = self.render_center(object_id)
        target = (center[0] + delta[0], center[1] + delta[1])
        grab = self.pick_point(object_id)
        self.drag_object(object_id, center_to=target, intermediate=intermediate, hold=True)
        self._held_pointer = (grab[0] + delta[0], grab[1] + delta[1])

    def move_held_pointer(self, delta: Point, intermediate: int = 0) -> None:
        start = self._held_pointer
        assert start is not None, f"{self.name} holds no drag to carry on"
        end = (start[0] + delta[0], start[1] + delta[1])
        for step in range(1, intermediate + 1):
            self.move(_lerp(start, end, step / (intermediate + 1)))
        self.move(end)
        self._held_pointer = end

    def reset_zoom(self) -> None:
        self.loc("zoom_reset").click()

    def zoom_with_button(self, name: str, times: int = 1) -> None:
        key = {"zoom +": "zoom_in", "zoom -": "zoom_out"}[name]
        button = self.loc(key)
        for _ in range(times):
            button.click()

    def tap_zoom_button(self, name: str) -> None:
        key = {"zoom +": "zoom_in", "zoom -": "zoom_out"}[name]
        box = self.loc(key).bounding_box()
        assert box is not None, "UI contract: the board must show the zoom button"
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        session = self.context.new_cdp_session(self.page)
        try:
            session.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]})
            session.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        finally:
            session.detach()

    def undo(self) -> None:
        self.press_key("Control+Z")

    def redo(self) -> None:
        self.press_key("Control+Shift+Z")

    def toolbar_has_button(self, name: str) -> bool:
        return self.page.get_by_role("toolbar", name="tools").get_by_role("button", name=name, exact=True).count() > 0

    def top_bar_has_button(self, name: str) -> bool:
        return self.page.locator("header").first.get_by_role("button", name=name, exact=True).count() > 0

    def open_help(self) -> None:
        self.loc("help").click()

    def open_help_from_keyboard(self) -> None:
        """Press Enter on the focused help button, so no pointer press lands outside an open roster."""
        self.loc("help").press("Enter")

    def close_help(self) -> None:
        self.loc("help_close").click()

    def help_visible(self) -> bool:
        return self.loc("help_dialog").is_visible()

    def help_text(self) -> str:
        return self.loc("help_dialog").inner_text()

    def help_shows_text(self, text: str) -> bool:
        shown = self.loc("help_dialog").get_by_text(text, exact=True)
        return shown.count() > 0 and shown.first.is_visible()

    def shows_text(self, text: str) -> bool:
        shown = self.page.get_by_text(text, exact=True)
        return shown.count() > 0 and shown.first.is_visible()

    def shows_main_heading(self, text: str) -> bool:
        shown = self.page.get_by_role("heading", level=1, name=text, exact=True)
        return shown.count() > 0 and shown.first.is_visible()

    def help_shortcuts(self) -> list[tuple[list[str], str]]:
        """Each row of the help's shortcut table as its key chips and its action text."""
        rows = self.loc("help_shortcuts")
        return [(row.locator("kbd").all_inner_texts(), row.get_by_role("cell").last.inner_text()) for row in rows.all()]

    def chamber_name(self) -> str:
        return self.loc("chamber_name").input_value()

    def focus_chamber_name(self) -> None:
        """Give the chamber name field the keyboard focus as Tab would, with no pointer press outside an open roster."""
        field = self.loc("chamber_name")
        field.focus()
        expect(field).to_be_focused()

    def rename_chamber(self, name: str) -> None:
        field = self.loc("chamber_name")
        field.fill(name)
        field.press("Enter")

    def chamber_name_shown_whole(self) -> bool:
        """Whether the chamber name field's text fits inside the field without scrolling."""
        return bool(self.loc("chamber_name").evaluate("(field) => field.scrollWidth <= field.clientWidth"))

    def chamber_name_described_by(self, description: str) -> bool:
        """Whether the chamber name field's accessible description is exactly `description`."""
        try:
            expect(self.loc("chamber_name")).to_have_accessible_description(description, timeout=200)
        except AssertionError:
            return False
        return True

    def scale_button_text(self) -> str | None:
        """The scale button's shown text ([SCALE-25]), or None while the top bar has no such button."""
        button = self.loc("scale_button")
        if button.count() != 1:
            return None
        return str(button.evaluate(_SHOWN_TEXT))

    def open_scale_panel(self) -> None:
        button = self.loc("scale_button")
        expect_eventually(lambda: button.count() == 1 and button.is_visible(), ECHO_SECONDS, "SCALE-25: the top bar's chamber scale button")
        button.click()
        expect_eventually(self.scale_panel_visible, ECHO_SECONDS, f"{self.name}'s Chamber scale panel opening")

    def scale_panel_visible(self) -> bool:
        return self.loc("scale_panel").is_visible()

    def scale_panel_values(self) -> tuple[str, str]:
        """The texts of the Chamber scale panel's square and hex fields."""
        return self.loc("scale_panel.square").input_value(), self.loc("scale_panel.hex").input_value()

    def fill_scale_panel_field(self, cell: Literal["square", "hex"], text: str, commit: bool = True) -> None:
        """Types `text` into a field of the Chamber scale panel, opening the panel first; Enter commits it unless `commit` is off."""
        if not self.scale_panel_visible():
            self.open_scale_panel()
        field = self.loc(f"scale_panel.{cell}")
        field.fill(text)
        if commit:
            field.press("Enter")

    def commit_scale_panel_field_untouched(self, cell: Literal["square", "hex"]) -> None:
        """Presses Enter in a field of the Chamber scale panel without editing it, opening the panel first."""
        if not self.scale_panel_visible():
            self.open_scale_panel()
        field = self.loc(f"scale_panel.{cell}")
        field.focus()
        field.press("Enter")

    def focus_scale_button(self) -> None:
        button = self.loc("scale_button")
        button.focus()
        expect(button).to_be_focused()

    def frame_scale_fields(self) -> list[tuple[str, str | None]]:
        """The text and placeholder of the popover's square and hex scale fields ([SCALE-34])."""
        return [(field.input_value(), field.get_attribute("placeholder")) for field in (self.loc("popover.square scale"), self.loc("popover.hex scale"))]

    def fill_frame_scale_field(self, cell: Literal["square", "hex"], text: str, commit: bool = True) -> None:
        field = self.loc(f"popover.{cell} scale")
        field.fill(text)
        if commit:
            field.press("Enter")

    def follow_chamber(self) -> None:
        self.loc("popover.follow chamber").click()

    def popover_texts(self) -> list[str]:
        """The shown text of the popover and of every visible element in it; empty while no popover is shown."""
        form = self.loc("popover")
        if form.count() != 1 or not form.is_visible():
            return []
        return list(form.evaluate(_SHOWN_TEXTS))

    def off_chamber_name_row(self) -> list[str]:
        """The rename button, roster count and skull button not on the chamber name field's row, and the field itself when another top-bar element lies wholly above it."""
        field = self.loc("chamber_name").bounding_box()
        if field is None:
            return ["chamber name"]

        def shares_row(box: Any) -> bool:
            return box is not None and max(box["y"], field["y"]) < min(box["y"] + box["height"], field["y"] + field["height"])

        controls = {"rename": self.loc("rename"), "roster count": self.loc("roster_count"), "skull": self.loc("skull")}
        off = [name for name, control in controls.items() if not shares_row(control.bounding_box())]
        above = self.loc("chamber_name").evaluate(
            """(field) => {
              const top = field.getBoundingClientRect().top;
              return [...field.closest("header").querySelectorAll("*")].some((el) => {
                const r = el.getBoundingClientRect();
                return r.width > 0 && r.height > 0 && r.bottom <= top;
              });
            }"""
        )
        return off + (["chamber name"] if above else [])

    def tab_title(self) -> str:
        return self.page.title()

    def snap_pressed(self) -> bool | None:
        """The tool bar's snap to grid toggle's aria-pressed value; None when the toggle is absent."""
        toggle = self.loc("snap")
        if toggle.count() != 1:
            return None
        return toggle.get_attribute("aria-pressed") == "true"

    def snap_visible_label(self) -> str | None:
        """The snap to grid toggle's visible label without its key chip; None when the toggle is absent."""
        toggle = self.loc("snap")
        if toggle.count() != 1:
            return None
        return toggle.evaluate(VISIBLE_LABEL_JS)

    def toolbar_overflows(self) -> list[str]:
        """The visible labels of the tool bar's buttons whose content, key chip included, reaches past their border box by more than 0.5 px."""
        self.page.evaluate("() => document.fonts.ready.then(() => true)")
        return self.page.get_by_role("toolbar", name="tools", exact=True).evaluate(TOOLBAR_OVERFLOWS_JS)

    def set_snapping(self, on: bool) -> None:
        """Click the snap to grid toggle when its pressed state differs from `on`."""
        expect_eventually(lambda: self.snap_pressed() is not None, ECHO_SECONDS, f"{self.name}'s tool bar showing a snap to grid toggle")
        if self.snap_pressed() != on:
            self.loc("snap").click()

    def roster(self) -> list[str]:
        """The names in the roster, opening it first when it is closed and the count can open it."""
        if not self.roster_open() and self.loc("roster_count").count() == 1:
            self.click_roster_count()
        return [text.strip() for text in self.loc("roster_item").all_inner_texts()]

    def roster_open(self) -> bool:
        return self.loc("roster").is_visible()

    def roster_count(self) -> int | None:
        """The member count the top bar's count button shows; None without that button."""
        count = self.loc("roster_count")
        if count.count() != 1:
            return None
        return int(count.inner_text().split()[0])

    def click_roster_count(self) -> None:
        count = self.loc("roster_count")
        expect_eventually(lambda: count.count() == 1, ECHO_SECONDS, f"{self.name}'s top bar showing an \"N connected\" button")
        count.click()

    def open_roster(self) -> None:
        expect_eventually(lambda: self.roster_count() is not None, ECHO_SECONDS, f"{self.name}'s top bar showing an \"N connected\" button")
        if not self.roster_open():
            self.click_roster_count()
        expect_eventually(self.roster_open, ECHO_SECONDS, f"{self.name}'s roster opening")

    def snap_follows_tools(self) -> bool:
        """Whether the tool bar's one `snap to grid` toggle is visible and is the next control after the last tool button."""
        toolbar = self.page.get_by_role("toolbar", name="tools", exact=True)
        snap = toolbar.get_by_role("button", name="snap to grid", exact=True)
        last_tool = toolbar.get_by_role("button", name="ruler", exact=True)
        if toolbar.count() != 1 or snap.count() != 1 or last_tool.count() != 1:
            return False
        if not snap.is_visible():
            return False
        return bool(
            snap.evaluate(
                """(snap, tool) => {
                  const controls = [...snap.closest('[role="toolbar"]').querySelectorAll("button, input, select, textarea")];
                  return controls.indexOf(snap) === controls.indexOf(tool) + 1;
                }""",
                last_tool.element_handle(),
            )
        )

    def tool_order(self, names: list[str]) -> list[str] | None:
        """The tool buttons named `names`, in the tool bar's control order; None when any is not exactly one button."""
        toolbar = self.page.get_by_role("toolbar", name="tools", exact=True)
        buttons = {name: toolbar.get_by_role("button", name=name, exact=True) for name in names}
        if toolbar.count() != 1 or any(button.count() != 1 for button in buttons.values()):
            return None
        positions = {
            name: button.evaluate("""(button) => [...button.closest('[role="toolbar"]').querySelectorAll("button, input, select, textarea")].indexOf(button)""")
            for name, button in buttons.items()
        }
        return sorted(names, key=lambda name: positions[name])

    def top_bar_has_no_grid_or_zoom(self) -> bool:
        """Whether the top bar holds neither the snap control nor any zoom button."""
        header = self.page.locator("header").first
        return (
            header.count() == 1
            and header.get_by_role("button", name="snap to grid", exact=True).count() == 0
            and header.get_by_role("button", name="reset zoom", exact=True).count() == 0
            and header.get_by_role("button", name="zoom +", exact=True).count() == 0
            and header.get_by_role("button", name="zoom -", exact=True).count() == 0
        )

    def resize_window(self, width: int, height: int) -> None:
        """Resize the tab's viewport and wait two frames so the board lays itself out again."""
        self.page.set_viewport_size({"width": width, "height": height})
        self._eval("() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))")

    def tool_bar_bottom(self) -> float:
        """The viewport y of the tool bar's bottom edge, however many rows it takes."""
        box = self.page.get_by_role("toolbar", name="tools", exact=True).bounding_box()
        assert box is not None, "UI contract: the board must show the toolbar named `tools`"
        return box["y"] + box["height"]

    def starts_below_tool_bar(self, key: str) -> bool:
        """Whether the element's top edge lies at or below the tool bar's bottom edge."""
        box = self.loc(key).bounding_box()
        return box is not None and box["y"] >= self.tool_bar_bottom() - 0.5

    def bar_controls_not_fully_visible(self) -> list[str]:
        """The top-bar controls of [UI-51] and the tool-bar controls that are not wholly inside the window or are covered at their centre or an inset corner; the wordmark link is not a bar control."""
        return list(
            self._eval(
                NOT_FULLY_VISIBLE_JS
                + r"""
                  const toolbar = document.querySelector('[role="toolbar"][aria-label="tools"]');
                  const header = document.getElementById("roster-count")?.closest("header");
                  if (!toolbar || !header) return ["the top bar or the tool bar"];
                  return notFullyVisible([...header.querySelectorAll("button, input, select"), ...toolbar.querySelectorAll("button, input, select")]);
                }"""
            )
        )

    def zoom_group_controls_not_fully_visible(self) -> list[str]:
        """The zoom group's controls that are not wholly inside the window or are covered at their centre or an inset corner; the whole group when it or one of its buttons is missing."""
        return list(
            self._eval(
                NOT_FULLY_VISIBLE_JS
                + r"""
                  const group = document.querySelector('[role="group"][aria-label="zoom"]');
                  if (!group) return ["the zoom group"];
                  const controls = [...group.querySelectorAll("button, input, select")];
                  const names = controls.map(name);
                  if (!["zoom +", "zoom -", "reset zoom"].every((wanted) => names.includes(wanted))) return ["the zoom group's buttons"];
                  return notFullyVisible(controls);
                }"""
            )
        )

    def zoom_group_in_lower_left(self) -> bool:
        """Whether the zoom group lies over the canvas, within a corner margin of its left and bottom edges."""
        return bool(
            self._eval(
                r"""(margin) => {
                  const group = document.querySelector('[role="group"][aria-label="zoom"]');
                  const canvas = document.querySelector("canvas");
                  if (!group || !canvas) return false;
                  const g = group.getBoundingClientRect();
                  const c = canvas.getBoundingClientRect();
                  if (g.width <= 0 || g.height <= 0) return false;
                  const inside = g.left >= c.left - 0.5 && g.right <= c.right + 0.5 && g.top >= c.top - 0.5 && g.bottom <= c.bottom + 0.5;
                  return inside && g.left - c.left <= margin && c.bottom - g.bottom <= margin;
                }""",
                ZOOM_GROUP_CORNER_MARGIN,
            )
        )

    def zoom_group_parts(self) -> list[JSON]:
        """The zoom group's buttons and the text it shows outside them, each `{name, button, top, bottom}`, ordered by their top edge."""
        return list(
            self._eval(
                r"""() => {
                  const group = document.querySelector('[role="group"][aria-label="zoom"]');
                  if (!group) return [];
                  const parts = [...group.querySelectorAll("*")].filter((el) => {
                    if (el.closest("button") && el.tagName !== "BUTTON") return false;
                    if (el.tagName === "BUTTON") return true;
                    return el.children.length === 0 && el.textContent.trim() !== "";
                  });
                  return parts
                    .map((el) => {
                      const r = el.getBoundingClientRect();
                      const button = el.tagName === "BUTTON";
                      return { name: button ? (el.getAttribute("aria-label") || el.textContent.trim()) : el.textContent.trim(), button, top: r.top, bottom: r.bottom };
                    })
                    .sort((a, b) => a.top - b.top);
                }"""
            )
        )

    def zoom_readout(self) -> str | None:
        """The text the zoom group shows outside its buttons; None unless exactly one such text shows."""
        texts = [str(part["name"]) for part in self.zoom_group_parts() if not part["button"]]
        return texts[0] if len(texts) == 1 else None

    def notice_texts_top_to_bottom(self) -> list[str]:
        """The texts of the items of the list named `notices`, ordered by their top edge."""
        return list(
            self.loc("notice_list").evaluate(
                r"""(list) => [...list.querySelectorAll("li")]
                  .map((item) => ({ text: item.textContent.trim(), top: item.getBoundingClientRect().top }))
                  .sort((a, b) => a.top - b.top)
                  .map((item) => item.text)"""
            )
        )

    def popover_inside_window(self) -> bool:
        box = self.loc("popover").bounding_box()
        viewport = self._eval("() => ({ width: innerWidth, height: innerHeight })")
        return box is not None and box["y"] >= 0 and box["y"] + box["height"] <= viewport["height"] + 0.5

    def scroll_popover_to_delete(self) -> None:
        self.loc("popover.delete").evaluate("(button) => button.scrollIntoView({ block: 'nearest' })")

    def popover_delete_visible_inside_popover(self) -> bool:
        """Whether the popover's delete button is wholly inside both the popover and the window, and not covered at its centre."""
        return bool(
            self.loc("popover.delete").evaluate(
                """(button) => {
                  const popover = button.closest("form");
                  const b = button.getBoundingClientRect();
                  const p = popover.getBoundingClientRect();
                  const inside = b.top >= p.top - 0.5 && b.bottom <= p.bottom + 0.5 && b.top >= 0 && b.bottom <= innerHeight + 0.5;
                  const hit = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2);
                  return inside && hit !== null && (hit === button || button.contains(hit));
                }"""
            )
        )

    def rename_beside_roster_count(self) -> bool:
        """Whether rename sits visually beside the roster count with no other top-bar control between them."""
        return self._header_buttons_beside("^rename$", r"^\d+ connected$")

    def help_beside_rename(self) -> bool:
        """Whether help sits visually immediately left of rename with no other top-bar control between them."""
        return self._header_buttons_beside("^help$", "^rename$")

    def _header_buttons_beside(self, left: str, right: str) -> bool:
        """Whether the top-bar buttons whose text matches `left` and `right` share a row, the first just left of the second with no other control between."""
        return bool(
            self._eval(
                r"""([left, right]) => {
                  const header = document.querySelector("header");
                  if (!header) return false;
                  const buttons = [...header.querySelectorAll("button")];
                  const text = (button) => button.textContent.trim();
                  const a_button = buttons.find((button) => new RegExp(left).test(text(button)));
                  const b_button = buttons.find((button) => new RegExp(right).test(text(button)));
                  if (!a_button || !b_button) return false;
                  const a = a_button.getBoundingClientRect();
                  const b = b_button.getBoundingClientRect();
                  const gap = b.left - a.right;
                  if (gap < 0 || gap > 16) return false;
                  if (Math.max(a.top, b.top) >= Math.min(a.bottom, b.bottom)) return false;
                  const others = [...header.querySelectorAll("button, input, a, [role=group]")]
                    .filter((el) => el !== a_button && el !== b_button)
                    .filter((el) => {
                      const r = el.getBoundingClientRect();
                      if (!r.width && !r.height) return false;
                      const center = (r.left + r.right) / 2;
                      return center > a.right && center < b.left;
                    });
                  return others.length === 0;
                }""",
                [left, right],
            )
        )

    def skull_pressed(self) -> bool | None:
        """The skull button's aria-pressed value; None when the button is absent."""
        button = self.loc("skull")
        if button.count() != 1:
            return None
        return button.get_attribute("aria-pressed") == "true"

    def skull_follows_roster_count(self) -> bool:
        """Whether the skull button is the next element after the roster count's container."""
        return bool(
            self._eval(
                """() => {
                  const count = document.getElementById("roster-count");
                  const roster = count?.parentElement;
                  return Boolean(roster && roster.nextElementSibling && roster.nextElementSibling.id === "skull");
                }"""
            )
        )

    def toggle_skull(self) -> None:
        self.loc("skull").click()
        self.settle()

    def presence_notices(self) -> list[JSON] | None:
        """The shown playful notices; None when the seam does not expose them."""
        return self._seam("presenceNotices")

    def snapshots_received(self) -> int:
        return int(self._eval("() => window.__probe.snapshots"))

    def sound_plays(self) -> list[JSON]:
        """Real media play calls, with the media element's live playback state."""
        plays = self._eval("() => (window.__soundProbe ? window.__soundProbe.snapshot() : null)")
        assert isinstance(plays, list), f"{self.name}: window.__soundProbe is missing: {plays!r}"
        return plays

    @property
    def sound_mark(self) -> int:
        """Plays recorded when the first When began, before its action ran."""
        return self._sound_mark

    def await_sound_started(self, timeout: float = ECHO_SECONDS) -> None:
        def started() -> bool:
            return any(not play["ended"] and not play["paused"] and not play["error"] for play in self.sound_plays())

        expect_eventually(started, timeout, f"{self.name}'s skull sound starting")

    def await_sound_end(self, timeout: float = ECHO_SECONDS) -> None:
        def ended() -> bool:
            return any(play["ended"] or play["error"] for play in self.sound_plays())

        expect_eventually(ended, timeout, f"{self.name}'s skull sound ending")

    def set_popover_size(self, field: Literal["w", "h", "size"], value: float) -> None:
        box = self.loc(f"popover.{field}")
        box.fill(f"{value:g}")
        box.press("Enter")

    def fill_popover_field_uncommitted(self, part: Literal["w", "h", "size"], value: str) -> None:
        """Leaves `value` typed in the field, focused, with neither Enter nor a blur to commit it."""
        self.loc(f"popover.{part}").fill(value)

    def pick_popover_shape(self, shape: str) -> None:
        """Works with a native `<select>`, or with a custom combobox whose options are clicked."""
        self.pick_popover_option("shape", shape, by_label=False)

    def pick_popover_option(self, part: str, name: str, *, by_label: bool = True) -> None:
        control = self.loc(f"popover.{part}")
        if control.evaluate("(element) => element.tagName") == "SELECT":
            if by_label:
                control.select_option(label=name)
            else:
                control.select_option(value=name)
        else:
            control.click()
            self.page.get_by_role("option", name=name, exact=True).click()

    def popover_option_label(self, part: str) -> str:
        control = self.loc(f"popover.{part}")
        return control.evaluate("el => el.tagName === 'SELECT' ? el.selectedOptions[0]?.label ?? '' : el.textContent.trim()")

    def pick_popover_color(self, color: str = "#aa3366") -> str:
        self.loc("popover.color").fill(color)
        return color

    def pick_popover_choice(self, part: str, name: str) -> None:
        """Presses the button `name` of the popover's `weight`, `dash` or `icon` group."""
        self.loc(f"popover.{part}").get_by_role("button", name=name, exact=True).click()

    def popover_choices(self, part: str) -> list[str]:
        """The names of the buttons a `weight`, `dash` or `icon` group offers, in order."""
        return SWATCH_BUTTON.findall(self.loc(f"popover.{part}").aria_snapshot())

    def popover_choice(self, part: str) -> str:
        """The name of the pressed button of a `weight`, `dash` or `icon` group, or "" when none is pressed."""
        pressed = self.loc(f"popover.{part}").get_by_role("button", pressed=True)
        return pressed.first.get_attribute("aria-label") or pressed.first.inner_text() if pressed.count() == 1 else ""

    def recent_colors_present(self) -> bool:
        return self.loc("recent_colors").count() > 0

    def recent_colors(self) -> list[str]:
        """The accessible names of the swatch buttons of the first `recent colors` list, in order."""
        return SWATCH_BUTTON.findall(self.loc("recent_colors").first.aria_snapshot())

    def click_swatch(self, color: str) -> None:
        self.loc("recent_colors").first.get_by_role("button", name=color, exact=True).click()

    def set_popover_label(self, label: str) -> None:
        box = self.loc("popover.label")
        box.fill(label)
        box.press("Enter")

    def fill_popover_label_uncommitted(self, label: str) -> None:
        self.loc("popover.label").fill(label)

    def type_popover_label(self, text: str) -> None:
        self.loc("popover.label").press_sequentially(text)

    def compose_enter_in_popover_label(self) -> None:
        self.loc("popover.label").evaluate(
            """(field) => {
              field.dispatchEvent(new CompositionEvent('compositionstart', {bubbles: true}));
              field.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', isComposing: true, bubbles: true, cancelable: true}));
              field.dispatchEvent(new CompositionEvent('compositionend', {bubbles: true}));
            }"""
        )

    def popover_label_value(self) -> str:
        return self.loc("popover.label").input_value()

    def popover_label_metrics(self) -> JSON:
        return self.loc("popover.label").evaluate(
            """(field) => {
              const rect = field.getBoundingClientRect();
              return {height: rect.height, scrollHeight: field.scrollHeight, clientHeight: field.clientHeight};
            }"""
        )

    def popover_options(self, key: str) -> list[str]:
        """The names a `select` or custom combobox of the popover offers, in order."""
        control = self.loc(key)
        if control.evaluate("(element) => element.tagName") == "SELECT":
            return control.evaluate("(element) => [...element.options].map((option) => option.value)")
        control.click()
        names = [text.strip() for text in self.page.get_by_role("option").all_inner_texts()]
        control.click()
        return names

    def popover_title(self) -> str | None:
        """The popover's one heading, whitespace normalized and casefolded, or None when it has none shown."""
        heading = self.loc("popover.title")
        if heading.count() != 1 or not heading.is_visible():
            return None
        return " ".join(heading.inner_text().split()).casefold()

    def popover_layers(self) -> list[str]:
        """The texts of the popover's visible layer lines ([UI-85]), whitespace normalized and casefolded."""
        lines = self.loc("popover.layer")
        return [" ".join(line.inner_text().split()).casefold() for line in lines.all() if line.is_visible()]

    def popover_layer_tooltips(self) -> list[str | None]:
        """The tooltips of the popover's visible layer lines ([UI-85c])."""
        lines = self.loc("popover.layer")
        return [line.get_attribute("title") for line in lines.all() if line.is_visible()]

    def popover_visible(self) -> bool:
        return self.loc("popover").is_visible()

    def popover_parts_shown(self) -> list[str]:
        """The popover's controls a member can see, by part name, in POPOVER_PARTS order."""
        return [part for part in POPOVER_PARTS if self.loc(f"popover.{part}").is_visible()]

    def popover_value(self, part: str) -> str:
        if part in CHOICE_PARTS:
            return self.popover_choice(part)
        if part in CHECKBOX_PARTS:
            checkbox = self.loc(f"popover.{part}")
            if checkbox.count() == 0:
                return "absent"
            return "on" if checkbox.is_checked() else "off"
        return self.loc(f"popover.{part}").input_value()

    def popover_front(self) -> None:
        self.loc("popover.front").click()

    def popover_back(self) -> None:
        self.loc("popover.back").click()

    def popover_delete(self) -> None:
        self.loc("popover.delete").click()

    def set_popover_decoration(self, decoration: str, on: bool) -> None:
        """Ticks or unticks the popover's `double` or `crossed` checkbox ([UI-79])."""
        checkbox = self.loc(f"popover.{decoration}")
        expect_eventually(checkbox.is_visible, ECHO_SECONDS, f"UI-79: the popover offering a {decoration!r} checkbox")
        checkbox.set_checked(on)

    def set_popover_wrap(self, on: bool) -> None:
        checkbox = self.loc("popover.wrap")
        expect_eventually(checkbox.is_visible, ECHO_SECONDS, "UI-41: the popover of one selected note offering a `wrap` checkbox")
        checkbox.set_checked(on)

    def unconfirmed(self) -> tuple[bool, JSON | None]:
        """Whether `window.__vtt` exposes `unconfirmed` ([UI-13]), and its value as `{count, changed, deleting}`."""
        return self.nullable_seam("unconfirmed")

    def unconfirmed_samples(self, since_mark: bool = True) -> list[JSON]:
        """What the page showed as unconfirmed, sampled each frame whenever it showed anything, with the probe's `at` time."""
        samples = self._eval("() => window.__probe.unconfirmedSamples")
        return [sample for sample in samples if not since_mark or sample["at"] >= self._unconfirmed_mark]

    def unconfirmed_chip_text(self) -> str | None:
        """The visible text of the top bar's unconfirmed chip, or None when no chip shows."""
        chip = self.loc("unconfirmed_chip")
        if chip.count() == 0 or not chip.first.is_visible():
            return None
        return " ".join(chip.first.inner_text().split())

    def disconnected_banner_visible(self) -> bool:
        return self.loc("disconnected_banner").is_visible()

    def resyncing_visible(self) -> bool:
        return self.loc("resyncing_indicator").is_visible()

    def disconnected_banner_text(self) -> str:
        return self.loc("disconnected_banner").inner_text() if self.disconnected_banner_visible() else ""

    def resyncing_text(self) -> str:
        return self.loc("resyncing_indicator").inner_text() if self.resyncing_visible() else ""

    def notice_messages(self) -> list[str]:
        """The text of each shown transient notice; an entry without a `message` is read as its own text."""
        return [str(n.get("message", "")) if isinstance(n, dict) else str(n) for n in self.notices()]

    def rejoin_overlay_visible(self) -> bool:
        return self.loc("rejoin_overlay").is_visible()

    def submit_join(self, obol: str) -> None:
        self.loc("join.obol").fill(obol)
        self.loc("join.enter").click()

    def submit_landing_join(self, obol: str) -> None:
        self.loc("join.obol").fill(obol)
        self.loc("landing.join").click()

    @property
    def path(self) -> str:
        """The tab's current path. `page.url` only moves when Playwright dispatches events, so yield to it first."""
        self.page.wait_for_timeout(1)
        return urlsplit(self.page.url).path

    def landing_shown(self) -> bool:
        return self.path == "/" and self.loc("landing.create").is_visible()

    def board_shown(self) -> bool:
        """The board shell is up: its canvas is visible and no join form is."""
        return self.loc("canvas").is_visible() and not self.loc("join.obol").is_visible()

    def name_prompt_visible(self) -> bool:
        return self.loc("name_prompt").is_visible()

    def answer_name_prompt(self, name: str) -> None:
        self.loc("name_prompt.name").fill(name)
        self.loc("name_prompt.name").press("Enter")

    def name_prompt_text(self) -> str:
        return self.loc("name_prompt.name").input_value()

    def name_prompt_refusal_visible(self) -> bool:
        return self.loc("name_prompt.refusal").is_visible()

    def dismiss_name_prompt(self) -> None:
        self.loc("name_prompt.name").press("Escape")

    def rename_on_board(self, name: str) -> None:
        self.loc("rename").click()
        self.answer_name_prompt(name)

    def join_failure_visible(self) -> bool:
        return self.loc("join.failure").is_visible()

    def create_chamber_from_landing(self) -> None:
        """Press "Open a New Chamber", first marking the document so landing and reload checks can tell whether the page was replaced."""
        self.page.evaluate("() => { window.__landingMark = true; window.__documentMark = true; }")
        self.loc("landing.create").click()

    def stayed_on_landing(self) -> bool:
        return self.path == "/" and bool(self.page.evaluate("() => window.__landingMark === true"))

    def danake_step_shown(self) -> bool:
        return self.loc("landing.danake_step").is_visible() and self.loc("landing.danake").is_visible() and self.loc("landing.open").is_visible()

    def landing_choice_shown(self) -> bool:
        return self.loc("landing.create").is_visible() and self.loc("join.obol").is_visible()

    def danake_field_present(self) -> bool:
        return self.loc("landing.danake").count() > 0 and self.loc("landing.danake").is_visible()

    def pay_danake(self, danake: str) -> None:
        self.loc("landing.danake").fill(danake)
        self.loc("landing.open").click()

    def leave_danake_step(self, by_escape: bool) -> None:
        if by_escape:
            self.loc("landing.danake").press("Escape")
        else:
            self.loc("landing.back").click()

    def has_focus(self, key: str) -> bool:
        locator = self.loc(key)
        return locator.count() == 1 and bool(locator.evaluate("(el) => el === document.activeElement"))

    def landing_alert_text(self) -> str:
        alert = self.loc("landing.alert")
        return alert.inner_text().strip() if alert.count() and alert.is_visible() else ""

    def created_chamber_id(self) -> str:
        href = self.loc("landing.chamber_link").get_attribute("href") or ""
        return href.rsplit("/", 1)[-1]

    def obol_text(self) -> str:
        return self.loc("landing.obol").inner_text()

    def obol_warning_visible(self) -> bool:
        return self.loc("landing.obol_warning").is_visible()

    def _source_link_indices(self) -> list[int]:
        """Positions among the page's links of the visible ones leading off this server ([UI-87])."""
        return self.loc("links").evaluate_all(
            """links => links
                .map((link, index) => ({link, index}))
                .filter(({link}) => new URL(link.href, location.href).origin !== location.origin && link.checkVisibility())
                .map(({index}) => index)"""
        )

    def source_links(self) -> list[tuple[str, str]]:
        """Each visible link leading off this server, as its target and its text."""
        links = self.loc("links")
        return [(links.nth(i).get_attribute("href") or "", links.nth(i).inner_text().strip()) for i in self._source_link_indices()]

    def follow_source_link(self) -> Page:
        """Click the one link leading off this server, with every off-server request stubbed; returns the tab it opened."""
        indices = self._source_link_indices()
        assert len(indices) == 1, f"expected one source link, found {self.source_links()}"
        origin = self.vtt.server.base
        self.context.route(lambda url: not url.startswith(origin), lambda route: route.fulfill(status=200, content_type="text/html", body="<title>stub</title>"))

        try:
            with self.context.expect_page(timeout=5000) as opened:
                self.loc("links").nth(indices[0]).click()
        except PlaywrightError as error:
            raise AssertionError(f"following the source link opened no new tab; this tab is at {self.page.url}") from error

        tab = opened.value
        tab.wait_for_load_state()
        return tab

    def post_from_sibling_site(self, op: JSON) -> int:
        """Open a page in this member's browser on another port of the server's host, the same site under another
        origin, and have it post `op` to this chamber as a cross-origin form could: `no-cors`, with the browser's
        cookies, declared as plain text. Returns the status the server answered, which the page itself cannot read."""
        host = urlsplit(self.vtt.server.base).hostname
        assert host is not None, f"the server base {self.vtt.server.base} names no host"
        ops_url = f"{self.vtt.server.base}{self.vtt.current_chamber.path}/ops"

        sibling = ThreadingHTTPServer((host, 0), _SiblingPage)
        threading.Thread(target=sibling.serve_forever, daemon=True).start()
        try:
            tab = self.context.new_page()
            try:
                tab.goto(f"http://{host}:{sibling.server_port}/")
                with tab.expect_response(ops_url, timeout=ACTION_TIMEOUT_MS) as answered:
                    tab.evaluate(_SIBLING_POST, [ops_url, json.dumps(op)])
                return answered.value.status
            finally:
                tab.close()
        finally:
            sibling.shutdown()
            sibling.server_close()

    def privacy_label_shown(self) -> bool:
        disclosure = self.loc("privacy")
        return disclosure.count() == 1 and disclosure.get_by_text(PRIVACY_LABEL, exact=True).is_visible()

    def privacy_guarantees(self) -> list[str]:
        """The lines of text the privacy disclosure shows besides its label: none while it is folded ([UI-90])."""
        disclosure = self.loc("privacy")
        assert disclosure.count() == 1, f"the page shows {disclosure.count()} privacy disclosures, not one"
        return disclosure.evaluate(
            """(disclosure, label) => [...disclosure.children]
                .filter((child) => child.textContent.trim() !== label && child.checkVisibility())
                .flatMap((child) => child.innerText.split("\\n"))
                .map((line) => line.replace(/\\s+/g, " ").trim())
                .filter((line) => line !== "")""",
            PRIVACY_LABEL,
        )

    def toggle_privacy(self) -> None:
        self.loc("privacy").get_by_text(PRIVACY_LABEL, exact=True).click()

    def mark_document(self) -> None:
        """Mark the document, so `document_marked` can tell whether the page was replaced since."""
        self.page.evaluate("() => { window.__documentMark = true; }")

    def document_marked(self) -> bool:
        return bool(self.page.evaluate("() => window.__documentMark === true"))

    def copy_obol(self) -> None:
        self.loc("landing.copy_obol").click()

    def clipboard_text(self) -> str:
        return self.page.evaluate("navigator.clipboard.readText()")

    def overwrite_clipboard(self, text: str) -> None:
        self.page.evaluate("(text) => navigator.clipboard.writeText(text)", text)

    def paste_text(self, text: str, into: str | None = None, *, replacing: bool = False) -> None:
        """Put `text` on the system clipboard and press Ctrl+V, as a member pastes: into the focused field, or into the
        field `into` names, after what it holds or over all of it."""
        self.overwrite_clipboard(text)
        if into is not None:
            self.loc(into).focus()
            self.press_key("Control+A" if replacing else "Control+End")
        self.press_key("Control+V")

    def copy_button_label(self) -> str:
        return self.loc("landing.copy_obol").inner_text().strip()

    def refuse_clipboard_writes(self) -> None:
        self.page.evaluate("""() => {
          navigator.clipboard.writeText = () => Promise.reject(new DOMException("refused", "NotAllowedError"));
        }""")

    def injected_markup_ran(self) -> bool:
        self.barrier()
        return bool(self._eval("() => window.pwned !== undefined || document.querySelector('img[src=\"x\"]') !== null"))
