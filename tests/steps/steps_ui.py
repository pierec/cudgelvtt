"""Step definitions: ui, and the single `@ui` scenarios of cham, mem, ops and pres."""

import html
import math
import re
import time
from collections.abc import Callable
from typing import Any
from urllib.parse import urljoin, urlsplit

import pytest
from pytest_bdd import given, then, when

from steps import curves
from steps import images
from steps import objects as objs
from steps.chamber import VIEWPORT, Chamber
from steps.harness import ECHO_TOLERANCE, TOLERANCE, approx, binary_version, expect_eventually
from steps.members import ChamberAccess
from steps.rx import CAST, CHARACTERS, CLICKED, ENUM, INT, NAMES, NUM, OBJECT_WORD, POINT, QUOTED, SIZE, VERTICES, WHO, S, Fragment, parse_points, rx, split_names
from steps.steps_common import DRAG_INTERMEDIATE, END_WORD, LOST_SOUL, RECEIVE_SECONDS, decorations_of, expect_applied, expect_line_end, is_attached_to, is_free, label_offset_of, object_fields, points_match, post_by_another_member, sole_page
from steps.vtt import VISITOR, Vtt

JSON = dict[str, Any]
Point = tuple[float, float]
STROKE_INTERMEDIATE = 6

FULL_ZOOM = 1.0
ZOOM_TOLERANCE = 1e-6
CENTRE_TOLERANCE = 0.01
ZOOM_BUTTON = ENUM("name", "zoom +", "zoom -")
ZOOM_VALUE = Fragment(r"(?P<zoom>-?\d+(?:\.\d+)?%?)", {"zoom": lambda text: 1.0 if text == "100%" else float(text)})
HANDLE_TOLERANCE = 0.5
SQUARE = 10.0
OBOL = re.compile(r"\b[2-9A-HJKMNP-Z]{8}-[2-9A-HJKMNP-Z]{9}\b")
GENERATED_CHAMBER_NAME = re.compile(r"The \S+( \S+)+")
CHAMBER_TITLE = re.compile(r'<h1 class="chamber-title">(.*?)</h1>', re.DOTALL)
# A path the server serves nothing at, so a browser there is shown the 404 error page ([UI-94]).
MISSING_PAGE = "/nowhere"
TOOLS = ("pan", "select", "room", "hex", "frame", "poi", "note", "line", "beckon", "ruler")
TOOL_KEY_CODES = ("1", "2", "3", "4", "Q", "W", "E", "R", "A", "Z")
SNAP_KEY = "X"
BOARD_KEY_CODES = (*TOOL_KEY_CODES, SNAP_KEY)
TOOL_NAMES = Fragment(r"(?P<names>[A-Za-z]+(?:, [A-Za-z]+)*)")
REPEATED_KEY_DOWNS = 4
TOOL = OBJECT_WORD("tool", *TOOLS)
KIND = OBJECT_WORD("kind", "room", "poi", "note")
ARTICLE = ENUM("article", "a", "an")
SNAP_PRESSED = ENUM("pressed", "pressed", "unpressed")
NULLABLE_SEAM_MEMBERS = ("drawing", "sizeReadout")
SEAM_MEMBER = ENUM("member", "model", "renderList", "worldToScreen", "notices", "undoDepth", "redoDepth", "selection", "tool", "view", "snapping", "beckons", *NULLABLE_SEAM_MEMBERS)
PAN_METHODS = {"space-drag": "space-drag", "a middle-drag": "middle-drag", "a right-drag": "right-drag"}
WRONG_OBOL = "WRONG0000"
TYPED_OBOL = "K7MPQ2RX-9ZDHT4WNB"
NOT_THE_OBOL = "not the obol"
OTHER_CHAMBER_NAME = "Elsewhere"
QUIET_SECONDS = 0.5
POINTS = VERTICES("points")
BOX_TOOL = OBJECT_WORD("tool", "room", "poi", "frame")
DRAWING_TOOL = OBJECT_WORD("tool", "room", "hex", "poi", "frame")
BOX_TOOL_KIND = OBJECT_WORD("kind", "room", "poi")
COLOR = ENUM("color", *images.COLORS)
PIXEL_TOLERANCE = 24
PIXEL_CONTRAST = 8
QUOTED_LIST = Fragment(r'(?P<names>"[^"]*"(?:, "[^"]*")*)', {"names": lambda text: re.findall(r'"([^"]*)"', text)})
NOTICE_KIND = r"a (?:refusal|join notice|leave notice|rename notice|beckon notice|playful notice)"
NOTICE_KINDS = Fragment(
    rf"(?P<kinds>{NOTICE_KIND}(?:, {NOTICE_KIND})*(?:,? and {NOTICE_KIND})?)",
    {"kinds": lambda text: re.findall(r"a (refusal|\w+ notice)", text)},
)


@pytest.fixture
def ui_memo() -> JSON:
    """Values a `When` or `Given` records for a later `Then` of the same scenario."""
    return {}


def page_of(vtt: Vtt, who: str) -> Chamber:
    return vtt.chamber_page(who)


def expect_model(page: Chamber, nick_id: str, check: Callable[[JSON], bool], what: str) -> None:
    expect_eventually(lambda: (lambda found: found is not None and check(found))(page.model_object(nick_id)), RECEIVE_SECONDS, what)


def model_has(page: Chamber, kind: str, at: Point | None = None, size: tuple[float, float] | None = None) -> bool:
    for obj in page.model_objects().values():
        if obj["kind"] != kind:
            continue
        if at is not None and not (approx(obj["x"], at[0], ECHO_TOLERANCE) and approx(obj["y"], at[1], ECHO_TOLERANCE)):
            continue
        if size is not None and not (approx(obj["w"], size[0], ECHO_TOLERANCE) and approx(obj["h"], size[1], ECHO_TOLERANCE)):
            continue
        return True
    return False


def expect_model_has(vtt: Vtt, who: str, kind: str, at: Point | None = None, size: tuple[float, float] | None = None) -> None:
    page = page_of(vtt, who)
    expect_eventually(lambda: model_has(page, kind, at, size), RECEIVE_SECONDS, f"{who}'s model containing a {kind} at {at} sized {size}")


def drawn_label(page: Chamber, object_id: str) -> JSON:
    label = page.render_label(object_id)
    assert isinstance(label, dict) and "text" in label, f"UI contract: the render list entry of {object_id} must carry a label {{text, x, y}}, found {label!r}"
    return label


def drawn_icon(page: Chamber, object_id: str) -> JSON:
    """The drawn icon `{shape, x, y, size}` of a POI's render list entry ([UI-13])."""
    icon = page.render_entry(object_id).get("icon")
    assert isinstance(icon, dict) and {"shape", "x", "y", "size"} <= icon.keys(), f"UI contract: the render list entry of {object_id} must carry an icon {{shape, x, y, size}}, found {icon!r}"
    return icon


def screen_width(page: Chamber, icon: JSON) -> float:
    left = page.world_to_screen((icon["x"] - icon["size"] / 2, icon["y"]))
    right = page.world_to_screen((icon["x"] + icon["size"] / 2, icon["y"]))
    return right[0] - left[0]
def drawn_label_lines(page: Chamber, object_id: str) -> tuple[JSON, list[JSON]]:
    label = drawn_label(page, object_id)
    lines = label.get("lines")
    assert isinstance(lines, list), f"UI-13: the drawn label lacks its per-line layout: {label!r}"
    for field in ("size", "width", "height"):
        assert isinstance(label.get(field), (int, float)), f"UI-13: the drawn label lacks numeric {field}: {label!r}"
    for line in lines:
        assert all(isinstance(line.get(field), (int, float)) for field in ("x", "y", "size", "width")), f"UI-13: malformed drawn label line: {line!r}"
    return label, lines


def expect_label_line(vtt: Vtt, nick: str, text: str) -> tuple[JSON, JSON]:
    page = sole_page(vtt)
    label, lines = drawn_label_lines(page, vtt.objects.id_of(nick))
    matches = [line for line in lines if line.get("text") == text]
    assert len(matches) == 1, f"{nick!r} draws label lines {[line.get('text') for line in lines]!r}, expected one {text!r}"
    return label, matches[0]


@then(rx("{nick} draws the level {level} label heading {text}", nick=QUOTED("nick"), level=INT("level"), text=QUOTED("text")))
def _(vtt: Vtt, nick: str, level: int, text: str):
    label, line = expect_label_line(vtt, nick, text)
    assert line.get("heading") is True and line.get("level") == level, f"{nick!r} heading line is {line!r}, expected level {level}"
    assert line.get("bold") == [[0, len(text)]], f"{nick!r} heading is not wholly bold: {line!r}"
    assert line["size"] > label["size"], f"{nick!r} heading size {line['size']} is not larger than body size {label['size']}"


@then(rx("{nick} keeps label heading sizes in note order", nick=QUOTED("nick")))
def _(vtt: Vtt, nick: str):
    page = sole_page(vtt)
    label, lines = drawn_label_lines(page, vtt.objects.id_of(nick))
    headings = {line.get("level"): line for line in lines if line.get("heading") is True}
    body = next(line for line in lines if not line.get("heading"))
    assert set(headings) == {1, 2}, f"{nick!r} lacks both heading levels: {lines!r}"
    assert headings[1]["size"] > headings[2]["size"] > body["size"], f"{nick!r} heading sizes are out of order: {lines!r}"
    assert body["size"] == label["size"], f"{nick!r} body size {body['size']} differs from label size {label['size']}"


@then(rx("{nick} draws the label line {text}", nick=QUOTED("nick"), text=QUOTED("text")))
def _(vtt: Vtt, nick: str, text: str):
    expect_label_line(vtt, nick, text)


@then(rx("{nick} draws the label line {text} with {bold} bold", nick=QUOTED("nick"), text=QUOTED("text"), bold=QUOTED("bold")))
def _(vtt: Vtt, nick: str, text: str, bold: str):
    _, line = expect_label_line(vtt, nick, text)
    start = text.index(bold)
    expected = [start, start + len(bold)]
    assert expected in line.get("bold", []), f"{nick!r} has bold ranges {line.get('bold')!r}, expected {expected} in {line!r}"


@then(rx("{nick} draws the label block:", nick=QUOTED("nick")))
def _(vtt: Vtt, nick: str, docstring: str):
    page = sole_page(vtt)
    label, lines = drawn_label_lines(page, vtt.objects.id_of(nick))
    expected = docstring.strip("\n")
    assert label["text"] == expected, f"{nick!r} draws label text {label['text']!r}, expected {expected!r}"
    assert [line.get("text") for line in lines] == expected.split("\n"), f"{nick!r} draws label lines {lines!r}, expected {expected!r}"
    assert all(approx(line["x"], label["x"]) for line in lines), f"{nick!r} label lines are not centered in their block: {lines!r}"


@then(rx("{nick} renders exactly {count} label line{s}", nick=QUOTED("nick"), count=INT("count"), s=S()))
def _(vtt: Vtt, nick: str, count: int):
    page = sole_page(vtt)
    _, lines = drawn_label_lines(page, vtt.objects.id_of(nick))
    assert len(lines) == count, f"{nick!r} renders {len(lines)} label lines, expected {count}: {lines!r}"


@then(rx("the rule of {nick} spans its widest label line", nick=QUOTED("nick")))
def _(vtt: Vtt, nick: str):
    page = sole_page(vtt)
    label, lines = drawn_label_lines(page, vtt.objects.id_of(nick))
    rules = [line for line in lines if line.get("rule") is True]
    assert len(rules) == 1, f"{nick!r} has {len(rules)} label rules, expected one: {lines!r}"
    widest = max(line["width"] for line in lines if not line.get("rule"))
    assert approx(rules[0]["width"], widest), f"{nick!r} rule width {rules[0]['width']} does not span widest text width {widest}"
    assert approx(label["width"], widest), f"{nick!r} block width {label['width']} is not its widest text width {widest}"


@then(rx("{who}'s render list centers the label block of {nick} at {at}", who=WHO(), nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    page = page_of(vtt, who)
    label, _ = drawn_label_lines(page, vtt.objects.id_of(nick))
    assert approx(label["x"], x) and approx(label["y"], y), f"{nick!r} label block is at ({label['x']}, {label['y']}), expected ({x}, {y})"


@then(rx("{who}'s render list hangs the label block of {nick} below its box", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of(nick)
    label, _ = drawn_label_lines(page, object_id)
    center_x, _ = page.render_center(object_id)
    bottom = max(y for _, y in page.render_corners(object_id))
    expected_top = bottom + label["size"] * 0.8 - label["size"] / 2
    actual_top = label["y"] - label["height"] / 2
    assert approx(label["x"], center_x), f"{nick!r} label block x {label['x']} is not centered on {center_x}"
    assert approx(actual_top, expected_top), f"{nick!r} label block top {actual_top} is not the single-line top {expected_top}: {label!r}"


@when(rx("{who} drags the later label line of {nick} by {delta}", who=WHO(), nick=QUOTED("nick"), delta=POINT("dx", "dy")))
def _(vtt: Vtt, who: str, nick: str, dx: float, dy: float):
    page = page_of(vtt, who)
    _, lines = drawn_label_lines(page, vtt.objects.id_of(nick))
    assert len(lines) > 1, f"{nick!r} has no later label line to drag: {lines!r}"
    start = (float(lines[-1]["x"]), float(lines[-1]["y"]))
    page.drag(start, (start[0] + dx, start[1] + dy), intermediate=DRAG_INTERMEDIATE)


@then(rx("{nick} has label source in {who}'s model:", nick=QUOTED("nick"), who=WHO()))
def _(vtt: Vtt, nick: str, who: str, docstring: str):
    expected = docstring.strip("\n")
    expect_model(page_of(vtt, who), vtt.objects.id_of(nick), lambda obj: obj["props"].get("label") == expected, f"{nick!r} with raw label source {expected!r} in {who}'s model")


@when(rx("{who} fills label {text} in the popover without committing", who=WHO(), text=QUOTED("text")))
@given(rx("{who} filled label {text} in the popover without committing", who=WHO(), text=QUOTED("text")))
def _(vtt: Vtt, who: str, text: str):
    page_of(vtt, who).fill_popover_label_uncommitted(text)


@when(rx("{who} fills the label field with:", who=WHO()))
def _(vtt: Vtt, who: str, docstring: str):
    page_of(vtt, who).fill_popover_label_uncommitted(docstring.strip("\n"))


@when(rx("{who} types {text} in the label field", who=WHO(), text=QUOTED("text")))
def _(vtt: Vtt, who: str, text: str):
    page_of(vtt, who).type_popover_label(text)


@when(rx("{who} composes Enter in the label field", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).compose_enter_in_popover_label()
    page_of(vtt, who).settle()


@then(rx("the label field shows:"))
def _(vtt: Vtt, docstring: str):
    expected = docstring.strip("\n")
    actual = sole_page(vtt).popover_label_value()
    assert actual == expected, f"the label field shows {actual!r}, expected raw source {expected!r}"


@when(rx("{who} pastes the characters {characters}", who=WHO(), characters=CHARACTERS))
def _(vtt: Vtt, who: str, characters: str):
    page_of(vtt, who).paste_text(characters)


@when(rx("{who} pastes the characters {characters} into the label field", who=WHO(), characters=CHARACTERS))
def _(vtt: Vtt, who: str, characters: str):
    page_of(vtt, who).paste_text(characters, "popover.label")


@when(rx("{who} pastes the characters {characters} into the chamber name field", who=WHO(), characters=CHARACTERS))
def _(vtt: Vtt, who: str, characters: str):
    page_of(vtt, who).paste_text(characters, "chamber_name", replacing=True)


@when(rx("the visitor pastes the characters {characters} into the name prompt", characters=CHARACTERS))
def _(vtt: Vtt, characters: str):
    page = vtt.chamber_page(VISITOR)
    expect_eventually(page.name_prompt_visible, RECEIVE_SECONDS, "the name prompt appearing")
    page.paste_text(characters, "name_prompt.name", replacing=True)


@then(rx("the name prompt field holds {text}", text=QUOTED("text")))
def _(vtt: Vtt, text: str):
    page = vtt.chamber_page(VISITOR)
    expect_eventually(lambda: page.name_prompt_text() == text, RECEIVE_SECONDS, f"the name prompt field holding {text!r}; it holds {page.name_prompt_text()!r}")


@then(rx("{nick} has text of the characters {characters} in {who}'s model", nick=QUOTED("nick"), characters=CHARACTERS, who=WHO()))
def _(vtt: Vtt, nick: str, characters: str, who: str):
    page, object_id = page_of(vtt, who), vtt.objects.id_of(nick)
    expect_eventually(lambda: (page.model_object(object_id) or {}).get("props", {}).get("text") == characters, RECEIVE_SECONDS, f"{nick!r} with text {characters!r} in {who}'s model")


@given("the label field height is noted")
def _(vtt: Vtt, ui_memo: JSON):
    ui_memo["label_field_height"] = sole_page(vtt).popover_label_metrics()["height"]


@then("the label field grows to fit its source")
def _(vtt: Vtt, ui_memo: JSON):
    before = ui_memo["label_field_height"]
    metrics = sole_page(vtt).popover_label_metrics()
    assert metrics["height"] > before + 1, f"the label field height stayed {metrics['height']}, was {before}"
    assert metrics["scrollHeight"] <= metrics["clientHeight"] + 1, f"the grown label field still scrolls: {metrics!r}"


@when(rx("{who} selects the {tool} tool", who=WHO(), tool=TOOL))
def _(vtt: Vtt, who: str, tool: str):
    page_of(vtt, who).select_tool(tool)


@then(rx("the {tool} tool is active", tool=TOOL))
def _(vtt: Vtt, tool: str):
    page = sole_page(vtt)
    expect_eventually(lambda: page.tool() == tool, RECEIVE_SECONDS, f"the {tool} tool becoming active")


@when(rx("{who} scrolls the wheel over the canvas", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).wheel_over_canvas()


@given(rx("{who} zoomed the view", who=WHO()))
@when(rx("{who} zoomed the view", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    page.wheel_over_canvas()
    expect_eventually(lambda: not approx(page.view()["zoom"], FULL_ZOOM, ZOOM_TOLERANCE), RECEIVE_SECONDS, f"{who}'s zoom leaving 100%")


@when(rx("{who} clicks the zoom reset control", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).reset_zoom()


@then("the zoom level changes")
def _(vtt: Vtt):
    page = sole_page(vtt)
    expect_eventually(lambda: not approx(page.view()["zoom"], FULL_ZOOM, ZOOM_TOLERANCE), RECEIVE_SECONDS, "the zoom level leaving 100%")


@then("the zoom level is 100%")
def _(vtt: Vtt):
    page = sole_page(vtt)
    expect_eventually(lambda: approx(page.view()["zoom"], FULL_ZOOM, ZOOM_TOLERANCE), RECEIVE_SECONDS, "the zoom level being 100%")


@given(rx("{who} recorded the world point at the canvas centre", who=WHO()))
def _(vtt: Vtt, ui_memo: JSON, who: str):
    ui_memo["view_center"] = page_of(vtt, who).view_center()


@when(rx("{who} clicks the \"{name}\" button", who=WHO(), name=ZOOM_BUTTON))
def _(vtt: Vtt, who: str, name: str):
    page_of(vtt, who).zoom_with_button(name)


@when(rx("{who} clicks the \"{name}\" button {count} times", who=WHO(), name=ZOOM_BUTTON, count=INT("count")))
def _(vtt: Vtt, who: str, name: str, count: int):
    page_of(vtt, who).zoom_with_button(name, count)


@when(rx("{who} taps the \"{name}\" button", who=WHO(), name=ZOOM_BUTTON))
def _(vtt: Vtt, who: str, name: str):
    page_of(vtt, who).tap_zoom_button(name)


@then(rx("{who}'s zoom is {zoom}", who=WHO(), zoom=ZOOM_VALUE))
def _(vtt: Vtt, who: str, zoom: float):
    page = page_of(vtt, who)
    expect_eventually(lambda: approx(page.view()["zoom"], zoom, ZOOM_TOLERANCE), RECEIVE_SECONDS, f"{who}'s zoom being {zoom}")


@then(rx("the world point at {who}'s canvas centre is unchanged", who=WHO()))
def _(vtt: Vtt, ui_memo: JSON, who: str):
    page = page_of(vtt, who)
    before = ui_memo["view_center"]

    def held() -> bool:
        now = page.view_center()
        return all(approx(now[axis], before[axis], CENTRE_TOLERANCE) for axis in (0, 1))

    expect_eventually(held, RECEIVE_SECONDS, f"the world point at {who}'s canvas centre staying at {before}")


@then(rx("{who}'s zoom group lies in the lower-left corner of the canvas", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    expect_eventually(page.zoom_group_in_lower_left, RECEIVE_SECONDS, f"{who}'s zoom group lying over the lower-left corner of the canvas")


@then(rx("{who}'s zoom group reads from top to bottom {names}", who=WHO(), names=QUOTED_LIST))
def _(vtt: Vtt, who: str, names: list[str]):
    page = page_of(vtt, who)

    def stacked() -> bool:
        parts = page.zoom_group_parts()
        shown = [part["name"] for part in parts]
        assert shown == names, f"{who}'s zoom group reads {shown} from top to bottom, expected {names}"
        overlaps = [(a["name"], b["name"]) for a, b in zip(parts, parts[1:]) if b["top"] < a["bottom"] - 0.5]
        assert overlaps == [], f"{who}'s zoom group parts are not stacked vertically: {overlaps}"
        return True

    expect_eventually(stacked, RECEIVE_SECONDS, f"{who}'s zoom group reading {names} from top to bottom")


@then(rx("{who}'s zoom readout reads {text}", who=WHO(), text=QUOTED("text")))
def _(vtt: Vtt, who: str, text: str):
    page = page_of(vtt, who)
    expect_eventually(lambda: page.zoom_readout() == text, RECEIVE_SECONDS, f"{who}'s zoom readout reading {text!r}")


@then(rx("{who}'s zoom readout shows her zoom as a whole percentage", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)

    def follows() -> bool:
        zoom = float(page.view()["zoom"])
        expected = f"{math.floor(zoom * 100 + 0.5)}%"
        shown = page.zoom_readout()
        assert not approx(zoom, FULL_ZOOM, ZOOM_TOLERANCE), f"{who}'s zoom is still 100%"
        assert shown == expected, f"{who}'s zoom readout reads {shown!r} at zoom {zoom}, expected {expected!r}"
        return True

    expect_eventually(follows, RECEIVE_SECONDS, f"{who}'s zoom readout showing her zoom")


@then(rx("every control of {who}'s zoom group is fully visible", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)

    def all_visible() -> bool:
        hidden = page.zoom_group_controls_not_fully_visible()
        assert hidden == [], f"{who}'s zoom group controls clipped or covered: {hidden}"
        return True

    expect_eventually(all_visible, RECEIVE_SECONDS, f"every control of {who}'s zoom group fully visible")


@when(rx("{who} pans the view using {method}", who=WHO(), method=ENUM("method", *PAN_METHODS)))
def _(vtt: Vtt, ui_memo: JSON, who: str, method: str):
    page = page_of(vtt, who)
    ui_memo["origin"] = (page.view()["x"], page.view()["y"])
    page.pan(PAN_METHODS[method])  # type: ignore[arg-type]


@then("the view origin changes")
def _(vtt: Vtt, ui_memo: JSON):
    page = sole_page(vtt)
    before = ui_memo["origin"]

    def moved() -> bool:
        view = page.view()
        return not (approx(view["x"], before[0]) and approx(view["y"], before[1]))

    expect_eventually(moved, RECEIVE_SECONDS, f"the view origin leaving {before}")


@when(rx("{who} drags a box with the {tool} tool from {start} to {end}", who=WHO(), tool=DRAWING_TOOL, start=POINT("sx", "sy"), end=POINT("ex", "ey")))
def _(vtt: Vtt, who: str, tool: str, sx: float, sy: float, ex: float, ey: float):
    page_of(vtt, who).drag_box(tool, (sx, sy), (ex, ey))


@given(rx("{who} dragged a box with the {tool} tool from {start} to {end}", who=WHO(), tool=DRAWING_TOOL, start=POINT("sx", "sy"), end=POINT("ex", "ey")))
def _(vtt: Vtt, who: str, tool: str, sx: float, sy: float, ex: float, ey: float):
    page = page_of(vtt, who)
    page.drag_box(tool, (sx, sy), (ex, ey))
    new_object_of_kind(page, tool)


@when(rx("{who} drags from {start} to {end}", who=WHO(), start=POINT("sx", "sy"), end=POINT("ex", "ey")))
def _(vtt: Vtt, who: str, sx: float, sy: float, ex: float, ey: float):
    page_of(vtt, who).drag((sx, sy), (ex, ey), intermediate=DRAG_INTERMEDIATE)


@when(rx("{who} drags a box with the {tool} tool from {start} to {end}, pressing the {key} key midway", who=WHO(), tool=BOX_TOOL, start=POINT("sx", "sy"), end=POINT("ex", "ey"), key=ENUM("key", SNAP_KEY)))
def _(vtt: Vtt, who: str, tool: str, sx: float, sy: float, ex: float, ey: float, key: str):
    page_of(vtt, who).drag_box_pressing_midway(tool, (sx, sy), (ex, ey), key.lower())


@when(rx("{who} drags a box with the {tool} tool from {start} to {end} holding Shift", who=WHO(), tool=BOX_TOOL, start=POINT("sx", "sy"), end=POINT("ex", "ey")))
def _(vtt: Vtt, who: str, tool: str, sx: float, sy: float, ex: float, ey: float):
    page_of(vtt, who).drag_box(tool, (sx, sy), (ex, ey), shift=True)


@when(rx("{who} shift-clicks {at} with the {tool} tool", who=WHO(), at=POINT(), tool=TOOL))
def _(vtt: Vtt, who: str, x: float, y: float, tool: str):
    page_of(vtt, who).click_with_tool(tool, (x, y), shift=True)


@when(rx("{who} right-clicks the canvas", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    page.watch_context_menus()
    page.right_click_canvas()


@then("the browser's context menu stays closed")
def _(vtt: Vtt):
    prevented = sole_page(vtt).context_menus_prevented()
    assert prevented, "no contextmenu event reached the window"
    assert all(prevented), "the canvas let the browser's context menu open"


@given(rx("{who} selected the {tool} tool", who=WHO(), tool=TOOL))
def _(vtt: Vtt, who: str, tool: str):
    page = page_of(vtt, who)
    page.select_tool(tool)
    expect_eventually(lambda: page.tool() == tool, RECEIVE_SECONDS, f"the {tool} tool becoming active")


@when(rx("{who} presses the {key} key", who=WHO(), key=ENUM("key", *BOARD_KEY_CODES)))
def _(vtt: Vtt, who: str, key: str):
    page_of(vtt, who).press_key(key)


@when(rx("{who} presses Ctrl+{key}", who=WHO(), key=ENUM("key", "Q", SNAP_KEY)))
def _(vtt: Vtt, who: str, key: str):
    page_of(vtt, who).press_key(f"Control+{key.lower()}")


@when(rx("{who} holds the {key} key down until it repeats", who=WHO(), key=ENUM("key", SNAP_KEY, "Esc")))
def _(vtt: Vtt, who: str, key: str):
    page_of(vtt, who).hold_key("Escape" if key == "Esc" else key.lower(), REPEATED_KEY_DOWNS)


@when(rx("{who} holds the Z key down", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).key_down("z")


@when(rx("{who} repeats the held Z key", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).key_down("z")


@when(rx("{who} releases the Z key", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).key_up("z")


@when(rx("{who} presses Shift+Enter", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    page.press_key("Shift+Enter")
    page.settle()


@when(rx("{who} presses Backspace", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).press_key("Backspace")


@then(rx("the {tool} tool button shows the key {key}", tool=TOOL, key=ENUM("key", *TOOL_KEY_CODES)))
def _(vtt: Vtt, tool: str, key: str):
    page = sole_page(vtt)
    if tool == "ruler" and page.loc("tool.ruler").count() != 1:
        raise AssertionError("UI-98 missing feature: the ruler tool button and Z key chip are absent")
    chip, shortcut = page.button_chip(f"tool.{tool}")
    assert chip == key, f"the {tool} tool button shows {chip!r}, expected {key!r}"
    assert shortcut == key, f"the {tool} tool button has aria-keyshortcuts {shortcut!r}, expected {key!r}"


@given(rx("a note {nick} at {at} sized {size} with {n} lines of text", nick=QUOTED("nick"), at=POINT(), size=SIZE(), n=INT("n")))
def _(vtt: Vtt, nick: str, x: float, y: float, w: float, h: float, n: int):
    text = "\n".join(f"line {index}" for index in range(1, n + 1))
    vtt.seed(nick, objs.note(**object_fields(vtt, x, y, w, h), text=text, wrap=True))


@then(rx("{who}'s model contains {article} {kind} at {at} sized {size}", who=WHO(), article=ARTICLE, kind=KIND, at=POINT(), size=SIZE()))
def _(vtt: Vtt, who: str, kind: str, x: float, y: float, w: float, h: float):
    expect_model_has(vtt, who, kind, (x, y), (w, h))


@given(rx("a note {nick} at {at} sized {size} with text:", nick=QUOTED("nick"), at=POINT(), size=SIZE()))
def _(vtt: Vtt, nick: str, x: float, y: float, w: float, h: float, docstring: str):
    vtt.seed(nick, objs.note(**object_fields(vtt, x, y, w, h), text=docstring.strip("\n"), wrap=True))


@then(rx("a note exists at {at} in {who}'s model", at=POINT(), who=WHO()))
def _(vtt: Vtt, x: float, y: float, who: str):
    expect_model_has(vtt, who, "note", (x, y))


@then(rx("{who}'s model contains a point POI at {at}", who=WHO(), at=POINT()))
def _(vtt: Vtt, who: str, x: float, y: float):
    page = page_of(vtt, who)

    def contains() -> bool:
        return any(obj["kind"] == "poi" and obj["props"].get("shape") == "point" for obj in page.model_objects().values()) and model_has(page, "poi", (x, y), (0, 0))

    expect_eventually(contains, RECEIVE_SECONDS, f"{who}'s model containing a point POI at ({x}, {y})")


@then(rx("{who}'s model contains an image", who=WHO()))
def _(vtt: Vtt, who: str):
    expect_model_has(vtt, who, "image")


@when(rx("{who} types width {width} in the popover", who=WHO(), width=NUM("width")))
@given(rx("{who} typed width {width} in the popover", who=WHO(), width=NUM("width")))
def _(vtt: Vtt, who: str, width: float):
    page_of(vtt, who).set_popover_size("w", width)


@when(rx("{who} types size {size} in the popover", who=WHO(), size=NUM("size")))
def _(vtt: Vtt, who: str, size: float):
    page_of(vtt, who).set_popover_size("size", size)


UNCOMMITTED_FIELD_PARTS = {"width": "w", "height": "h", "size": "size"}


@when(rx("{who} types {field} {value} in the popover without committing", who=WHO(), field=ENUM("field", *UNCOMMITTED_FIELD_PARTS), value=NUM("value")))
@given(rx("{who} typed {field} {value} in the popover without committing", who=WHO(), field=ENUM("field", *UNCOMMITTED_FIELD_PARTS), value=NUM("value")))
def _(vtt: Vtt, who: str, field: str, value: float):
    page_of(vtt, who).fill_popover_field_uncommitted(UNCOMMITTED_FIELD_PARTS[field], f"{value:g}")


@when(rx("{who} types height {height} in the popover", who=WHO(), height=NUM("height")))
@given(rx("{who} typed height {height} in the popover", who=WHO(), height=NUM("height")))
def _(vtt: Vtt, who: str, height: float):
    page_of(vtt, who).set_popover_size("h", height)


@when(rx("{who} picks shape {shape} in the popover", who=WHO(), shape=QUOTED("shape")))
@given(rx("{who} picked shape {shape} in the popover", who=WHO(), shape=QUOTED("shape")))
def _(vtt: Vtt, who: str, shape: str):
    page = page_of(vtt, who)
    page.pick_popover_shape(shape)
    page.settle()


@when(rx("{who} picks a fill color in the popover", who=WHO()))
def _(vtt: Vtt, ui_memo: JSON, who: str):
    ui_memo["color"] = page_of(vtt, who).pick_popover_color()


@when(rx("{who} clicks delete in the popover", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).popover_delete()


@then(rx("{nick} has size {size} in {who}'s model", nick=QUOTED("nick"), size=SIZE(), who=WHO()))
def _(vtt: Vtt, nick: str, w: float, h: float, who: str):
    def sized(obj: JSON) -> bool:
        return approx(obj["w"], w, ECHO_TOLERANCE) and approx(obj["h"], h, ECHO_TOLERANCE)

    expect_model(page_of(vtt, who), vtt.objects.id_of(nick), sized, f"{nick!r} sized {w} by {h} in {who}'s model")


@then(rx("{nick} has shape {shape} in {who}'s model", nick=QUOTED("nick"), shape=QUOTED("shape"), who=WHO()))
def _(vtt: Vtt, nick: str, shape: str, who: str):
    expect_model(page_of(vtt, who), vtt.objects.id_of(nick), lambda obj: obj["props"].get("shape") == shape, f"{nick!r} shaped {shape!r} in {who}'s model")


@then(rx("{nick} has the chosen color in {who}'s model", nick=QUOTED("nick"), who=WHO()))
def _(vtt: Vtt, ui_memo: JSON, nick: str, who: str):
    chosen = ui_memo["color"]
    expect_model(page_of(vtt, who), vtt.objects.id_of(nick), lambda obj: str(obj["props"].get("color", "")).lower() == chosen.lower(), f"{nick!r} colored {chosen} in {who}'s model")


@given(rx("{who} clicked {at} with the {tool} tool", who=WHO(), at=POINT(), tool=TOOL))
def _(vtt: Vtt, who: str, x: float, y: float, tool: str):
    page_of(vtt, who).click_with_tool(tool, (x, y))


@when(rx("{who} clicks {at} with the {tool} tool", who=WHO(), at=POINT(), tool=TOOL))
def _(vtt: Vtt, who: str, x: float, y: float, tool: str):
    page_of(vtt, who).click_with_tool(tool, (x, y))


@then("the note editor is open")
def _(vtt: Vtt):
    page = sole_page(vtt)
    expect_eventually(page.note_editing, RECEIVE_SECONDS, "the note text field taking the focus")


@then("the note editor is closed")
def _(vtt: Vtt):
    page = sole_page(vtt)
    expect_eventually(lambda: not page.note_editing(), RECEIVE_SECONDS, "the note text field giving up the focus")


@then("the note page is open")
def _(vtt: Vtt):
    page = sole_page(vtt)
    expect_eventually(page.note_page_visible, RECEIVE_SECONDS, "the note page opening")


@then("no note page is open")
def _(vtt: Vtt):
    page = sole_page(vtt)
    page.barrier()
    expect_eventually(lambda: not page.note_page_visible(), RECEIVE_SECONDS, "no note page being open")


@then(rx("{who}'s render list includes {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of(nick)
    expect_eventually(lambda: object_id in page.draw_order(), RECEIVE_SECONDS, f"{nick!r} remaining on {who}'s board")


@when(rx("{who} double-clicks {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = page_of(vtt, who)
    page.double_click_object(vtt.objects.id_of(nick))
    expect_eventually(page.note_page_visible, RECEIVE_SECONDS, f"{who}'s note page opening")


@when(rx("{who} opens the pages of {first} and {second}", who=WHO(), first=QUOTED("first"), second=QUOTED("second")))
def _(vtt: Vtt, ui_memo: JSON, who: str, first: str, second: str):
    page = page_of(vtt, who)
    sizes = []

    for nick in (first, second):
        page.double_click_object(vtt.objects.id_of(nick))
        expect_eventually(page.note_page_visible, RECEIVE_SECONDS, f"{who}'s note page opening for {nick!r}")
        box = page.note_page_box()
        assert box is not None, "UI contract: the note page must show a box"
        sizes.append((box["width"], box["height"]))
        page.press_key("Escape")
        expect_eventually(lambda: not page.note_page_visible(), RECEIVE_SECONDS, f"{who}'s note page closing")

    ui_memo["page_sizes"] = sizes


@then("the two note pages have the same size")
def _(vtt: Vtt, ui_memo: JSON):
    sizes = ui_memo["page_sizes"]
    assert len(sizes) == 2 and sizes[0] == sizes[1], f"note page sizes differ: {sizes}"


@given(rx("{who} recorded the note page size", who=WHO()))
@when(rx("{who} recorded the note page size", who=WHO()))
def _(vtt: Vtt, ui_memo: JSON, who: str):
    page = page_of(vtt, who)
    box = page.note_page_box()
    assert box is not None, "UI contract: the note page must show a box"
    ui_memo["page_size"] = (box["width"], box["height"])
    page.press_key("Escape")
    expect_eventually(lambda: not page.note_page_visible(), RECEIVE_SECONDS, f"{who}'s note page closing")


@then("the note page keeps its recorded size")
def _(vtt: Vtt, ui_memo: JSON):
    page = sole_page(vtt)
    expected = ui_memo["page_size"]

    def holds() -> bool:
        box = page.note_page_box()
        return box is not None and approx(box["width"], expected[0], 1) and approx(box["height"], expected[1], 1)

    expect_eventually(holds, RECEIVE_SECONDS, "the note page keeping its recorded size")


@then(rx("the note page is open near {nick}", nick=QUOTED("nick")))
def _(vtt: Vtt, nick: str):
    page = sole_page(vtt)
    object_id = vtt.objects.id_of(nick)
    expect_eventually(lambda: page.note_page_near(object_id), RECEIVE_SECONDS, f"the note page opening near {nick!r}")


@then("the note page lies inside the viewport")
def _(vtt: Vtt):
    page = sole_page(vtt)
    expect_eventually(page.note_page_in_viewport, RECEIVE_SECONDS, "the note page staying inside the viewport")


@then("the note page caret is at the end")
def _(vtt: Vtt):
    page = sole_page(vtt)

    def at_end() -> bool:
        caret = page.note_page_caret()
        return caret is not None and caret == len(page.note_text_shown() or "")

    expect_eventually(at_end, RECEIVE_SECONDS, "the note page caret being at the end of the source")


@then(rx("the note page caret sits after {column} characters of source line {line}", line=INT("line"), column=INT("column")))
def _(vtt: Vtt, line: int, column: int):
    page = sole_page(vtt)
    object_id = page.selection()[0]
    obj = page.model_object(object_id)
    assert obj is not None and obj["kind"] == "note", "UI contract: the selected object must be a note"
    source_lines = str(obj["props"]["text"]).split("\n")
    assert 1 <= line <= len(source_lines), f"the note source has {len(source_lines)} lines, not line {line}"
    assert 0 <= column <= len(source_lines[line - 1]), f"source line {line} has {len(source_lines[line - 1])} characters"
    expected = sum(len(part) + 1 for part in source_lines[: line - 1]) + column

    expect_eventually(lambda: page.note_page_caret() == expected, RECEIVE_SECONDS, f"the caret at source offset {expected}")


@then(rx("the note page caret sits under drawn line {line} after {column} characters", line=INT("line"), column=INT("column")))
def _(vtt: Vtt, line: int, column: int):
    page = sole_page(vtt)
    object_id = page.selection()[0]
    obj = page.model_object(object_id)
    assert obj is not None and obj["kind"] == "note", "UI contract: the selected object must be a note"

    drawn_lines = page.render_entry(object_id).get("lines") or []
    assert 1 <= line <= len(drawn_lines), f"the note has {len(drawn_lines)} drawn lines, not line {line}"
    drawn = str(drawn_lines[line - 1]["text"])
    assert 0 <= column <= len(drawn), f"drawn line {line} has {len(drawn)} characters, not column {column}"

    prefix = "".join(str(part["text"]) for part in drawn_lines[: line - 1]) + drawn[:column]
    source = str(obj["props"]["text"])
    assert source.startswith(prefix), f"drawn prefix {prefix!r} is not the start of the note source {source!r}"

    expect_eventually(lambda: page.note_page_caret() == len(prefix), RECEIVE_SECONDS, f"the caret at source offset {len(prefix)}")


@when(rx("{who} double-clicks the drawn text of {nick} at line {line}, after {column} characters", who=WHO(), nick=QUOTED("nick"), line=INT("line"), column=INT("column")))
def _(vtt: Vtt, who: str, nick: str, line: int, column: int):
    page = page_of(vtt, who)
    page.click_note_text_at(vtt.objects.id_of(nick), line, column)
    expect_eventually(page.note_page_visible, RECEIVE_SECONDS, f"{who}'s note page opening")


@given(rx("{who} double-clicked the drawn text of {nick} at line {line}, after {column} characters", who=WHO(), nick=QUOTED("nick"), line=INT("line"), column=INT("column")))
def _(vtt: Vtt, who: str, nick: str, line: int, column: int):
    page = page_of(vtt, who)
    page.click_note_text_at(vtt.objects.id_of(nick), line, column)
    expect_eventually(page.note_editing, RECEIVE_SECONDS, f"{who}'s note page opening with its field focused")
    page.settle()


@when(rx("{who} double-clicks the {entry} entry of the note page legend", who=WHO(), entry=QUOTED("entry")))
def _(vtt: Vtt, who: str, entry: str):
    page = page_of(vtt, who)
    page.double_click_note_page_legend_entry(entry)
    page.settle()


@then("the note page legend below its text field shows:")
def _(vtt: Vtt, docstring: str):
    page = sole_page(vtt)
    expected = docstring.strip("\n").split("\n")
    expect_eventually(lambda: page.note_page_legend_entries() == expected, RECEIVE_SECONDS, f"the note page legend showing {expected}; it shows {page.note_page_legend_entries()}")
    expect_eventually(page.note_page_legend_below_field, RECEIVE_SECONDS, "the note page legend sitting below the text field, inside the page")


@when(rx("{who} closes the note page", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).close_note_page()


@then("the board has keyboard focus")
def _(vtt: Vtt):
    page = sole_page(vtt)
    expect_eventually(page.board_focused, RECEIVE_SECONDS, "the board taking the keyboard focus")


@when(rx("{who} edits {nick} typing {text}", who=WHO(), nick=QUOTED("nick"), text=QUOTED("text")))
def _(vtt: Vtt, who: str, nick: str, text: str):
    page = page_of(vtt, who)
    page.open_note_for_editing(vtt.objects.id_of(nick))
    page.edit_note_text(text)


@when(rx("{who} finishes editing", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    expect_eventually(page.note_editing, RECEIVE_SECONDS, f"{who}'s note text field having the focus to finish")
    page.press_key("Escape")
    expect_eventually(lambda: not page.note_editing(), RECEIVE_SECONDS, f"{who}'s note text field giving up the focus")
    page.settle()


@when(rx("{who} drags the {handle} handle of {nick} to {to}", who=WHO(), handle=ENUM("handle", "top-left", "top-right", "bottom-right", "bottom-left"), nick=QUOTED("nick"), to=POINT()))
def _(vtt: Vtt, who: str, handle: str, nick: str, x: float, y: float):
    page_of(vtt, who).drag_handle(vtt.objects.id_of(nick), handle, (x, y))


@given(rx("{who} dragged the {handle} handle of {nick} to {to}", who=WHO(), handle=ENUM("handle", "top-left", "top-right", "bottom-right", "bottom-left"), nick=QUOTED("nick"), to=POINT()))
def _(vtt: Vtt, who: str, handle: str, nick: str, x: float, y: float):
    page = page_of(vtt, who)
    before = page.undo_depth()
    page.drag_handle(vtt.objects.id_of(nick), handle, (x, y))
    expect_eventually(lambda: page.undo_depth() == before + 1, RECEIVE_SECONDS, f"{who}'s resize of {nick!r} landing as an undo step")


@then("one upload was sent before exactly 1 op")
def _(vtt: Vtt):
    page = sole_page(vtt)
    expect_eventually(lambda: any(r["kind"] == "op" for r in page.sent_requests()), RECEIVE_SECONDS, "the image add being sent")
    page.barrier()
    requests = [r for r in page.sent_requests() if r["kind"] in ("upload", "op")]
    uploads = [r for r in requests if r["kind"] == "upload"]
    ops = [r for r in requests if r["kind"] == "op"]
    assert len(uploads) == 1 and len(ops) == 1, f"expected 1 upload and 1 op, sent {[r['kind'] for r in requests]}"
    assert uploads[0]["end"] is not None and uploads[0]["end"] <= ops[0]["start"], "the op was sent before the upload finished"


@when(rx("{who} clicks {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page_of(vtt, who).click_object(vtt.objects.id_of(nick))


@when(rx("{who} shift-clicks {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page_of(vtt, who).click_object(vtt.objects.id_of(nick), shift=True)


@when(rx("{who} presses Del", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).delete_selection()


@then(rx("the selection is {names}", names=QUOTED("names")))
def _(vtt: Vtt, names: str):
    page = sole_page(vtt)
    expected = sorted(vtt.objects.id_of(nick) for nick in names.split(", "))
    expect_eventually(lambda: sorted(page.selection()) == expected, RECEIVE_SECONDS, f"the selection being {names}")


@then("snapping is on")
def _(vtt: Vtt):
    page = sole_page(vtt)
    expect_eventually(page.snapping, RECEIVE_SECONDS, "snapping being on")
    page.settle()
    assert page.snapping(), "snapping turned off after settling"


@then("snapping is off")
def _(vtt: Vtt):
    page = sole_page(vtt)
    expect_eventually(lambda: not page.snapping(), RECEIVE_SECONDS, "snapping being off")
    page.settle()
    assert not page.snapping(), "snapping turned back on after settling"


@when(rx("{who} turns snapping off", who=WHO()))
@given(rx("{who} turned snapping off", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    page.set_snapping(False)
    expect_eventually(lambda: not page.snapping(), RECEIVE_SECONDS, f"{who}'s snapping turning off")


@then(rx("snapping is on for {who}", who=WHO()))
def _(vtt: Vtt, who: str):
    others = [page for name, page in vtt.chamber_pages.items() if name != who]
    assert any(not page.snapping() for page in others), "no other member has snapping off, so locality is not exercised"
    for page in vtt.chamber_pages.values():
        page.barrier()
    assert page_of(vtt, who).snapping(), f"snapping is off for {who}"


@when(rx("{who} drags {nick} so its anchor lands at {to}", who=WHO(), nick=QUOTED("nick"), to=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    page_of(vtt, who).drag_object(vtt.objects.id_of(nick), anchor_to=(x, y))


@then(rx("{who}'s top bar shows {name}", who=WHO(), name=QUOTED("name")))
def _(vtt: Vtt, who: str, name: str):
    page = page_of(vtt, who)
    expect_eventually(lambda: page.chamber_name() == name, RECEIVE_SECONDS, f"{who}'s top bar showing {name!r}")


def chamber_name_of_length(length: int) -> str:
    """A readable chamber name of exactly `length` characters, with no leading or trailing space."""
    words = "The Drowned Hall of the Seventh Sealed Ossuary beneath the Ashen Abbey where the Iron Choir keeps its vigil"
    name = " ".join([words] * (length // len(words) + 1))[:length].rstrip()
    return name.ljust(length, ".")


@when(rx("another member renames the chamber to {name}", name=QUOTED("name")))
def _(vtt: Vtt, name: str):
    post_by_another_member(vtt, objs.meta_op(name=name))


@given(rx("another member renamed the chamber to a {length}-character name", length=INT("length")))
def _(vtt: Vtt, ui_memo: JSON, length: int):
    name = chamber_name_of_length(length)
    assert len(name) == length, f"built a {len(name)}-character name, wanted {length}"
    ui_memo["chamber name"] = name
    post_by_another_member(vtt, objs.meta_op(name=name))


def expect_chamber_name_shown(page: Chamber, who: str, name: str) -> None:
    expect_eventually(lambda: page.chamber_name() == name, RECEIVE_SECONDS, f"{who}'s chamber name field holding {name!r}")


@then(rx("{who}'s chamber name field shows the whole of {name}", who=WHO(), name=QUOTED("name")))
def _(vtt: Vtt, who: str, name: str):
    page = page_of(vtt, who)
    expect_chamber_name_shown(page, who, name)
    expect_eventually(page.chamber_name_shown_whole, RECEIVE_SECONDS, f"{who}'s chamber name field showing all of {name!r} without scrolling")


@then(rx("{who}'s rename button, roster count and skull button stay on the top bar's first row with the chamber name field", who=WHO()))
def _(vtt: Vtt, ui_memo: JSON, who: str):
    page = page_of(vtt, who)
    expect_chamber_name_shown(page, who, ui_memo["chamber name"])

    def on_first_row() -> bool:
        off = page.off_chamber_name_row()
        assert off == [], f"{who}'s top-bar controls off the chamber name field's first row: {off}"
        return True

    expect_eventually(on_first_row, RECEIVE_SECONDS, f"{who}'s member controls on the top bar's first row with the chamber name field")


@then(rx("{who}'s chamber name field is described by the whole chamber name", who=WHO()))
def _(vtt: Vtt, ui_memo: JSON, who: str):
    page = page_of(vtt, who)
    name = ui_memo["chamber name"]
    expect_chamber_name_shown(page, who, name)
    expect_eventually(lambda: page.chamber_name_described_by(name), RECEIVE_SECONDS, f"{who}'s chamber name field described by the whole name {name!r}")


@then(rx("{who}'s tab title is {title}", who=WHO(), title=QUOTED("title")))
def _(vtt: Vtt, who: str, title: str):
    page = page_of(vtt, who)
    expect_eventually(lambda: page.tab_title() == title, RECEIVE_SECONDS, f"{who}'s tab title reading {title!r}")


@then(rx("{who}'s snap to grid toggle comes right after the tool buttons", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    expect_eventually(page.snap_follows_tools, RECEIVE_SECONDS, f"{who}'s snap to grid toggle right after the tool buttons")


@then(rx("{who}'s snap to grid toggle reads {label}", who=WHO(), label=QUOTED("label")))
def _(vtt: Vtt, who: str, label: str):
    page = page_of(vtt, who)
    expect_eventually(lambda: page.snap_visible_label() is not None, RECEIVE_SECONDS, f"{who}'s tool bar showing a snap to grid toggle")
    shown = page.snap_visible_label()
    assert shown == label, f"{who}'s snap to grid toggle reads {shown!r}, expected {label!r}"


@then(rx("every control of {who}'s tool bar holds its label and key", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    expect_eventually(lambda: page.snap_pressed() is not None, RECEIVE_SECONDS, f"{who}'s tool bar showing a snap to grid toggle")
    overflowing = page.toolbar_overflows()
    assert overflowing == [], f"{who}'s tool bar controls {overflowing} spill past their own box"


@then(rx("{who}'s snap to grid toggle shows the key {key}", who=WHO(), key=ENUM("key", SNAP_KEY)))
def _(vtt: Vtt, who: str, key: str):
    page = page_of(vtt, who)
    expect_eventually(lambda: page.snap_pressed() is not None, RECEIVE_SECONDS, f"{who}'s tool bar showing a snap to grid toggle")
    assert page.loc("snap").locator("kbd").count() == 1, f"{who}'s snap to grid toggle shows no key chip"
    chip, shortcut = page.button_chip("snap")
    assert chip == key, f"{who}'s snap to grid toggle shows {chip!r}, expected {key!r}"
    assert shortcut == key, f"{who}'s snap to grid toggle has aria-keyshortcuts {shortcut!r}, expected {key!r}"


@then(rx("{who}'s tool bar shows the tools {names} in that order", who=WHO(), names=TOOL_NAMES))
def _(vtt: Vtt, who: str, names: str):
    page = page_of(vtt, who)
    expected = names.split(", ")
    if "ruler" in expected and page.loc("tool.ruler").count() != 1:
        raise AssertionError("UI-98 missing feature: the ruler is absent from the tool bar")
    expect_eventually(lambda: page.tool_order(expected) == expected, RECEIVE_SECONDS, f"{who}'s tool bar showing {names} in that order")


@then(rx("{who}'s snap to grid toggle is {pressed}", who=WHO(), pressed=SNAP_PRESSED))
def _(vtt: Vtt, who: str, pressed: str):
    page = page_of(vtt, who)
    expected = pressed == "pressed"
    expect_eventually(lambda: page.snap_pressed() is expected, RECEIVE_SECONDS, f"{who}'s snap to grid toggle being {pressed}")


@then(rx("one square spans {pixels} screen pixels on {who}'s board", pixels=NUM("pixels"), who=WHO()))
def _(vtt: Vtt, pixels: float, who: str):
    page = page_of(vtt, who)

    def spans() -> bool:
        left, right = page.world_to_screen((0.0, 0.0)), page.world_to_screen((SQUARE, 0.0))
        span = right[0] - left[0]
        assert approx(span, pixels, TOLERANCE), f"one square spans {span} screen pixels on {who}'s board, expected {pixels}"
        return True

    expect_eventually(spans, RECEIVE_SECONDS, f"one square spanning {pixels} screen pixels on {who}'s board")


@then(rx("{who}'s toolbar has no paintbrush button", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    page.barrier()
    assert not page.toolbar_has_button("paintbrush"), f"{who}'s toolbar still has a paintbrush button"


@then(rx("{who}'s top bar has no grid or zoom controls", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    page.barrier()
    assert page.top_bar_has_no_grid_or_zoom(), f"{who}'s top bar still holds the grid group or reset zoom"


@then(rx("{who}'s help button is beside the rename button", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    expect_eventually(page.help_beside_rename, RECEIVE_SECONDS, f"{who}'s help button immediately left of the rename button")


@given(rx("{who}'s window is {width} pixels wide", who=WHO(), width=INT("width")))
def _(vtt: Vtt, who: str, width: int):
    page_of(vtt, who).resize_window(width, VIEWPORT["height"])


@given(rx("{who}'s window is {width} by {height} pixels", who=WHO(), width=INT("width"), height=INT("height")))
def _(vtt: Vtt, who: str, width: int, height: int):
    page_of(vtt, who).resize_window(width, height)


@then(rx("every control of {who}'s top bar and tool bar is fully visible", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)

    def all_visible() -> bool:
        hidden = page.bar_controls_not_fully_visible()
        assert hidden == [], f"{who}'s bar controls clipped or covered: {hidden}"
        return True

    expect_eventually(all_visible, RECEIVE_SECONDS, f"every control of {who}'s top bar and tool bar fully visible")


@then(rx("{who}'s {part} starts below the tool bar", who=WHO(), part=ENUM("part", "canvas", "popover", "disconnected banner", "resyncing indicator")))
def _(vtt: Vtt, who: str, part: str):
    page = page_of(vtt, who)
    key = {"canvas": "canvas", "popover": "popover", "disconnected banner": "disconnected_banner", "resyncing indicator": "resyncing_indicator"}[part]
    expect_eventually(lambda: page.loc(key).is_visible(), RECEIVE_SECONDS, f"{who}'s {part} showing")
    expect_eventually(lambda: page.starts_below_tool_bar(key), RECEIVE_SECONDS, f"{who}'s {part} starting below the tool bar")


@then(rx("{who}'s popover lies inside the window", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    expect_eventually(page.popover_visible, RECEIVE_SECONDS, f"{who}'s popover showing")
    expect_eventually(page.popover_inside_window, RECEIVE_SECONDS, f"{who}'s popover ending above the bottom of the window")


@when(rx("{who} scrolls the popover to its delete button", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    expect_eventually(lambda: page.loc("popover.delete").count() == 1, RECEIVE_SECONDS, f"{who}'s popover offering a delete button")
    page.scroll_popover_to_delete()


@then(rx("{who}'s popover delete button is visible inside the popover", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    expect_eventually(page.popover_delete_visible_inside_popover, RECEIVE_SECONDS, f"{who}'s popover delete button visible inside the popover and the window")


@then(rx("{who}'s rename button is beside the roster count", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    expect_eventually(page.rename_beside_roster_count, RECEIVE_SECONDS, f"{who}'s rename button beside the roster count")


@when(rx("{who} clicks the wordmark", who=WHO()))
@when("the visitor clicks the wordmark")
def _(vtt: Vtt, ui_memo: JSON, who: str = VISITOR):
    page = page_of(vtt, who)
    href = page.loc("wordmark").get_attribute("href")
    assert href is not None, "UI contract: the wordmark must be a link"
    ui_memo["wordmark_target"] = urljoin(page.page.url, href)
    page.loc("wordmark").click()


@then(rx("{who} is on the landing page", who=WHO()))
@then("the visitor is on the landing page")
def _(vtt: Vtt, who: str = VISITOR):
    page = page_of(vtt, who)
    expect_eventually(page.landing_shown, RECEIVE_SECONDS, f"{who} reaching the landing page")


@then("the wordmark links to the landing page")
def _(vtt: Vtt, ui_memo: JSON):
    landing = f"{vtt.server.base}/"
    target = ui_memo["wordmark_target"]
    assert target == landing, f"the wordmark links to {target}, not {landing}"


@given("a visitor on the landing page")
@when("a visitor opens the landing page")
def _(vtt: Vtt):
    vtt.chamber_pages[VISITOR] = Chamber.open_landing(vtt, VISITOR)


@given("a visitor on a missing page")
@when("a visitor opens a missing page")
def _(vtt: Vtt):
    vtt.chamber_pages[VISITOR] = Chamber.open_path(vtt, VISITOR, MISSING_PAGE)


@then(rx("the visitor sees the heading {text}", text=QUOTED("text")))
def _(vtt: Vtt, text: str):
    page = vtt.chamber_page(VISITOR)
    expect_eventually(lambda: page.shows_main_heading(text), RECEIVE_SECONDS, f"the visitor's page showing the main heading {text!r}")


@when("the visitor creates a chamber")
def _(vtt: Vtt):
    vtt.chamber_page(VISITOR).create_chamber_from_landing()


@then("the obol is displayed")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    expect_eventually(lambda: OBOL.search(page.obol_text()), RECEIVE_SECONDS, "an obol appearing in the obol region")


@then("the landing page shows no danake field")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    assert not page.danake_field_present(), "the landing page shows a danake field"
    assert not page.loc("landing.danake_step").is_visible(), "the landing page shows the danake step"


@then("a warning says it cannot be shown again")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    expect_eventually(page.obol_warning_visible, RECEIVE_SECONDS, "the obol warning appearing")


@then("the created chamber has a generated name")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    expect_eventually(lambda: OBOL.search(page.obol_text()), RECEIVE_SECONDS, "an obol appearing in the obol region")

    reply = vtt.visitor.get(f"/c/{page.created_chamber_id()}/join")
    assert reply.status == 200, f"join page answered {reply.status}"

    title = CHAMBER_TITLE.search(reply.text)
    assert title is not None, "the join page has no chamber title"

    name = html.unescape(title.group(1)).strip()
    assert GENERATED_CHAMBER_NAME.fullmatch(name), f"chamber name {name!r} is not a generated name"


@given("a visitor shown the obol of a new chamber")
def _(vtt: Vtt):
    page = Chamber.open_landing(vtt, VISITOR)
    vtt.chamber_pages[VISITOR] = page
    page.create_chamber_from_landing()
    expect_eventually(lambda: OBOL.search(page.obol_text()), RECEIVE_SECONDS, "an obol appearing in the obol region")


def copy_obol(vtt: Vtt, ui_memo: JSON) -> None:
    vtt.chamber_page(VISITOR).copy_obol()
    ui_memo["copied_at"] = time.monotonic()


def seconds_since_copy(ui_memo: JSON) -> float:
    return time.monotonic() - ui_memo["copied_at"]


@when("the visitor copies the obol")
def _(vtt: Vtt, ui_memo: JSON):
    copy_obol(vtt, ui_memo)


@given("the visitor copied the obol")
def _(vtt: Vtt, ui_memo: JSON):
    copy_obol(vtt, ui_memo)
    page = vtt.chamber_page(VISITOR)
    expect_eventually(lambda: page.copy_button_label() == "Copied!", RECEIVE_SECONDS, "the Copy button reading Copied!")


@given(rx("the visitor copied the obol {seconds} seconds ago", seconds=NUM("seconds")))
def _(vtt: Vtt, ui_memo: JSON, seconds: float):
    copy_obol(vtt, ui_memo)
    time.sleep(max(0.0, seconds - seconds_since_copy(ui_memo)))


@given("the clipboard was then overwritten")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    page.overwrite_clipboard(NOT_THE_OBOL)
    assert page.clipboard_text() == NOT_THE_OBOL, "the clipboard was not overwritten"


@given("the visitor's clipboard refuses writes")
def _(vtt: Vtt):
    vtt.chamber_page(VISITOR).refuse_clipboard_writes()


@then(rx("the Copy button reads {label}", label=QUOTED("label")))
def _(vtt: Vtt, label: str):
    page = vtt.chamber_page(VISITOR)
    expect_eventually(lambda: page.copy_button_label() == label, RECEIVE_SECONDS, f"the Copy button reading {label}")


@then(rx("the Copy button still reads {label}", label=QUOTED("label")))
def _(vtt: Vtt, label: str):
    time.sleep(QUIET_SECONDS * 2)
    shown = vtt.chamber_page(VISITOR).copy_button_label()
    assert shown == label, f"the Copy button reads {shown!r}, not {label!r}"


@then(rx("the Copy button still reads {label} {seconds} seconds after the copy", label=QUOTED("label"), seconds=NUM("seconds")))
def _(vtt: Vtt, ui_memo: JSON, label: str, seconds: float):
    time.sleep(max(0.0, seconds - seconds_since_copy(ui_memo)))
    shown = vtt.chamber_page(VISITOR).copy_button_label()
    assert shown == label, f"{seconds} s after the copy the Copy button reads {shown!r}, not {label!r}"


@then(rx("the Copy button reads {label} within {seconds} seconds of the copy", label=QUOTED("label"), seconds=NUM("seconds")))
def _(vtt: Vtt, ui_memo: JSON, label: str, seconds: float):
    page = vtt.chamber_page(VISITOR)
    remaining = max(0.0, seconds - seconds_since_copy(ui_memo))
    expect_eventually(lambda: page.copy_button_label() == label, remaining, f"the Copy button reading {label} within {seconds} s of the copy")


@then("the clipboard holds the shown obol")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    shown = OBOL.search(page.obol_text())
    assert shown, f"no obol in the obol region: {page.obol_text()!r}"
    expect_eventually(lambda: page.clipboard_text() == shown.group(0), RECEIVE_SECONDS, f"the clipboard holding exactly {shown.group(0)}")


@given("a visitor on the chamber join page")
@when("a visitor opens the chamber join page")
def _(vtt: Vtt):
    vtt.ensure_chamber()
    vtt.chamber_pages[VISITOR] = Chamber.open_join_form(vtt, VISITOR)


@when("the visitor enters a wrong obol")
def _(vtt: Vtt):
    assert vtt.current_chamber.obol != WRONG_OBOL
    vtt.chamber_page(VISITOR).submit_join(WRONG_OBOL)


@when("the visitor enters the obol of another chamber")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    other = vtt.visitor.create_chamber(OTHER_CHAMBER_NAME)
    assert other.status == 201, f"chamber creation failed: {other.status} {other.text}"
    created = other.json
    vtt.chambers.append(ChamberAccess(created["id"], created["obol"], created["url"], OTHER_CHAMBER_NAME))
    page.submit_join(created["obol"])


@then("the visitor has not joined the other chamber")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    others = [chamber for chamber in vtt.chambers if chamber != vtt.current_chamber]
    assert len(others) == 1, f"expected one other chamber, found {len(others)}"
    other_path = others[0].path
    page.page.wait_for_timeout(QUIET_SECONDS * 1000)
    expected = vtt.current_chamber.path + "/join"
    assert page.path == expected, f"the visitor's tab moved to {page.path}"
    held = [c for c in page.context.cookies() if c["path"] == other_path]
    assert not held, f"the visitor holds a session cookie for {other_path}: {held}"


@then("a join failure message is visible")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    expect_eventually(page.join_failure_visible, RECEIVE_SECONDS, "the join failure message appearing")


@when("the visitor joins with the obol of Alice's chamber")
def _(vtt: Vtt):
    assert "Alice" in vtt.chamber_pages, "Alice has no chamber"
    vtt.chamber_page(VISITOR).submit_landing_join(vtt.current_chamber.obol)


@then("the visitor is on the board of Alice's chamber")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    path = vtt.current_chamber.path
    expect_eventually(lambda: page.path == path, RECEIVE_SECONDS, f"the visitor reaching {path}")
    expect_eventually(page.board_shown, RECEIVE_SECONDS, "the board shell showing instead of the join form")


@when("the visitor enters the obol")
def _(vtt: Vtt):
    vtt.chamber_page(VISITOR).submit_join(vtt.current_chamber.obol)


@given("the visitor entered the obol")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    page.submit_join(vtt.current_chamber.obol)
    expect_eventually(page.board_shown, RECEIVE_SECONDS, "the board shell showing after entering the obol")


@then("the name prompt is visible")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    expect_eventually(page.name_prompt_visible, RECEIVE_SECONDS, "the name prompt appearing")


@when(rx("the visitor answers the name prompt with {name}", name=QUOTED("name")))
def _(vtt: Vtt, name: str):
    vtt.chamber_page(VISITOR).answer_name_prompt(name)


@then("the name prompt shows a refusal")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    expect_eventually(page.name_prompt_refusal_visible, RECEIVE_SECONDS, "the name prompt showing a refusal")
    assert page.name_prompt_visible(), "the name prompt closed after the refusal"


@when("the visitor dismisses the name prompt")
def _(vtt: Vtt):
    vtt.chamber_page(VISITOR).dismiss_name_prompt()


@given(rx("a visitor who took the name {name} in another chamber", name=QUOTED("name")))
def _(vtt: Vtt, name: str):
    created = vtt.visitor.create_chamber(OTHER_CHAMBER_NAME)
    assert created.status == 201, f"chamber creation failed: {created.status} {created.text}"
    other = created.json
    page = Chamber.open_join_form(vtt, VISITOR, f"/c/{other['id']}/join")
    vtt.chamber_pages[VISITOR] = page
    page.submit_join(other["obol"])
    page.answer_name_prompt(name)
    expect_eventually(lambda: not page.name_prompt_visible(), RECEIVE_SECONDS, "the name prompt closing")


@given("the visitor is on the chamber join page of Alice's chamber")
def _(vtt: Vtt):
    assert "Alice" in vtt.chamber_pages, "Alice has no chamber"
    page = vtt.chamber_page(VISITOR)
    page.visit(vtt.current_chamber.path + "/join")
    expect_eventually(lambda: page.loc("join.obol").is_visible(), RECEIVE_SECONDS, "the chamber join page of Alice's chamber showing")


@when("the visitor activates the revealed chamber link")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    page.mark_document()
    page.loc("landing.chamber_link").click()


def _revealed_chamber_path(vtt: Vtt) -> str:
    page = vtt.chamber_page(VISITOR)
    href = page.page.evaluate("() => document.querySelector('[data-chamber-link]')?.getAttribute('href') || ''")
    chamber_id = href.rsplit("/", 1)[-1] if href else ""
    if chamber_id:
        return f"/c/{chamber_id}"
    return vtt.current_chamber.path


@then("the visitor is on the chamber join page")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    expected = _revealed_chamber_path(vtt) + "/join"
    expect_eventually(lambda: page.path == expected, RECEIVE_SECONDS, f"the visitor reaching {expected}")
    expect_eventually(lambda: page.loc("join.obol").is_visible(), RECEIVE_SECONDS, "the chamber join page showing the join form")


@then("the landing app did not reload")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    assert page.document_marked(), "the landing app reloaded"


@then("the browser address is the chamber join route")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    expected = _revealed_chamber_path(vtt) + "/join"
    expect_eventually(lambda: page.path == expected, RECEIVE_SECONDS, f"the browser address reaching {expected}")


@then("the browser address is the obol reveal route")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    expected = _revealed_chamber_path(vtt) + "/reveal"
    expect_eventually(lambda: page.path == expected, RECEIVE_SECONDS, f"the browser address reaching {expected}")


@when("the visitor goes back")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    page.page.go_back()


@when("the visitor goes forward")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    page.page.go_forward()


@then("the browser address is the landing page")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    expect_eventually(lambda: page.path == "/", RECEIVE_SECONDS, f"the browser address reaching /, got {page.path}")


@then("the revealed chamber link points to the canonical chamber URL")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    expected = _revealed_chamber_path(vtt)
    href = page.loc("landing.chamber_link").get_attribute("href")
    assert href == expected, f"revealed chamber link href is {href!r}, expected {expected!r}"


@when("the visitor activates the revealed chamber link with a modified click")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    page.loc("landing.chamber_link").click(modifiers=["Control"])


@then("the visitor sees no name prompt")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    expect_eventually(page.board_shown, RECEIVE_SECONDS, "the board shell showing")
    page.await_snapshot()
    page.page.wait_for_timeout(QUIET_SECONDS * 1000)
    assert not page.name_prompt_visible(), "the name prompt is visible"


@when(rx("{who} renames on the board to {name}", who=WHO(), name=QUOTED("name")))
def _(vtt: Vtt, who: str, name: str):
    page_of(vtt, who).rename_on_board(name)


@when(rx("{who}'s connection is lost", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).lose_connection()


@then("the disconnected banner is visible")
def _(vtt: Vtt):
    page = sole_page(vtt)
    expect_eventually(page.disconnected_banner_visible, RECEIVE_SECONDS, "the disconnected banner appearing")


@when("the connection returns with the snapshot delayed")
def _(vtt: Vtt):
    sole_page(vtt).restore_connection(hold_snapshot=True)


@given("the connection returned with the snapshot delayed")
def _(vtt: Vtt):
    page = sole_page(vtt)
    page.restore_connection(hold_snapshot=True)
    expect_eventually(page.resyncing_visible, RECEIVE_SECONDS, "the resyncing indicator appearing")


@then(rx("the disconnected banner says {text}", text=QUOTED("text")))
def _(vtt: Vtt, text: str):
    page = sole_page(vtt)
    expect_eventually(lambda: text in page.disconnected_banner_text(), RECEIVE_SECONDS, f"the disconnected banner saying {text!r}")


@then(rx("the resyncing indicator says {text}", text=QUOTED("text")))
def _(vtt: Vtt, text: str):
    page = sole_page(vtt)
    expect_eventually(lambda: text in page.resyncing_text(), RECEIVE_SECONDS, f"the resyncing indicator saying {text!r}")


@then("the resyncing indicator is visible")
def _(vtt: Vtt):
    page = sole_page(vtt)
    expect_eventually(page.resyncing_visible, RECEIVE_SECONDS, "the resyncing indicator appearing")


@given(rx("a chamber named {name} joined by {who}", name=QUOTED("name"), who=WHO()))
def _(vtt: Vtt, name: str, who: str):
    reply = vtt.create_chamber(name)
    assert reply.status == 201, f"chamber creation failed: {reply.status} {reply.text}"
    vtt.joined(who)


@then(rx("the page contains no unescaped {markup}", markup=QUOTED("markup")))
def _(vtt: Vtt, markup: str):
    assert vtt.last_page is not None, "no chamber page was fetched over HTTP"
    html = vtt.last_page.text
    assert "alert(1)" in html, "the chamber name does not appear in the page at all"
    assert markup not in html, f"the page contains the raw markup {markup!r}"


@when(rx("a member with display name {name} joins", name=QUOTED("name")))
def _(vtt: Vtt, name: str):
    member = Chamber.open(vtt, "Bob", display_name=name)
    vtt.chamber_pages["Bob"] = member
    alice = page_of(vtt, "Alice")
    expect_eventually(lambda: name in alice.roster(), RECEIVE_SECONDS, "Alice's roster listing the new member")


@when(rx("that member labels a room {label}", label=QUOTED("label")))
def _(vtt: Vtt, label: str):
    member = page_of(vtt, "Bob")
    member.drag_box("room", (40, 40), (120, 90))
    member.select([member.new_object_id()])
    member.set_popover_label(label)
    member.settle()
    alice = page_of(vtt, "Alice")
    expect_eventually(
        lambda: any(o["kind"] == "room" and o["props"].get("label") == label for o in alice.model_objects().values()),
        RECEIVE_SECONDS,
        "Alice's model receiving the labelled room",
    )


@then("the page has not run injected markup")
def _(vtt: Vtt):
    ran = [name for name, page in vtt.chamber_pages.items() if page.injected_markup_ran()]
    assert not ran, f"injected markup ran in the page of {ran}"


@then(rx("window.__vtt exposes {member}", member=SEAM_MEMBER))
def _(vtt: Vtt, member: str):
    page = sole_page(vtt)
    nullable = member in NULLABLE_SEAM_MEMBERS
    expect_eventually(lambda: page.seam_member_exposed(member, nullable), RECEIVE_SECONDS, f"window.__vtt exposing {member}")


@then(rx("{who}'s roster shows {name} and the visitor's lost-soul name", who=WHO(), name=QUOTED("name")))
def _(vtt: Vtt, who: str, name: str):
    page = vtt.chamber_page(who)

    def shown() -> bool:
        roster = page.roster()
        others = [entry for entry in roster if entry != name]
        return len(roster) == 2 and len(others) == 1 and LOST_SOUL.fullmatch(others[0]) is not None

    expect_eventually(shown, RECEIVE_SECONDS, f"{who}'s roster showing {name!r} and a lost-soul name")


@when(rx("another member changes the shape of {nick} to {shape}", nick=QUOTED("nick"), shape=QUOTED("shape")))
def _(vtt: Vtt, nick: str, shape: str):
    props = {**vtt.objects.object(nick)["props"], "shape": shape}
    post_by_another_member(vtt, vtt.objects.update_of(nick, {"props": props}))


@when(rx("another member relabels {nick} to {label}", nick=QUOTED("nick"), label=QUOTED("label")))
def _(vtt: Vtt, nick: str, label: str):
    props = {**vtt.objects.object(nick)["props"], "label": label}
    post_by_another_member(vtt, vtt.objects.update_of(nick, {"props": props}))


def same_points(actual: list[Point], expected: list[Point]) -> bool:
    return len(actual) == len(expected) and all(approx(a[0], e[0]) and approx(a[1], e[1]) for a, e in zip(actual, expected))


@then(rx("{who}'s render list outlines {nick} through {points}", who=WHO(), nick=QUOTED("nick"), points=POINTS))
def _(vtt: Vtt, who: str, nick: str, points: str):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of(nick)
    expected = parse_points(points)

    def outlined() -> bool:
        outline = page.render_outline(object_id)
        assert outline is not None, f"{nick!r} has no outline in {who}'s render list: {page.render_entry(object_id)}"
        assert same_points(outline, expected), f"{nick!r} is outlined through {outline} in {who}'s render list, expected {expected}"
        return True

    expect_eventually(outlined, RECEIVE_SECONDS, f"{nick!r} outlined through {expected} in {who}'s render list")


@then(rx("{who}'s render list outlines {nick} as an ellipse with radii {radii} around {at}", who=WHO(), nick=QUOTED("nick"), radii=SIZE("radius_x", "radius_y"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, radius_x: float, radius_y: float, x: float, y: float):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of(nick)

    def inscribed() -> bool:
        entry = page.render_entry(object_id)
        outline, radii, center = page.render_outline(object_id), page.render_radii(object_id), page.render_center(object_id)
        assert not outline, f"{nick!r} has outline vertices {outline} in {who}'s render list, expected none for an ellipse: {entry}"
        assert radii is not None and approx(radii[0], radius_x) and approx(radii[1], radius_y), f"{nick!r} has radii {radii} in {who}'s render list, expected ({radius_x}, {radius_y})"
        assert approx(center[0], x) and approx(center[1], y), f"{nick!r} is centered at {center} in {who}'s render list, expected ({x}, {y})"
        return True

    expect_eventually(inscribed, RECEIVE_SECONDS, f"{nick!r} as an ellipse with radii {radius_x} by {radius_y} around ({x}, {y}) in {who}'s render list")


@then(rx("{who}'s render list labels {nick} with {label}", who=WHO(), nick=QUOTED("nick"), label=QUOTED("label")))
def _(vtt: Vtt, who: str, nick: str, label: str):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of(nick)

    def labelled() -> bool:
        actual = drawn_label(page, object_id)
        assert actual["text"] == label, f"{nick!r} is labelled {actual['text']!r} in {who}'s render list, expected {label!r}"
        return True

    expect_eventually(labelled, RECEIVE_SECONDS, f"{nick!r} labelled {label!r} in {who}'s render list")


@then(rx("{who}'s render list labels {nick} with {label} at {at}", who=WHO(), nick=QUOTED("nick"), label=QUOTED("label"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, label: str, x: float, y: float):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of(nick)

    def placed() -> bool:
        actual = drawn_label(page, object_id)
        assert actual["text"] == label, f"{nick!r} is labelled {actual['text']!r} in {who}'s render list, expected {label!r}"
        assert approx(actual["x"], x) and approx(actual["y"], y), f"{nick!r} is labelled at ({actual['x']}, {actual['y']}) in {who}'s render list, expected ({x}, {y})"
        return True

    expect_eventually(placed, RECEIVE_SECONDS, f"{nick!r} labelled {label!r} at ({x}, {y}) in {who}'s render list")


def expect_label_below_box(vtt: Vtt, who: str, nick: str, label: str, offset: tuple[float, float] = (0.0, 0.0)) -> None:
    """The label sits centered on x and below the lowest drawn corner, which bounds a rotated box too, once `offset` is taken off."""
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of(nick)
    dx, dy = offset

    def below() -> bool:
        actual = drawn_label(page, object_id)
        assert actual["text"] == label, f"{nick!r} is labelled {actual['text']!r} in {who}'s render list, expected {label!r}"
        (center_x, _), bottom = page.render_center(object_id), max(y for _, y in page.render_corners(object_id))
        x, y = actual["x"] - dx, actual["y"] - dy
        assert approx(x, center_x), f"{nick!r} is labelled at x {actual['x']}, expected it centered on x {center_x} offset by {dx}"
        assert y > bottom, f"{nick!r} is labelled at y {actual['y']}, expected it below its box bottom {bottom} offset by {dy}"
        return True

    expect_eventually(below, RECEIVE_SECONDS, f"{nick!r} labelled {label!r} centered below its box, offset by ({dx}, {dy}), in {who}'s render list")


@then(rx("{who}'s render list labels {nick} with {label} centered below its {extent}", who=WHO(), nick=QUOTED("nick"), label=QUOTED("label"), extent=ENUM("extent", "box", "drawn extent")))
def _(vtt: Vtt, who: str, nick: str, label: str, extent: str):
    expect_label_below_box(vtt, who, nick, label)


@then(rx("{who}'s render list labels {nick} with {label} offset by {offset} from below its box", who=WHO(), nick=QUOTED("nick"), label=QUOTED("label"), offset=POINT("dx", "dy")))
def _(vtt: Vtt, who: str, nick: str, label: str, dx: float, dy: float):
    expect_label_below_box(vtt, who, nick, label, (dx, dy))


@then(rx("{who}'s render list labels {nick} with {label} centered below its dot", who=WHO(), nick=QUOTED("nick"), label=QUOTED("label")))
def _(vtt: Vtt, who: str, nick: str, label: str):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of(nick)

    def below() -> bool:
        actual = drawn_label(page, object_id)
        assert actual["text"] == label, f"{nick!r} is labelled {actual['text']!r} in {who}'s render list, expected {label!r}"
        center_x, center_y = page.render_center(object_id)
        assert approx(actual["x"], center_x), f"{nick!r} is labelled at x {actual['x']}, expected it centered on x {center_x}"
        assert actual["y"] > center_y, f"{nick!r} is labelled at y {actual['y']}, expected it below its dot at y {center_y}"
        return True

    expect_eventually(below, RECEIVE_SECONDS, f"{nick!r} labelled {label!r} centered below its dot in {who}'s render list")


@then(rx("{who}'s render list labels {nick} with {label} centered below its icon", who=WHO(), nick=QUOTED("nick"), label=QUOTED("label")))
def _(vtt: Vtt, who: str, nick: str, label: str):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of(nick)

    def below() -> bool:
        actual = drawn_label(page, object_id)
        icon = drawn_icon(page, object_id)
        bottom = icon["y"] + icon["size"] / 2
        assert actual["text"] == label, f"{nick!r} is labelled {actual['text']!r} in {who}'s render list, expected {label!r}"
        assert approx(actual["x"], icon["x"]), f"{nick!r} is labelled at x {actual['x']}, expected it centered on its icon at x {icon['x']}"
        assert actual["y"] > bottom, f"{nick!r} is labelled at y {actual['y']}, expected it below its icon's bottom at y {bottom}"
        return True

    expect_eventually(below, RECEIVE_SECONDS, f"{nick!r} labelled {label!r} centered below its icon in {who}'s render list")


@then(rx("{who}'s render list centers the {icon} icon of {nick} on {at}", who=WHO(), icon=QUOTED("icon"), nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, who: str, icon: str, nick: str, x: float, y: float):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of(nick)

    def centered() -> bool:
        drawn = drawn_icon(page, object_id)
        assert drawn["shape"] == icon, f"{nick!r} is drawn with icon {drawn['shape']!r} in {who}'s render list, expected {icon!r}"
        assert approx(drawn["x"], x) and approx(drawn["y"], y), f"{nick!r}'s icon is centered on ({drawn['x']}, {drawn['y']}) in {who}'s render list, expected ({x}, {y})"
        return True

    expect_eventually(centered, RECEIVE_SECONDS, f"{nick!r}'s {icon!r} icon centered on ({x}, {y}) in {who}'s render list")


@then(rx("{who}'s render list draws the icon of {nick} narrower than the shorter side of its box", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of(nick)

    def narrower() -> bool:
        (x0, y0), (x1, y1), _, (x3, y3) = page.render_corners(object_id)
        shorter = min(math.hypot(x1 - x0, y1 - y0), math.hypot(x3 - x0, y3 - y0))
        size = drawn_icon(page, object_id)["size"]
        assert 0 < size < shorter, f"{nick!r}'s icon is {size} wide in {who}'s render list, expected it narrower than its box's shorter side {shorter}"
        return True

    expect_eventually(narrower, RECEIVE_SECONDS, f"{nick!r}'s icon narrower than its box's shorter side in {who}'s render list")


@then(rx("{who}'s render list draws the icon of {nick} wider than the icon of {other}", who=WHO(), nick=QUOTED("nick"), other=QUOTED("other")))
def _(vtt: Vtt, who: str, nick: str, other: str):
    page = page_of(vtt, who)

    def wider() -> bool:
        size, other_size = drawn_icon(page, vtt.objects.id_of(nick))["size"], drawn_icon(page, vtt.objects.id_of(other))["size"]
        assert size > other_size + TOLERANCE, f"{nick!r}'s icon is {size} wide in {who}'s render list, expected it wider than {other!r}'s {other_size}"
        return True

    expect_eventually(wider, RECEIVE_SECONDS, f"{nick!r}'s icon wider than {other!r}'s in {who}'s render list")


@then(rx("{who}'s render list draws the icons of {nick} and {other} at one width", who=WHO(), nick=QUOTED("nick"), other=QUOTED("other")))
def _(vtt: Vtt, who: str, nick: str, other: str):
    page = page_of(vtt, who)

    def same() -> bool:
        size, other_size = drawn_icon(page, vtt.objects.id_of(nick))["size"], drawn_icon(page, vtt.objects.id_of(other))["size"]
        assert approx(size, other_size), f"{nick!r}'s icon is {size} wide and {other!r}'s {other_size} in {who}'s render list, expected one width"
        return True

    expect_eventually(same, RECEIVE_SECONDS, f"the icons of {nick!r} and {other!r} at one width in {who}'s render list")


@then(rx("{names} draw the icon of {nick} at one {measure} width", names=NAMES(), nick=QUOTED("nick"), measure=ENUM("measure", "world", "screen")))
def _(vtt: Vtt, names: str, nick: str, measure: str):
    object_id = vtt.objects.id_of(nick)
    pages = {who: page_of(vtt, who) for who in split_names(names)}

    def width(page: Chamber) -> float:
        icon = drawn_icon(page, object_id)
        return icon["size"] if measure == "world" else screen_width(page, icon)

    def same() -> bool:
        widths = {who: width(page) for who, page in pages.items()}
        assert max(widths.values()) - min(widths.values()) <= TOLERANCE, f"{nick!r}'s icon has {measure} widths {widths}, expected one"
        return True

    expect_eventually(same, RECEIVE_SECONDS, f"{nick!r}'s icon at one {measure} width for {names}")


@when(rx("{who} drops a {width} by {height} {color} image on the canvas", who=WHO(), width=INT("width"), height=INT("height"), color=COLOR))
def _(vtt: Vtt, ui_memo: JSON, who: str, width: int, height: int, color: str):
    page = page_of(vtt, who)
    page.drop_image_file(images.png_solid(width, height, images.COLORS[color]), "dropped.png", "image/png")
    page.settle()
    ui_memo["new_image"] = page.new_object_id()


@given(rx("{who} has a {width} by {height} image on the clipboard", who=WHO(), width=INT("width"), height=INT("height")))
def _(vtt: Vtt, who: str, width: int, height: int):
    page_of(vtt, who).put_image_on_clipboard(images.png_solid(width, height, images.COLORS["red"]))


@given(rx("{who} moved to another chamber", who=WHO()))
def _(vtt: Vtt, who: str):
    reply = vtt.create_chamber("Other")
    assert reply.status == 201, f"chamber creation failed: {reply.status} {reply.text}"
    vtt.open_chamber_page(who)


@then(rx("{who} sent no upload during the gesture", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    page.barrier()
    uploads = [r for r in page.sent_requests() if r["kind"] == "upload"]
    assert not uploads, f"{who} sent {len(uploads)} upload(s) during the gesture"


@then(rx("the new image is centered in {who}'s view", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    object_id = page.new_object_id_of_kind("image")

    def centered() -> bool:
        found = page.model_object(object_id) or {}
        if "x" not in found:
            return False
        view_x, view_y = page.view_center()
        slack = SQUARE / 2 + 1e-6
        return abs(found["x"] + found["w"] / 2 - view_x) <= slack and abs(found["y"] + found["h"] / 2 - view_y) <= slack

    expect_eventually(centered, RECEIVE_SECONDS, f"the new image centered in {who}'s view, within snapping by half a square")


@then("the help explains that pasting an image adds it")
def _(vtt: Vtt):
    page = sole_page(vtt)
    expect_eventually(page.help_visible, RECEIVE_SECONDS, "the help being open")
    text = " ".join(page.help_text().lower().split())
    assert "paste an image" in text, f"the help does not explain pasting an image: {text!r}"


def canvas_rgba(page: Chamber, point: Point) -> list[int]:
    pixel = page.canvas_pixel(point)
    assert "rgba" in pixel, f"cannot read {page.name}'s canvas at world {point}: {pixel.get('error')}"
    return pixel["rgba"]


def rgba_matches(actual: list[int], color: str) -> bool:
    return all(abs(a - e) <= PIXEL_TOLERANCE for a, e in zip(actual, (*images.COLORS[color], 255)))


def canvas_color_matches(page: Chamber, point: Point, color: str) -> bool:
    return rgba_matches(canvas_rgba(page, point), color)


def expect_canvas_color(page: Chamber, points: Callable[[], list[Point]], color: str, what: str) -> None:
    expected = images.COLORS[color]

    def painted() -> bool:
        for point in points():
            pixel = page.canvas_pixel(point)
            assert "rgba" in pixel, f"cannot read {page.name}'s canvas at world {point}: {pixel.get('error')}"
            actual = pixel["rgba"]
            assert all(abs(a - e) <= PIXEL_TOLERANCE for a, e in zip(actual, (*expected, 255))), (
                f"{page.name}'s canvas at world {point} (device pixel {pixel['px']}, {pixel['py']}) is rgba {actual}, expected {color} {expected}"
            )
        return True

    expect_eventually(painted, RECEIVE_SECONDS, what)


def expect_canvas_color_for(page: Chamber, object_id: str, color: str, seconds: float) -> None:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        point = page.render_center(object_id)
        rgba = canvas_rgba(page, point)
        assert rgba_matches(rgba, color), f"{page.name}'s canvas at world {point} did not stay {color}: {rgba}"
        time.sleep(0.02)


def inset_corners(corners: list[Point], inset: float) -> list[Point]:
    """Each corner moved `inset` world units along both box edges toward the center."""
    (x0, y0), (x1, y1), _, (x3, y3) = corners
    width, height = ((x1 - x0) ** 2 + (y1 - y0) ** 2) ** 0.5, ((x3 - x0) ** 2 + (y3 - y0) ** 2) ** 0.5
    ux, uy = (x1 - x0) / width, (y1 - y0) / width
    vx, vy = (x3 - x0) / height, (y3 - y0) / height
    signs = [(1, 1), (-1, 1), (-1, -1), (1, -1)]
    return [(cx + inset * (su * ux + sv * vx), cy + inset * (su * uy + sv * vy)) for (cx, cy), (su, sv) in zip(corners, signs)]


@then(rx("{who}'s canvas shows {color} at the center of the new image", who=WHO(), color=COLOR))
def _(vtt: Vtt, ui_memo: JSON, who: str, color: str):
    assert "new_image" in ui_memo, "no image has been dropped"
    page = page_of(vtt, who)
    image = ui_memo["new_image"]
    expect_canvas_color(page, lambda: [page.render_center(image)], color, f"{who}'s canvas showing {color} at the center of the new image")


@then(rx("{who}'s canvas shows {color} at the center of {nick}", who=WHO(), color=COLOR, nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, color: str, nick: str):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of(nick)
    expect_canvas_color(page, lambda: [page.render_center(object_id)], color, f"{who}'s canvas showing {color} at the center of {nick!r}")


@given(rx("{who} records decoded GIF frame paints", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).record_gif_frame_paints()


@then(rx("{who}'s {which} decoded GIF frame interval is at least {milliseconds} ms", who=WHO(), which=ENUM("which", "first", "second"), milliseconds=INT("milliseconds")))
def _(vtt: Vtt, who: str, which: str, milliseconds: int):
    page = page_of(vtt, who)
    index = 0 if which == "first" else 1
    def enough_paints() -> list[JSON] | None:
        paints = page.gif_frame_paints()
        return paints if len(paints) >= index + 2 else None

    paints = expect_eventually(enough_paints, RECEIVE_SECONDS, f"{who}'s {which} decoded GIF frame interval")
    interval = paints[index + 1]["at"] - paints[index]["at"]
    assert interval >= milliseconds, f"{who}'s {which} decoded GIF frame interval was {interval:.0f} ms, before {milliseconds} ms"


@then(rx("{who}'s {which} decoded GIF frame is painted at least {milliseconds} ms after the first", who=WHO(), which=ENUM("which", "second", "third"), milliseconds=INT("milliseconds")))
def _(vtt: Vtt, who: str, which: str, milliseconds: int):
    page = page_of(vtt, who)
    index = 1 if which == "second" else 2

    def enough_paints() -> list[JSON] | None:
        paints = page.gif_frame_paints()
        return paints if len(paints) > index else None

    paints = expect_eventually(enough_paints, RECEIVE_SECONDS, f"{who}'s {which} decoded GIF frame")
    elapsed = paints[index]["at"] - paints[0]["at"]
    assert elapsed >= milliseconds, f"{who}'s {which} decoded GIF frame was painted {elapsed:.0f} ms after the first, before {milliseconds} ms"


@then(rx("{who}'s decoded GIF frames show two full red-green-blue sequences", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)

    def full_sequences() -> list[JSON] | None:
        paints = page.gif_frame_paints()
        return paints if len(paints) >= 6 else None

    paints = expect_eventually(full_sequences, RECEIVE_SECONDS, f"{who}'s two full decoded GIF sequences")
    expected = [0, 100000, 200000, 0, 100000, 200000]
    actual = [paint["timestamp"] for paint in paints[:6]]
    assert actual == expected, f"{who}'s decoded GIF source sequence was {actual}, expected {expected}"


@when(rx("{milliseconds} ms of {who}'s first decoded GIF frame has passed", milliseconds=INT("milliseconds"), who=WHO()))
def _(vtt: Vtt, milliseconds: int, who: str):
    page = page_of(vtt, who)
    expect_eventually(
        lambda: (elapsed is not None and elapsed >= milliseconds) if (elapsed := page.first_gif_frame_elapsed()) is not None else False,
        RECEIVE_SECONDS,
        f"{milliseconds} ms of {who}'s first decoded GIF frame passing",
    )


@then(rx("{who}'s canvas shows {color} at the center of {nick} within {milliseconds} ms", who=WHO(), color=COLOR, nick=QUOTED("nick"), milliseconds=INT("milliseconds")))
def _(vtt: Vtt, who: str, color: str, nick: str, milliseconds: int):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of(nick)
    expect_eventually(
        lambda: canvas_color_matches(page, page.render_center(object_id), color),
        milliseconds / 1000,
        f"{who}'s canvas showing {color} at the center of {nick!r} within {milliseconds} ms",
    )


@then(rx("{who}'s canvas keeps {color} at the center of {nick} for {seconds} seconds", who=WHO(), color=COLOR, nick=QUOTED("nick"), seconds=NUM("seconds")))
def _(vtt: Vtt, who: str, color: str, nick: str, seconds: float):
    expect_canvas_color_for(page_of(vtt, who), vtt.objects.id_of(nick), color, seconds)


@given(rx("{who}'s GIF decoding fails as {mode}", who=WHO(), mode=QUOTED("mode")))
def _(vtt: Vtt, who: str, mode: str):
    assert mode in ("no decoder", "before the first frame", "after the second frame"), f"unknown GIF decoding failure {mode!r}"
    page_of(vtt, who).fail_gif_decoding(mode)


@when(rx("{who} hides her document", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).set_document_hidden(True)


@when(rx("{who} shows her document", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).set_document_hidden(False)


@when(rx("{who}'s paints are held", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).hold_paints()


@when(rx("{who}'s held paints resume", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).resume_paints()


@then(rx("{who}'s decoded GIF frame after her paints resume lasts at least {milliseconds} ms", who=WHO(), milliseconds=INT("milliseconds")))
def _(vtt: Vtt, who: str, milliseconds: int):
    page = page_of(vtt, who)
    interval = expect_eventually(page.gif_frame_after_resume_interval, RECEIVE_SECONDS, f"{who}'s decoded GIF frame after her paints resume")
    assert interval >= milliseconds, f"{who}'s decoded GIF frame after her paints resume lasted {interval:.0f} ms, before {milliseconds} ms"


@when(rx("{who} pans {nick} off the board", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = page_of(vtt, who)
    # Far enough to leave paint culling, not only the viewport: 1200px left the image inside cull margin.
    page.pan("middle-drag", dx=4000, dy=0)
    assert not page.on_screen(page.render_center(vtt.objects.id_of(nick))), f"{nick!r} is still on {who}'s board"


@when(rx("{who} pans {nick} off the board leaving {other} on it", who=WHO(), nick=QUOTED("nick"), other=QUOTED("other")))
def _(vtt: Vtt, who: str, nick: str, other: str):
    page = page_of(vtt, who)
    nick_id = vtt.objects.id_of(nick)
    other_id = vtt.objects.id_of(other)
    nick_center = page.render_center(nick_id)
    other_center = page.render_center(other_id)
    nick_screen = page.screen_point(nick_center)
    other_screen = page.screen_point(other_center)
    # Pan so nick crosses the left edge while other stays on screen.
    dx = -(nick_screen[0] + 80)
    if other_screen[0] + dx < 40:
        dx = 200
    page.pan("middle-drag", dx=dx, dy=0)
    assert not page.on_screen(page.render_center(nick_id)), f"{nick!r} is still on {who}'s board"
    assert page.on_screen(page.render_center(other_id)), f"{other!r} also left {who}'s board"


@when(rx("{who} pans {nick} back onto the board", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = page_of(vtt, who)
    page.pan("middle-drag", dx=-4000, dy=0)
    assert page.on_screen(page.render_center(vtt.objects.id_of(nick))), f"{nick!r} did not return to {who}'s board"


@then(rx("{who}'s canvas shows {color} {n} units inside each corner of {nick}", who=WHO(), color=COLOR, n=NUM("n"), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, color: str, n: float, nick: str):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of(nick)
    expect_canvas_color(page, lambda: inset_corners(page.render_corners(object_id), n), color, f"{who}'s canvas showing {color} {n} units inside each corner of {nick!r}")


@then(rx("{who}'s canvas shows grid lines inside {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of(nick)

    def grid_visible() -> bool:
        corners = page.render_corners(object_id)
        left, right = min(x for x, _ in corners), max(x for x, _ in corners)
        top, bottom = min(y for _, y in corners), max(y for _, y in corners)
        period = SQUARE

        line_x = math.ceil((left + 1) / period) * period
        line_y = math.ceil((top + 1) / period) * period
        fill_x, fill_y = line_x + period / 2, line_y + period / 2
        assert fill_x < right and fill_y < bottom, f"{nick!r} is too small for a grid line and a point between lines"

        on_line = page.canvas_pixel((line_x, fill_y))
        on_fill = page.canvas_pixel((fill_x, fill_y))
        assert "rgba" in on_line and "rgba" in on_fill, (
            f"cannot read {who}'s canvas inside {nick!r}: {on_line.get('error') or on_fill.get('error')}"
        )

        fill_color = (page.model_object(object_id) or {}).get("props", {}).get("color", "")
        assert re.fullmatch(r"#[0-9a-fA-F]{6}", str(fill_color)), f"{nick!r} has no six-digit fill color: {fill_color!r}"
        expected_fill = tuple(int(fill_color[index : index + 2], 16) for index in (1, 3, 5))

        fill_rgba = on_fill["rgba"][:3]
        assert all(abs(actual - expected) <= PIXEL_TOLERANCE for actual, expected in zip(fill_rgba, expected_fill)), (
            f"{who}'s room fill at world ({fill_x}, {fill_y}) is rgba {on_fill['rgba']}, not {fill_color}"
        )

        line_rgba = on_line["rgba"][:3]
        assert all(fill - line >= PIXEL_CONTRAST for fill, line in zip(fill_rgba, line_rgba)), (
            f"{who}'s canvas at world ({line_x}, {fill_y}) is rgba {on_line['rgba']}, "
            f"not darker than the room fill rgba {on_fill['rgba']} at ({fill_x}, {fill_y})"
        )
        return True

    expect_eventually(grid_visible, RECEIVE_SECONDS, f"{who}'s canvas showing grid lines inside {nick!r}")


def expect_absent_seam(page: Chamber, read: Callable[[], tuple[bool, Any]], what: str) -> None:
    """The nullable seam member is exposed and null, and stays so once the page is quiet."""
    expect_eventually(lambda: read() == (True, None), RECEIVE_SECONDS, f"{page.name} showing no {what}")
    page.barrier()
    exposed, value = read()
    assert exposed and value is None, f"{page.name} shows a {what}: {value!r}"


def new_object_of_kind(page: Chamber, kind: str) -> str:
    object_id = page.new_object_id_of_kind(kind)
    expect_model(page, object_id, lambda obj: obj["kind"] == kind, f"the newest object {page.name} added being a {kind}")
    return object_id


def distinct_colors(count: int) -> list[str]:
    return [f"#{(20 + 13 * i):02x}{(200 - 9 * i):02x}{(40 + 7 * i):02x}" for i in range(count)]


def pick_fill_color(page: Chamber, color: str) -> None:
    page.pick_popover_color(color)
    page.settle()


NICKS = Fragment(r'(?P<nicks>"[^"]*"(?: and "[^"]*")*)')
HANDLE = ENUM("handle", "top-left", "top-right", "bottom-right", "bottom-left")
OTHER_CHAMBER_HELPER = "Elsewhere helper"
SWATCH_MEMORY = 16
PASTEL_COLORS = [
    "#f3cdcd",
    "#edbbbb",
    "#e7acac",
    "#e09e9e",
    "#cdddf3",
    "#bbcfed",
    "#acc5e7",
    "#9ebae0",
    "#f3edcd",
    "#ede4bb",
    "#e7ddac",
    "#e0d59e",
    "#e4cdf3",
    "#d8bbed",
    "#ceace7",
    "#c59ee0",
]
LINE_INKS = [
    "#171310",
    "#2e2822",
    "#6b5b45",
    "#8a7a63",
    "#5e2219",
    "#8c3a2e",
    "#a8553f",
    "#a87a2c",
    "#26323d",
    "#3d5a80",
    "#4f6470",
    "#6f8796",
    "#3b4a28",
    "#5b6b3e",
    "#7a8a55",
    "#5e4a6e",
]


@then(rx("{who}'s render list draws {nick} through {points}", who=WHO(), nick=QUOTED("nick"), points=POINTS))
def _(vtt: Vtt, who: str, nick: str, points: str):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of(nick)
    expected = parse_points(points)

    def drawn() -> bool:
        entry = page.render_entry(object_id)
        assert "path" in entry, f"{nick!r} has no path in {who}'s render list: {entry}"
        path = [(float(p["x"]), float(p["y"])) for p in entry["path"]]
        assert same_points(path, expected), f"{nick!r} is drawn through {path} in {who}'s render list, expected {expected}"
        return True

    expect_eventually(drawn, RECEIVE_SECONDS, f"{nick!r} drawn through {expected} in {who}'s render list")


LINE_STYLE = ENUM("style", "weight", "dash")
CHOICE = ENUM("style", "weight", "dash", "icon")


@when(rx("{who} picks {style} {value} in the popover", who=WHO(), style=CHOICE, value=QUOTED("value")))
@given(rx("{who} picked {style} {value} in the popover", who=WHO(), style=CHOICE, value=QUOTED("value")))
def _(vtt: Vtt, who: str, style: str, value: str):
    page = page_of(vtt, who)
    page.pick_popover_choice(style, value)
    page.settle()


@then(rx("{nick} has {style} {value} in {who}'s model", nick=QUOTED("nick"), style=CHOICE, value=QUOTED("value"), who=WHO()))
def _(vtt: Vtt, nick: str, style: str, value: str, who: str):
    page = page_of(vtt, who)
    expect_model(page, vtt.objects.id_of(nick), lambda obj: obj["props"].get(style) == value, f"{nick!r} with {style} {value!r} in {who}'s model")


@then(rx("{nick} has no icon in {who}'s model", nick=QUOTED("nick"), who=WHO()))
def _(vtt: Vtt, nick: str, who: str):
    page = page_of(vtt, who)
    page.barrier()
    expect_model(page, vtt.objects.id_of(nick), lambda obj: "icon" not in obj["props"], f"{nick!r} without an icon in {who}'s model")


@then(rx("the new POI has icon {icon} in {who}'s model", icon=QUOTED("icon"), who=WHO()))
def _(vtt: Vtt, icon: str, who: str):
    page = page_of(vtt, who)
    expect_model(page, new_object_of_kind(page, "poi"), lambda obj: obj["props"].get("icon") == icon, f"the new POI with icon {icon!r} in {who}'s model")


@then(rx("the new line has {style} {value} in {who}'s model", style=LINE_STYLE, value=QUOTED("value"), who=WHO()))
def _(vtt: Vtt, style: str, value: str, who: str):
    page = page_of(vtt, who)
    expect_model(page, new_object_of_kind(page, "line"), lambda obj: obj["props"].get(style) == value, f"the new line with {style} {value!r} in {who}'s model")


@then(rx("{nick} has decorations {decorations} in {who}'s model", nick=QUOTED("nick"), decorations=QUOTED("decorations"), who=WHO()))
def _(vtt: Vtt, nick: str, decorations: str, who: str):
    page = page_of(vtt, who)
    expected = decorations_of(decorations)
    expect_model(page, vtt.objects.id_of(nick), lambda obj: obj["props"].get("decorations") == expected, f"{nick!r} with decorations {expected} in {who}'s model")


@then(rx("the new line has decorations {decorations} in {who}'s model", decorations=QUOTED("decorations"), who=WHO()))
def _(vtt: Vtt, decorations: str, who: str):
    page = page_of(vtt, who)
    expected = decorations_of(decorations)
    expect_model(page, new_object_of_kind(page, "line"), lambda obj: obj["props"].get("decorations") == expected, f"the new line with decorations {expected} in {who}'s model")


@then(rx("the {style} picker offers {names}", style=CHOICE, names=QUOTED("names")))
def _(vtt: Vtt, style: str, names: str):
    page = sole_page(vtt)
    expected = names.split(", ")
    expect_eventually(lambda: page.popover_choices(style) == expected, RECEIVE_SECONDS, f"the {style} picker offering {expected}")


@when(rx("{who} picks the fill color {color} in the popover", who=WHO(), color=QUOTED("color")))
@given(rx("{who} picked the fill color {color} in the popover", who=WHO(), color=QUOTED("color")))
@when(rx("{who} picks the color {color} in the popover", who=WHO(), color=QUOTED("color")))
@given(rx("{who} picked the color {color} in the popover", who=WHO(), color=QUOTED("color")))
def _(vtt: Vtt, who: str, color: str):
    pick_fill_color(page_of(vtt, who), color)


@given(rx("{who} picked the fill colors {colors} in the popover", who=WHO(), colors=QUOTED("colors")))
def _(vtt: Vtt, who: str, colors: str):
    page = page_of(vtt, who)
    for color in colors.split(", "):
        pick_fill_color(page, color)


@when(rx("{who} picks {n} distinct fill colors in the popover", who=WHO(), n=INT("n")))
def _(vtt: Vtt, ui_memo: JSON, who: str, n: int):
    page = page_of(vtt, who)
    ui_memo["picked"] = distinct_colors(n)
    for color in ui_memo["picked"]:
        pick_fill_color(page, color)


@then(rx("{who}'s recent colors are {colors}", who=WHO(), colors=QUOTED("colors")))
def _(vtt: Vtt, who: str, colors: str):
    page = page_of(vtt, who)
    expected = colors.split(", ")
    expect_eventually(lambda: page.recent_colors() == expected, RECEIVE_SECONDS, f"{who}'s recent colors being {expected}")


@then(rx("{who}'s recent colors are the last {n} picked, newest first", who=WHO(), n=INT("n")))
def _(vtt: Vtt, ui_memo: JSON, who: str, n: int):
    assert n == SWATCH_MEMORY, f"the client remembers {SWATCH_MEMORY} colors, not {n}"
    picked = ui_memo["picked"]
    assert len(picked) > n, f"only {len(picked)} colors were picked, so nothing was forgotten"
    page = page_of(vtt, who)
    expected = list(reversed(picked[-n:]))
    expect_eventually(lambda: page.recent_colors() == expected, RECEIVE_SECONDS, f"{who}'s recent colors being {expected}")


@then(rx("{who}'s swatches are the line inks", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    expect_eventually(lambda: page.recent_colors() == LINE_INKS, RECEIVE_SECONDS, f"{who}'s swatches being the line inks")


@then(rx("{who}'s swatches are {colors} followed by line inks", who=WHO(), colors=QUOTED("colors")))
def _(vtt: Vtt, who: str, colors: str):
    prefix = [color.lower() for color in colors.split(", ")]
    expected = prefix + LINE_INKS[: SWATCH_MEMORY - len(prefix)]
    page = page_of(vtt, who)
    expect_eventually(lambda: page.recent_colors() == expected, RECEIVE_SECONDS, f"{who}'s swatches being {expected}")


@then(rx("{who}'s swatches are the pastel swatches", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    expect_eventually(lambda: page.recent_colors() == PASTEL_COLORS, RECEIVE_SECONDS, f"{who}'s swatches being pastel colors")


@then(rx("{who}'s swatches are {colors} followed by pastel swatches", who=WHO(), colors=QUOTED("colors")))
def _(vtt: Vtt, who: str, colors: str):
    prefix = [color.lower() for color in colors.split(", ")]
    expected = prefix + PASTEL_COLORS[: SWATCH_MEMORY - len(prefix)]
    page = page_of(vtt, who)
    expect_eventually(lambda: page.recent_colors() == expected, RECEIVE_SECONDS, f"{who}'s swatches being {expected}")


@then(rx("{who} has no recent colors", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    expect_eventually(page.recent_colors_present, RECEIVE_SECONDS, f"{who}'s recent colors list present")
    page.barrier()
    remembered = page.recent_colors()
    assert remembered == [], f"{who} remembers colors {remembered}"


@when(rx("{who} clicks the swatch {color}", who=WHO(), color=QUOTED("color")))
def _(vtt: Vtt, who: str, color: str):
    page_of(vtt, who).click_swatch(color)


@when(rx("{who} clicks the default color swatch", who=WHO()))
@given(rx("{who} clicked the default color swatch", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    page.loc("default_color").click()
    page.settle()


@given(rx("{who} picked the fill color {color} in another chamber", who=WHO(), color=QUOTED("color")))
def _(vtt: Vtt, who: str, color: str):
    page = page_of(vtt, who)
    created = vtt.visitor.create_chamber(OTHER_CHAMBER_NAME)
    assert created.status == 201, f"chamber creation failed: {created.status} {created.text}"
    other = ChamberAccess(created.json["id"], created.json["obol"], created.json["url"], OTHER_CHAMBER_NAME)
    vtt.chambers.append(other)

    helper = vtt.member(OTHER_CHAMBER_HELPER)
    joined = helper.join(other)
    assert joined.status == 200, f"the helper could not join the other chamber: {joined.status} {joined.text}"
    shape = objs.poi(x=100, y=100, w=20, h=20)
    added = helper.post_op(objs.add_op(shape))
    assert added.status == 200, f"seeding the other chamber failed: {added.status} {added.text}"

    page.join_chamber(other)
    tab = page.tab_in_chamber(other.path)
    try:
        tab.await_seq(added.seq)
        tab.select([shape["id"]])
        pick_fill_color(tab, color)
        expected = [color] + PASTEL_COLORS[: SWATCH_MEMORY - 1]
        expect_eventually(lambda: tab.recent_colors() == expected, RECEIVE_SECONDS, f"{who}'s other chamber remembering {color}")
    finally:
        tab.close()

    page.reload()


@then(rx("{nick} has color {color} in {who}'s model", nick=QUOTED("nick"), color=QUOTED("color"), who=WHO()))
def _(vtt: Vtt, nick: str, color: str, who: str):
    expect_model(page_of(vtt, who), vtt.objects.id_of(nick), lambda obj: str(obj["props"].get("color", "")).lower() == color.lower(), f"{nick!r} colored {color} in {who}'s model")


@then(rx("{nick} has font size {size} in {who}'s model", nick=QUOTED("nick"), size=NUM("size"), who=WHO()))
def _(vtt: Vtt, nick: str, size: float, who: str):
    expect_model(page_of(vtt, who), vtt.objects.id_of(nick), lambda obj: approx(float(obj["props"].get("size", 0)), size), f"{nick!r} sized {size} in {who}'s model")


@when(rx("{who} clicks {nicks} with the {tool} tool", who=WHO(), nicks=NICKS, tool=TOOL))
def _(vtt: Vtt, who: str, nicks: str, tool: str):
    page = page_of(vtt, who)
    for nick in re.findall(r'"([^"]*)"', nicks):
        page.click_object_with_tool(tool, vtt.objects.id_of(nick))


@when(rx("{who} shift-clicks {nick} with the {tool} tool", who=WHO(), nick=QUOTED("nick"), tool=TOOL))
def _(vtt: Vtt, who: str, nick: str, tool: str):
    page_of(vtt, who).click_object_with_tool(tool, vtt.objects.id_of(nick), shift=True)


@given(rx("{who} switched to the {other} tool and back to the {tool} tool", who=WHO(), other=OBJECT_WORD("other", *TOOLS), tool=TOOL))
def _(vtt: Vtt, who: str, other: str, tool: str):
    page = page_of(vtt, who)
    page.select_tool(other)
    expect_eventually(lambda: page.tool() == other, RECEIVE_SECONDS, f"{who}'s {other} tool becoming active")
    page.select_tool(tool)
    expect_eventually(lambda: page.tool() == tool, RECEIVE_SECONDS, f"{who}'s {tool} tool becoming active again")


@then(rx("the selection is the new {kind}", kind=OBJECT_WORD("kind", "room", "line", "poi", "note", "image")))
def _(vtt: Vtt, kind: str):
    page = sole_page(vtt)
    object_id = new_object_of_kind(page, kind)
    expect_eventually(lambda: page.selection() == [object_id], RECEIVE_SECONDS, f"the selection being only the new {kind}")


@when(rx("{who} holds a box with the {tool} tool from {start} to {end} without releasing", who=WHO(), tool=DRAWING_TOOL, start=POINT("sx", "sy"), end=POINT("ex", "ey")))
def _(vtt: Vtt, who: str, tool: str, sx: float, sy: float, ex: float, ey: float):
    page_of(vtt, who).drag_box(tool, (sx, sy), (ex, ey), intermediate=DRAG_INTERMEDIATE, hold=True)


@when(rx("{who} holds the {handle} handle of {nick} at {to} without releasing", who=WHO(), handle=HANDLE, nick=QUOTED("nick"), to=POINT()))
def _(vtt: Vtt, who: str, handle: str, nick: str, x: float, y: float):
    page_of(vtt, who).drag_handle(vtt.objects.id_of(nick), handle, (x, y), intermediate=DRAG_INTERMEDIATE, hold=True)


@when(rx("{who} releases the mouse", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).release_mouse()


@then(rx("{who}'s size readout shows {text}", who=WHO(), text=QUOTED("text")))
def _(vtt: Vtt, who: str, text: str):
    page = page_of(vtt, who)

    def shown() -> bool:
        exposed, readout = page.size_readout()
        assert exposed, "UI contract: window.__vtt.sizeReadout is not exposed"
        if readout is None or readout.get("text") != text:
            return False
        assert all(isinstance(readout.get(axis), (int, float)) for axis in ("x", "y")), f"the size readout has no world position: {readout}"
        return True

    expect_eventually(shown, RECEIVE_SECONDS, f"{who}'s size readout showing {text!r}")


@then(rx("{who} shows no size readout", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    expect_absent_seam(page, page.size_readout, "size readout")


@then("nothing is selected")
def _(vtt: Vtt):
    page = sole_page(vtt)
    page.barrier()
    expect_eventually(lambda: page.selection() == [], RECEIVE_SECONDS, "the selection being empty")


@when(rx("{who} clicks points {clicked} with the {tool} tool", who=WHO(), clicked=CLICKED(), tool=BOX_TOOL))
@given(rx("{who} clicked points {clicked} with the {tool} tool", who=WHO(), clicked=CLICKED(), tool=BOX_TOOL))
def _(vtt: Vtt, who: str, clicked: str, tool: str):
    page_of(vtt, who).click_points_with_tool(tool, parse_points(clicked))


@when(rx("{who} double-clicks {at} with the {tool} tool", who=WHO(), at=POINT(), tool=BOX_TOOL))
def _(vtt: Vtt, who: str, x: float, y: float, tool: str):
    page_of(vtt, who).double_click_with_tool(tool, (x, y))


@then(rx("{who} is drawing a polygon through {points}", who=WHO(), points=POINTS))
def _(vtt: Vtt, who: str, points: str):
    page = page_of(vtt, who)
    expected = parse_points(points)

    def drawing() -> bool:
        exposed, vertices = page.drawing()
        assert exposed, "UI contract: window.__vtt.drawing is not exposed"
        assert vertices is not None, f"{who} is drawing no polygon, expected one through {expected}"
        assert same_points(vertices, expected), f"{who} is drawing through {vertices}, expected {expected}"
        return True

    expect_eventually(drawing, RECEIVE_SECONDS, f"{who} drawing a polygon through {expected}")


@then(rx("{who} is drawing no polygon", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    expect_absent_seam(page, page.drawing, "polygon being drawn")


@then(rx("{who}'s render list outlines the new {kind} through {points}", who=WHO(), kind=BOX_TOOL_KIND, points=POINTS))
def _(vtt: Vtt, who: str, kind: str, points: str):
    page = page_of(vtt, who)
    expected = parse_points(points)
    object_id = new_object_of_kind(page, kind)

    def outlined() -> bool:
        outline = page.render_outline(object_id)
        assert outline is not None, f"the new {kind} has no outline in {who}'s render list: {page.render_entry(object_id)}"
        assert same_points(outline, expected), f"the new {kind} is outlined through {outline} in {who}'s render list, expected {expected}"
        return True

    expect_eventually(outlined, RECEIVE_SECONDS, f"the new {kind} outlined through {expected} in {who}'s render list")


@then(rx("the new {kind} has points {points} in {who}'s model", kind=BOX_TOOL_KIND, points=POINTS, who=WHO()))
def _(vtt: Vtt, kind: str, points: str, who: str):
    page = page_of(vtt, who)
    expected = parse_points(points)
    expect_model(page, new_object_of_kind(page, kind), lambda obj: points_match(obj["props"].get("points"), expected, TOLERANCE), f"the new {kind} with points {expected} in {who}'s model")


@then(rx("{nick} has points {points} in {who}'s model", nick=QUOTED("nick"), points=POINTS, who=WHO()))
def _(vtt: Vtt, nick: str, points: str, who: str):
    expected = parse_points(points)
    expect_model(page_of(vtt, who), vtt.objects.id_of(nick), lambda obj: points_match(obj["props"].get("points"), expected, TOLERANCE), f"{nick!r} with points {expected} in {who}'s model")


@then(rx("{nick} has {n} points in {who}'s model", nick=QUOTED("nick"), n=INT("n"), who=WHO()))
def _(vtt: Vtt, nick: str, n: int, who: str):
    expect_model(page_of(vtt, who), vtt.objects.id_of(nick), lambda obj: len(obj["props"].get("points") or []) == n, f"{nick!r} with {n} points in {who}'s model")


@then(rx("{nick} has no points in {who}'s model", nick=QUOTED("nick"), who=WHO()))
def _(vtt: Vtt, nick: str, who: str):
    page = page_of(vtt, who)
    page.barrier()
    expect_model(page, vtt.objects.id_of(nick), lambda obj: "points" not in obj["props"], f"{nick!r} without points in {who}'s model")


@when(rx("{who} drags the vertex of {nick} at {at} to {to}", who=WHO(), nick=QUOTED("nick"), at=POINT("ax", "ay"), to=POINT("tx", "ty")))
def _(vtt: Vtt, who: str, nick: str, ax: float, ay: float, tx: float, ty: float):
    page_of(vtt, who).drag_vertex(vtt.objects.id_of(nick), (ax, ay), (tx, ty), intermediate=DRAG_INTERMEDIATE)


@given(rx("{who} dragged the vertex of {nick} at {at} to {to}", who=WHO(), nick=QUOTED("nick"), at=POINT("ax", "ay"), to=POINT("tx", "ty")))
def _(vtt: Vtt, who: str, nick: str, ax: float, ay: float, tx: float, ty: float):
    page = page_of(vtt, who)
    before = page.undo_depth()
    page.drag_vertex(vtt.objects.id_of(nick), (ax, ay), (tx, ty), intermediate=DRAG_INTERMEDIATE)
    expect_eventually(lambda: page.undo_depth() == before + 1, RECEIVE_SECONDS, f"{who}'s vertex drag of {nick!r} landing as an undo step")


@when(rx("{who} drags the edge handle of {nick} at {at} to {to}", who=WHO(), nick=QUOTED("nick"), at=POINT("ax", "ay"), to=POINT("tx", "ty")))
def _(vtt: Vtt, who: str, nick: str, ax: float, ay: float, tx: float, ty: float):
    page_of(vtt, who).drag_edge_handle(vtt.objects.id_of(nick), (ax, ay), (tx, ty), intermediate=DRAG_INTERMEDIATE)


@when(rx("{who} double-clicks the vertex of {nick} at {at}", who=WHO(), nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    page = page_of(vtt, who)
    page.double_click_vertex(vtt.objects.id_of(nick), (x, y))
    page.settle()


@when(rx("{who} types label {text} in the popover", who=WHO(), text=QUOTED("text")))
@given(rx("{who} typed label {text} in the popover", who=WHO(), text=QUOTED("text")))
def _(vtt: Vtt, who: str, text: str):
    page = page_of(vtt, who)
    page.set_popover_label(text)
    page.settle()


@when(rx("{who} drags the label of {nick} by {delta}", who=WHO(), nick=QUOTED("nick"), delta=POINT("dx", "dy")))
def _(vtt: Vtt, who: str, nick: str, dx: float, dy: float):
    page_of(vtt, who).drag_label(vtt.objects.id_of(nick), (dx, dy), intermediate=DRAG_INTERMEDIATE)


@then(rx("{nick} has label {text} in {who}'s model", nick=QUOTED("nick"), text=QUOTED("text"), who=WHO()))
def _(vtt: Vtt, nick: str, text: str, who: str):
    expect_model(page_of(vtt, who), vtt.objects.id_of(nick), lambda obj: obj["props"].get("label") == text, f"{nick!r} labelled {text!r} in {who}'s model")


@then(rx("{nick} has label offset {offset} in {who}'s model", nick=QUOTED("nick"), offset=POINT("dx", "dy"), who=WHO()))
def _(vtt: Vtt, nick: str, dx: float, dy: float, who: str):
    def offset_by(obj: JSON) -> bool:
        found = label_offset_of(obj)
        return found is not None and approx(found["dx"], dx) and approx(found["dy"], dy)

    expect_model(page_of(vtt, who), vtt.objects.id_of(nick), offset_by, f"{nick!r} with label offset ({dx}, {dy}) in {who}'s model")


@then(rx("{nick} has no label offset in {who}'s model", nick=QUOTED("nick"), who=WHO()))
def _(vtt: Vtt, nick: str, who: str):
    page = page_of(vtt, who)
    page.barrier()
    expect_model(page, vtt.objects.id_of(nick), lambda obj: label_offset_of(obj) is None, f"{nick!r} without a label offset in {who}'s model")


def world_bends(page: Chamber, line: JSON) -> list[Point]:
    x, y = page.world_anchor(line)
    return [(x + float(b["dx"]), y + float(b["dy"])) for b in line["props"].get("bends") or []]


def bends_are(page: Chamber, expected: list[Point]) -> Callable[[JSON], bool]:
    return lambda line: same_points(world_bends(page, line), expected)


@then(rx("{nick} has bends at {points} in {who}'s model", nick=QUOTED("nick"), points=POINTS, who=WHO()))
def _(vtt: Vtt, nick: str, points: str, who: str):
    expected = parse_points(points)
    page = page_of(vtt, who)
    expect_model(page, vtt.objects.id_of(nick), bends_are(page, expected), f"{nick!r} with bends at {expected} in {who}'s model")


@then(rx("{nick} has no bends in {who}'s model", nick=QUOTED("nick"), who=WHO()))
def _(vtt: Vtt, nick: str, who: str):
    page = page_of(vtt, who)
    page.barrier()
    expect_model(page, vtt.objects.id_of(nick), bends_are(page, []), f"{nick!r} without bends in {who}'s model")


@then(rx("the new line has bends at {points} in {who}'s model", points=POINTS, who=WHO()))
def _(vtt: Vtt, points: str, who: str):
    page = page_of(vtt, who)
    expected = parse_points(points)
    expect_model(page, new_object_of_kind(page, "line"), bends_are(page, expected), f"the new line with bends at {expected} in {who}'s model")


@then(rx("the new line has no bends in {who}'s model", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    page.barrier()
    expect_model(page, new_object_of_kind(page, "line"), bends_are(page, []), f"the new line without bends in {who}'s model")


@then(rx("the new line has bends in {who}'s model", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    expect_model(page, new_object_of_kind(page, "line"), lambda line: len(world_bends(page, line)) > 0, f"the new line with bends in {who}'s model")


@when(rx("{who} drags with the line tool through {points}", who=WHO(), points=CLICKED("points")))
def _(vtt: Vtt, ui_memo: JSON, who: str, points: str):
    ui_memo["stroke"] = page_of(vtt, who).draw_stroke("line", parse_points(points), intermediate=STROKE_INTERMEDIATE)


@then(rx("{who}'s render list draws the new line within {pixels} screen pixels of the stroke", who=WHO(), pixels=NUM("pixels")))
def _(vtt: Vtt, ui_memo: JSON, who: str, pixels: float):
    page = page_of(vtt, who)
    stroke: list[Point] = ui_memo["stroke"]
    object_id = new_object_of_kind(page, "line")

    def near_stroke() -> bool:
        path = page.render_path(object_id)
        reach = pixels / page.pixels_per_unit()
        far = [(p, round(curves.distance_to_path(p, path), 2)) for p in stroke if curves.distance_to_path(p, path) > reach]
        assert not far, f"the new line is drawn farther than {pixels} screen pixels from the stroke at {far[:5]}: {path}"
        return True

    expect_eventually(near_stroke, RECEIVE_SECONDS, f"the new line drawn within {pixels} screen pixels of the stroke")


@when(rx("{who} drags the bend of {nick} at {at} to {to}", who=WHO(), nick=QUOTED("nick"), at=POINT("ax", "ay"), to=POINT("tx", "ty")))
@given(rx("{who} dragged the bend of {nick} at {at} to {to}", who=WHO(), nick=QUOTED("nick"), at=POINT("ax", "ay"), to=POINT("tx", "ty")))
def _(vtt: Vtt, who: str, nick: str, ax: float, ay: float, tx: float, ty: float):
    page_of(vtt, who).drag_bend(vtt.objects.id_of(nick), (ax, ay), (tx, ty), intermediate=DRAG_INTERMEDIATE)


@when(rx("{who} double-clicks the bend of {nick} at {at}", who=WHO(), nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    page_of(vtt, who).double_click_bend(vtt.objects.id_of(nick), (x, y))


@when(rx("{who} drags the span handle of {nick} at {at} to {to}", who=WHO(), nick=QUOTED("nick"), at=POINT("ax", "ay"), to=POINT("tx", "ty")))
def _(vtt: Vtt, who: str, nick: str, ax: float, ay: float, tx: float, ty: float):
    page_of(vtt, who).drag_span_handle(vtt.objects.id_of(nick), (ax, ay), (tx, ty), intermediate=DRAG_INTERMEDIATE)


@when(rx("{who} drags the span handle of {nick} nearest {near} to {to}", who=WHO(), nick=QUOTED("nick"), near=POINT("nx", "ny"), to=POINT("tx", "ty")))
def _(vtt: Vtt, who: str, nick: str, nx: float, ny: float, tx: float, ty: float):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of(nick)
    page.select([object_id])
    middle = min(page.span_middles(object_id), key=lambda point: curves.distance(point, (nx, ny)))
    page.drag_span_handle(object_id, middle, (tx, ty), intermediate=DRAG_INTERMEDIATE)


@when(rx("{who} drags from the middle of the first span of {nick} to {to}", who=WHO(), nick=QUOTED("nick"), to=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    page = page_of(vtt, who)
    middle = page.span_middles(vtt.objects.id_of(nick))[0]
    page.drag(middle, (x, y), intermediate=DRAG_INTERMEDIATE)


@then(rx("{who} sent no op giving {nick} more than {n} bends", who=WHO(), nick=QUOTED("nick"), n=INT("n")))
def _(vtt: Vtt, who: str, nick: str, n: int):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of(nick)
    page.barrier()
    sent = objs.flattened(page.sent_ops())
    assert sent, f"{who} sent no op during the gesture, so nothing shows whether a bend could be added"
    grown = [op for op in sent if op.get("id") == object_id and len(((op.get("patch") or {}).get("props") or {}).get("bends") or []) > n]
    assert not grown, f"{who} sent ops giving {nick!r} more than {n} bends: {grown}"


@when(rx("{who} drags from the middle of the first edge of {nick} to {to}", who=WHO(), nick=QUOTED("nick"), to=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    page = page_of(vtt, who)
    outline = page.render_outline(vtt.objects.id_of(nick))
    assert outline and len(outline) >= 2, f"{nick!r} has no polygon outline in {who}'s render list: {outline}"
    page.drag(edge_middles(outline)[0], (x, y), intermediate=DRAG_INTERMEDIATE)


@then(rx("{who} sent no op giving {nick} more than {n} points", who=WHO(), nick=QUOTED("nick"), n=INT("n")))
def _(vtt: Vtt, who: str, nick: str, n: int):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of(nick)
    page.barrier()
    sent = objs.flattened(page.sent_ops())
    assert sent, f"{who} sent no op during the gesture, so nothing shows whether a vertex could be added"
    grown = [op for op in sent if op.get("id") == object_id and len(((op.get("patch") or {}).get("props") or {}).get("points") or []) > n]
    assert not grown, f"{who} sent ops giving {nick!r} more than {n} points: {grown}"


def edge_middles(outline: list[Point]) -> list[Point]:
    return [((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) for a, b in zip(outline, outline[1:] + outline[:1])]


def handle_near(handles: list[Point], at: Point) -> Point | None:
    return next((handle for handle in handles if math.dist(handle, at) <= HANDLE_TOLERANCE), None)


def expect_vertex_handles(page: Chamber, nick: str, object_id: str) -> list[Point]:
    """Wait until a handle sits at every vertex of the object's outline, and return the handles."""

    def shown() -> list[Point]:
        outline = page.render_outline(object_id)
        assert outline, f"{nick!r} has no polygon outline in {page.name}'s render list"
        handles = page.handles()
        bare = [vertex for vertex in outline if handle_near(handles, vertex) is None]
        assert not bare, f"{page.name}'s board shows no vertex handle at {len(bare)} of {len(outline)} vertices of {nick!r}, first at {bare[0]}; handles: {handles}"
        return handles

    return expect_eventually(shown, RECEIVE_SECONDS, f"a vertex handle at each vertex of {nick!r} on {page.name}'s board")


@then(rx("{who}'s board shows a vertex handle at each vertex of {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    expect_vertex_handles(page_of(vtt, who), nick, vtt.objects.id_of(nick))


@then(rx("{who}'s board shows no edge handles on {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of(nick)
    expect_vertex_handles(page, nick, object_id)
    page.barrier()
    handles = page.handles()
    outline = page.render_outline(object_id) or []
    shown = [(middle, handle) for middle in edge_middles(outline) if (handle := handle_near(handles, middle)) is not None]
    assert not shown, f"{who}'s board shows {len(shown)} edge handles on {nick!r}, first at {shown[0][1]} for the edge middle {shown[0][0]}"


@when(rx("{who} drags {nick} by {delta}", who=WHO(), nick=QUOTED("nick"), delta=POINT("dx", "dy")))
def _(vtt: Vtt, who: str, nick: str, dx: float, dy: float):
    page_of(vtt, who).drag_by(vtt.objects.id_of(nick), (dx, dy), intermediate=DRAG_INTERMEDIATE)


@then(rx("the new line's ends are at {first} and {last}", first=POINT("fx", "fy"), last=POINT("lx", "ly")))
def _(vtt: Vtt, fx: float, fy: float, lx: float, ly: float):
    page = sole_page(vtt)
    object_id = new_object_of_kind(page, "line")

    def at_ends() -> bool:
        start, end = page.render_end(object_id, 0), page.render_end(object_id, -1)
        return all(approx(a, b) for a, b in zip([*start, *end], [fx, fy, lx, ly]))

    expect_eventually(at_ends, RECEIVE_SECONDS, f"the new line running from ({fx}, {fy}) to ({lx}, {ly})")


@then(rx("the new line's {which} end is attached to {target}", which=END_WORD, target=QUOTED("target")))
def _(vtt: Vtt, which: str, target: str):
    page = sole_page(vtt)
    expected = vtt.objects.id_of(target)
    expect_line_end(page, page.new_object_id(), which, lambda end, line: is_attached_to(end, expected), f"the {which} end of the new line attached to {target!r}")


@then(rx("the new POI is a child of {parent} in {who}'s model", parent=QUOTED("parent"), who=WHO()))
def _(vtt: Vtt, parent: str, who: str):
    page = page_of(vtt, who)
    expected = vtt.objects.id_of(parent)
    expect_model(page, new_object_of_kind(page, "poi"), lambda obj: obj.get("parent") == expected, f"the new POI a child of {parent!r} in {who}'s model")


@then(rx("the {picker} picker offers {names}", picker=ENUM("picker", "shape"), names=QUOTED("names")))
def _(vtt: Vtt, picker: str, names: str):
    page = sole_page(vtt)
    expected = names.split(", ")
    expect_eventually(lambda: page.popover_options(f"popover.{picker}") == expected, RECEIVE_SECONDS, f"the {picker} picker offering {expected}")


POPOVER_OPTION = ENUM("option", "w", "h", "size", "shape", "icon", "color", "weight", "dash", "double", "crossed")


@then(rx("the popover shows only {options}", options=QUOTED("options")))
def _(vtt: Vtt, options: str):
    page = sole_page(vtt)
    expected = options.split(", ")
    page.barrier()
    expect_eventually(lambda: page.popover_parts_shown() == expected, RECEIVE_SECONDS, f"the popover showing only {expected}, found {page.popover_parts_shown()}")


@then(rx("the popover is titled {title}", title=QUOTED("title")))
def _(vtt: Vtt, title: str):
    page = sole_page(vtt)
    page.barrier()
    expect_eventually(lambda: page.popover_title() == title.casefold(), RECEIVE_SECONDS, f"the popover titled {title!r}, found {page.popover_title()!r}")


@then(rx("the popover names the layer {layer}", layer=QUOTED("layer")))
def _(vtt: Vtt, layer: str):
    page = sole_page(vtt)
    page.barrier()
    expect_eventually(lambda: page.popover_layers() == [layer.casefold()], RECEIVE_SECONDS, f"the popover naming the layer {layer!r}, found {page.popover_layers()}")


@then("the popover names no layer")
def _(vtt: Vtt):
    page = sole_page(vtt)
    page.barrier()
    expect_eventually(page.popover_visible, RECEIVE_SECONDS, "the popover showing")
    assert page.popover_title() is not None, "the popover has no title to stand under"
    assert page.popover_layers() == [], f"the popover naming no layer, found {page.popover_layers()}"


@then(rx("the popover's layer has the tooltip {tooltip}", tooltip=QUOTED("tooltip")))
def _(vtt: Vtt, tooltip: str):
    page = sole_page(vtt)
    page.barrier()
    expect_eventually(lambda: page.popover_layer_tooltips() == [tooltip], RECEIVE_SECONDS, f"the popover's layer with the tooltip {tooltip!r}, found {page.popover_layer_tooltips()}")


@then("the popover is hidden")
def _(vtt: Vtt):
    page = sole_page(vtt)
    page.barrier()
    expect_eventually(lambda: not page.popover_visible(), RECEIVE_SECONDS, "the popover being hidden")


@then(rx("the popover shows {option} {value}", option=POPOVER_OPTION, value=QUOTED("value")))
def _(vtt: Vtt, option: str, value: str):
    page = sole_page(vtt)
    expect_eventually(lambda: page.popover_visible() and page.popover_value(option).lower() == value.lower(), RECEIVE_SECONDS, f"the popover showing {option} {value!r}")


@then(rx("the new {kind} has shape {shape} in {who}'s model", kind=KIND, shape=QUOTED("shape"), who=WHO()))
def _(vtt: Vtt, kind: str, shape: str, who: str):
    page = page_of(vtt, who)
    expect_model(page, new_object_of_kind(page, kind), lambda obj: obj["props"].get("shape") == shape, f"the new {kind} shaped {shape!r} in {who}'s model")


@then(rx("the new {kind} has color {color} in {who}'s model", kind=KIND, color=QUOTED("color"), who=WHO()))
def _(vtt: Vtt, kind: str, color: str, who: str):
    page = page_of(vtt, who)
    expect_model(page, new_object_of_kind(page, kind), lambda obj: str(obj["props"].get("color", "")).lower() == color.lower(), f"the new {kind} colored {color} in {who}'s model")


OFF_THE_BOARD = (1, 1)


def press_copy(vtt: Vtt, who: str) -> None:
    page = page_of(vtt, who)
    page.press_key("Control+c")
    page.settle()


def press_paste(vtt: Vtt, who: str, at: Point | None) -> None:
    """Ctrl+V, with the pointer first moved to world `at` when given; each added object becomes `the new <kind>`."""
    page = page_of(vtt, who)
    before = len(page.sent_ops(since_mark=False))
    if at is not None:
        page.move(at)
    page.press_key("Control+v")
    page.await_clock_disarm()
    page.settle()
    for op in objs.flattened(page.sent_ops(since_mark=False)[before:]):
        if op["type"] == "add":
            vtt.objects.adopt(f"the new {op['object']['kind']}", op["object"]["id"])


@given(rx("{who} pressed Ctrl+C", who=WHO()))
@when(rx("{who} presses Ctrl+C", who=WHO()))
def _(vtt: Vtt, who: str):
    press_copy(vtt, who)


def press_duplicate(vtt: Vtt, who: str) -> None:
    """Ctrl+D, duplicating the selection; each added object becomes `the new <kind>`."""
    page = page_of(vtt, who)
    before = len(page.sent_ops(since_mark=False))
    page.press_key("Control+d")
    page.settle()
    for op in objs.flattened(page.sent_ops(since_mark=False)[before:]):
        if op["type"] == "add":
            vtt.objects.adopt(f"the new {op['object']['kind']}", op["object"]["id"])


@given(rx("{who} pressed Ctrl+D", who=WHO()))
@when(rx("{who} presses Ctrl+D", who=WHO()))
def _(vtt: Vtt, who: str):
    press_duplicate(vtt, who)


@given(rx("{who} pressed Ctrl+V with the pointer at {at}", who=WHO(), at=POINT()))
@when(rx("{who} presses Ctrl+V with the pointer at {at}", who=WHO(), at=POINT()))
def _(vtt: Vtt, who: str, x: float, y: float):
    press_paste(vtt, who, (x, y))


@when(rx("{who} presses Ctrl+V", who=WHO()))
def _(vtt: Vtt, who: str):
    press_paste(vtt, who, None)


@given(rx("{who} moved the pointer off the board", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).page.mouse.move(*OFF_THE_BOARD)


@given(rx("{who} reloaded the page", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).reload()


@then(rx("the new note has size {size} in {who}'s model", size=SIZE(), who=WHO()))
def _(vtt: Vtt, w: float, h: float, who: str):
    page = page_of(vtt, who)
    expect_model(page, new_object_of_kind(page, "note"), lambda obj: approx(obj["w"], w) and approx(obj["h"], h), f"the new note sized ({w}, {h}) in {who}'s model")


@then(rx("the new note is a child of the new room in {who}'s model", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    room = page.new_object_id_of_kind("room")
    expect_model(page, new_object_of_kind(page, "note"), lambda obj: obj.get("parent") == room, f"the new note a child of the new room in {who}'s model")


@then(rx("the {which} end of the new line is Free in {who}'s model", which=END_WORD, who=WHO()))
def _(vtt: Vtt, which: str, who: str):
    page = page_of(vtt, who)
    expect_line_end(page, new_object_of_kind(page, "line"), which, lambda end, line: is_free(end), f"the {which} end of the new line Free in {who}'s model")


@then(rx("{who}'s model holds {n} objects", who=WHO(), n=INT("n")))
def _(vtt: Vtt, who: str, n: int):
    page = page_of(vtt, who)
    expect_eventually(lambda: len(page.model_objects()) == n, RECEIVE_SECONDS, f"{who}'s model holding {n} objects")


def help_page(vtt: Vtt, who: str) -> Chamber:
    page = page_of(vtt, who)
    page.open_help()
    expect_eventually(page.help_visible, RECEIVE_SECONDS, "the help being open")
    return page


@given(rx("{who} opened the help", who=WHO()))
def _(vtt: Vtt, who: str):
    help_page(vtt, who)


@given(rx("{who} opened the help from the keyboard", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    page.open_help_from_keyboard()
    expect_eventually(page.help_visible, RECEIVE_SECONDS, f"{who}'s help opening from the keyboard")


@given(rx("{who} moved the keyboard focus to the chamber name field", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).focus_chamber_name()


@when(rx("{who} clicks the help button", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).open_help()


@when(rx("{who} clicks the help's close button", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).close_help()


@then(rx("{who}'s top bar has a help button", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    expect_eventually(lambda: page.top_bar_has_button("help"), RECEIVE_SECONDS, f"{who}'s top bar holding a help button")


@then("the toolbar has no help, undo or redo button")
def _(vtt: Vtt):
    page = sole_page(vtt)
    page.barrier()
    for name in ("help", "undo", "redo"):
        assert not page.toolbar_has_button(name), f"the toolbar still has a {name} button"


@then("the help is open")
def _(vtt: Vtt):
    expect_eventually(sole_page(vtt).help_visible, RECEIVE_SECONDS, "the help being open")


@then("the help shows the server's version")
def _(vtt: Vtt):
    page = sole_page(vtt)
    shown = f"cudgelvtt {binary_version()}"
    expect_eventually(page.help_visible, RECEIVE_SECONDS, "the help being open")
    expect_eventually(lambda: page.help_shows_text(shown), RECEIVE_SECONDS, f"the help showing {shown!r}")


@then("the visitor sees the server's version")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    shown = f"cudgelvtt {binary_version()}"
    expect_eventually(lambda: page.shows_text(shown), RECEIVE_SECONDS, f"the visitor's page showing {shown!r}")


@given(rx("a server whose landing source is {url}", url=QUOTED("url")))
def _(vtt: Vtt, url: str):
    vtt.server.configure("landing.source_url", url)


@given("a server with an empty landing source")
def _(vtt: Vtt):
    vtt.server.configure("landing.source_url", "")


@given("the visitor created a chamber there")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    page.create_chamber_from_landing()
    expect_eventually(lambda: OBOL.search(page.obol_text()), RECEIVE_SECONDS, "an obol appearing in the obol region")


@then(rx("the {where} links to {url} reading {text}", where=ENUM("where", "landing page", "obol reveal page", "chamber join page"), url=QUOTED("url"), text=QUOTED("text")))
def _(vtt: Vtt, where: str, url: str, text: str):
    page = vtt.chamber_page(VISITOR)
    if where == "landing page":
        assert page.path == "/", f"the visitor is at {page.path}, not the landing page"
    elif where == "obol reveal page":
        assert page.path == _revealed_chamber_path(vtt) + "/reveal", f"the visitor is at {page.path}, not the obol reveal page"
        assert page.loc("landing.obol").is_visible(), "the visitor's page shows no obol"
    else:
        assert page.path == vtt.current_chamber.path + "/join", f"the visitor is at {page.path}, not the chamber join page"
        assert page.loc("join.obol").is_visible(), "the visitor's page shows no Obol field"
    expect_eventually(lambda: page.source_links() == [(url, text)], RECEIVE_SECONDS, f"one source link to {url!r} reading {text!r}, not {page.source_links()}")


@then("the visitor's page shows no source link")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    shown = f"cudgelvtt {binary_version()}"
    expect_eventually(lambda: page.shows_text(shown), RECEIVE_SECONDS, f"the visitor's page showing {shown!r}")
    assert page.source_links() == [], f"the visitor's page shows source links {page.source_links()}"


@given("the visitor typed an obol without entering it")
def _(vtt: Vtt, ui_memo: JSON):
    page = vtt.chamber_page(VISITOR)
    page.loc("join.obol").fill(TYPED_OBOL)
    ui_memo["typed_obol"] = TYPED_OBOL


@when("the visitor follows the source link")
def _(vtt: Vtt, ui_memo: JSON):
    page = vtt.chamber_page(VISITOR)
    ui_memo["source_from"] = page.page.url
    ui_memo["source_tab"] = page.follow_source_link()


@then(rx("{url} opens in a new tab", url=QUOTED("url")))
def _(vtt: Vtt, ui_memo: JSON, url: str):
    tab = ui_memo["source_tab"]
    assert tab.url == url, f"the new tab is at {tab.url!r}, not {url!r}"
    page = vtt.chamber_page(VISITOR)
    page.page.wait_for_timeout(1)
    assert page.page.url == ui_memo["source_from"], f"the visitor's tab moved from {ui_memo['source_from']} to {page.page.url}"


@then("the visitor's obol field still holds the typed obol")
def _(vtt: Vtt, ui_memo: JSON):
    held = vtt.chamber_page(VISITOR).loc("join.obol").input_value()
    assert held == ui_memo["typed_obol"], f"the obol field holds {held!r}, not {ui_memo['typed_obol']!r}"


def unfold_privacy(vtt: Vtt) -> None:
    page = vtt.chamber_page(VISITOR)
    expect_eventually(page.privacy_label_shown, RECEIVE_SECONDS, "the visitor's page showing the privacy label")
    page.mark_document()
    page.toggle_privacy()


@given("the visitor unfolded the privacy disclosure")
def _(vtt: Vtt):
    unfold_privacy(vtt)
    page = vtt.chamber_page(VISITOR)
    expect_eventually(lambda: page.privacy_guarantees() != [], RECEIVE_SECONDS, "the privacy disclosure unfolding")


@when("the visitor unfolds the privacy disclosure")
def _(vtt: Vtt, ui_memo: JSON):
    ui_memo["privacy_from"] = vtt.chamber_page(VISITOR).page.url
    unfold_privacy(vtt)


@when("the visitor folds the privacy disclosure")
def _(vtt: Vtt):
    vtt.chamber_page(VISITOR).toggle_privacy()


@then("the privacy disclosure shows these guarantees:")
def _(vtt: Vtt, datatable: list[list[str]]):
    expected = [row[0] for row in datatable[1:]]
    page = vtt.chamber_page(VISITOR)
    expect_eventually(lambda: page.privacy_guarantees() == expected, RECEIVE_SECONDS, f"the privacy disclosure showing {expected}, not {page.privacy_guarantees()}")


@then("the privacy disclosure shows the same guarantees as the landing page's")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    landing = Chamber.open_landing(vtt, "landing")
    try:
        expect_eventually(landing.privacy_label_shown, RECEIVE_SECONDS, "the landing page showing the privacy label")
        landing.toggle_privacy()
        expect_eventually(lambda: landing.privacy_guarantees() != [], RECEIVE_SECONDS, "the landing page's privacy disclosure unfolding")
        expected = landing.privacy_guarantees()
    finally:
        landing.close()
    expect_eventually(lambda: page.privacy_guarantees() == expected, RECEIVE_SECONDS, f"the chamber join page's privacy disclosure showing {expected}, not {page.privacy_guarantees()}")


@then("the visitor is still on the same page")
def _(vtt: Vtt, ui_memo: JSON):
    page = vtt.chamber_page(VISITOR)
    expect_eventually(lambda: page.privacy_guarantees() != [], RECEIVE_SECONDS, "the privacy disclosure unfolding")
    assert page.page.url == ui_memo["privacy_from"], f"the visitor's tab moved from {ui_memo['privacy_from']} to {page.page.url}"
    assert page.document_marked(), "the visitor's page was reloaded or replaced"
    assert len(page.context.pages) == 1, f"the visitor has {len(page.context.pages)} tabs open"


PAGE_OWNER = Fragment(rf"(?P<who>the visitor|{'|'.join(CAST)})")
LOCAL_SCHEMES = ("blob:", "data:")


@then(rx("{who}'s page requested nothing from another origin", who=PAGE_OWNER))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(VISITOR if who == "the visitor" else who)
    time.sleep(QUIET_SECONDS)
    origin = vtt.server.base
    requested = list(page.requested_urls)
    assert requested, f"{who}'s page made no request"
    elsewhere = [url for url in requested if not url.startswith(LOCAL_SCHEMES) and urlsplit(url)._replace(path="", query="", fragment="").geturl() != origin]
    assert not elsewhere, f"{who}'s page requested from another origin: {elsewhere}"


@then("the help is closed")
def _(vtt: Vtt):
    page = sole_page(vtt)
    expect_eventually(lambda: not page.help_visible(), RECEIVE_SECONDS, "the help being closed")


@then("the help explains that dropping an image file on the canvas adds it")
def _(vtt: Vtt):
    page = sole_page(vtt)
    expect_eventually(page.help_visible, RECEIVE_SECONDS, "the help being open")
    text = " ".join(page.help_text().lower().split())
    assert "drop an image file on the canvas to add it" in text, f"the help does not explain dropping an image: {text!r}"


HELP_KEYS = ENUM("keys", "1", "2", "3", "R", "Q", "W", "E", "A", "Z", "Space-drag", "middle-drag", "right-drag", "wheel", "Delete", "Backspace", "Shift", "Enter", "Esc", "Ctrl/Cmd+Z", "Ctrl/Cmd+Shift+Z", "Ctrl/Cmd+C", "Ctrl/Cmd+V", "Ctrl/Cmd+D", SNAP_KEY)
HELP_ACTIONS = ENUM("action", "pan tool", "select tool", "room tool", "frame tool", "POI tool", "note tool", "line tool", "beckon tool", "ruler tool", "pan the view", "zoom", "delete the selection", "clear the selection", "keep the tool", "finish the polygon", "abandon the polygon", "open the note page", "finish editing the note", "undo", "redo", "copy", "paste", "duplicate", "snap to grid")


@then(rx("the help lists {keys} for {action}", keys=HELP_KEYS, action=HELP_ACTIONS))
def _(vtt: Vtt, keys: str, action: str):
    page = sole_page(vtt)
    expect_eventually(page.help_visible, RECEIVE_SECONDS, "the help being open")
    shortcuts = page.help_shortcuts()
    listed = any(keys in chips and action in text for chips, text in shortcuts)
    assert listed, f"the help lists no {keys} for {action!r}: {shortcuts}"


@when(rx("{who} shift-drags from {start} to {end}", who=WHO(), start=POINT("sx", "sy"), end=POINT("ex", "ey")))
def _(vtt: Vtt, who: str, sx: float, sy: float, ex: float, ey: float):
    page = page_of(vtt, who)
    page.page.keyboard.down("Shift")
    try:
        page.drag((sx, sy), (ex, ey), intermediate=DRAG_INTERMEDIATE)
    finally:
        page.page.keyboard.up("Shift")


def new_ids_of_kind(page: Chamber, kind: str) -> list[str]:
    """The ids of the objects of `kind` this tab added since the scenario's `When`."""
    return [op["object"]["id"] for op in page.sent_object_ops() if op["type"] == "add" and op["object"]["kind"] == kind]


@then(rx("the selection is the {n} new notes", n=INT("n")))
def _(vtt: Vtt, n: int):
    page = sole_page(vtt)
    expect_eventually(lambda: len(new_ids_of_kind(page, "note")) == n, RECEIVE_SECONDS, f"the paste adding {n} notes")
    expected = sorted(new_ids_of_kind(page, "note"))
    expect_eventually(lambda: sorted(page.selection()) == expected, RECEIVE_SECONDS, f"the selection being the {n} new notes")


@then(rx("both ends of the new line are attached to new notes in {who}'s model", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    line_id = new_object_of_kind(page, "line")

    def attached_to_new_notes() -> bool:
        line = page.model_object(line_id)
        notes = set(new_ids_of_kind(page, "note"))
        ends = (line or {}).get("props", {}).get("points", [])
        return len(ends) == 2 and all(end.get("object") in notes for end in ends)

    expect_eventually(attached_to_new_notes, RECEIVE_SECONDS, f"both ends of the new line attached to new notes in {who}'s model")


WRAP_STATE = ENUM("wrap", "on", "off")


@given(rx("another member changed the text of {nick} to {text}", nick=QUOTED("nick"), text=QUOTED("text")))
@when(rx("another member changes the text of {nick} to {text}", nick=QUOTED("nick"), text=QUOTED("text")))
def _(vtt: Vtt, nick: str, text: str):
    props = {**vtt.objects.object(nick)["props"], "text": text}
    post_by_another_member(vtt, vtt.objects.update_of(nick, {"props": props}))


@when(rx("{who} unchecks wrap in the note page header", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    page.set_page_wrap(False)
    page.settle()


@when(rx("{who} clicks the wrap label in the note page header", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    page.click_page_wrap_label()
    page.settle()


@then(rx("the note page field holds {text}", text=QUOTED("text")))
def _(vtt: Vtt, text: str):
    page = sole_page(vtt)
    expect_eventually(lambda: page.note_text_shown() == text, RECEIVE_SECONDS, f"the note page field holding {text!r}; it holds {page.note_text_shown()!r}")


@then("the note page field holds:")
def _(vtt: Vtt, docstring: str):
    page = sole_page(vtt)
    expected = docstring.strip("\n")
    expect_eventually(lambda: page.note_text_shown() == expected, RECEIVE_SECONDS, f"the note page field holding {expected!r}; it holds {page.note_text_shown()!r}")


@then("the popover shows no note text")
def _(vtt: Vtt):
    page = sole_page(vtt)
    page.barrier()
    assert page.note_text_shown() is None, f"the popover shows the note text {page.note_text_shown()!r}"


@then("the note page field scrolls")
def _(vtt: Vtt):
    page = sole_page(vtt)

    def scrolls() -> bool:
        scroll = page.note_page_text_scroll()
        return scroll["scrollHeight"] > scroll["clientHeight"] and scroll["overflowY"] in ("auto", "scroll")

    expect_eventually(scrolls, RECEIVE_SECONDS, "the note page field scrolling when its source is longer than the field")


def pixels(value: Any) -> float:
    if isinstance(value, (int, float)):
        return float(value)
    match = re.fullmatch(r"(-?\d+(?:\.\d+)?)px", str(value).strip())
    assert match is not None, f"UI contract: expected a CSS px value, got {value!r}"
    return float(match.group(1))


@then(rx("the note page field shows about {n} lines", n=INT("n")))
def _(vtt: Vtt, n: int):
    page = sole_page(vtt)

    def shows() -> bool:
        scroll = page.note_page_text_scroll()
        line_height = pixels(scroll["lineHeight"])
        content = pixels(scroll["clientHeight"]) - pixels(scroll["paddingTop"]) - pixels(scroll["paddingBottom"])
        return line_height > 0 and abs(content / line_height - n) <= 1

    expect_eventually(shows, RECEIVE_SECONDS, f"the note page field showing about {n} lines")


@then(rx("the note page field shows font size {size}", size=NUM("size")))
def _(vtt: Vtt, size: float):
    page = sole_page(vtt)
    expect_eventually(lambda: approx(pixels(page.note_page_text_scroll()["fontSize"]), size), RECEIVE_SECONDS, f"the note page field showing font size {size}")


@then("the note page field does not scroll vertically")
def _(vtt: Vtt):
    page = sole_page(vtt)

    def still() -> bool:
        scroll = page.note_page_text_scroll()
        return scroll["scrollHeight"] <= scroll["clientHeight"] + 1

    expect_eventually(still, RECEIVE_SECONDS, "the note page field not scrolling vertically")


@then("the page field scrolls sideways")
def _(vtt: Vtt):
    page = sole_page(vtt)

    def sideways() -> bool:
        scroll = page.note_page_text_scroll()
        return scroll["scrollWidth"] > scroll["clientWidth"] and scroll["overflowX"] in ("auto", "scroll")

    expect_eventually(sideways, RECEIVE_SECONDS, "the note page field scrolling sideways with wrap off")


@then("the page field wraps its text")
def _(vtt: Vtt):
    page = sole_page(vtt)

    def wraps() -> bool:
        scroll = page.note_page_text_scroll()
        return scroll["wrap"] != "off" and "wrap" in scroll["whiteSpace"]

    expect_eventually(wraps, RECEIVE_SECONDS, "the note page field wrapping its source with wrap on")


@then(rx("the note page header offers {names} at its right", names=QUOTED("names")))
def _(vtt: Vtt, names: str):
    page = sole_page(vtt)
    expected = names.split(", ")
    expect_eventually(lambda: page.note_page_header_controls() == expected, RECEIVE_SECONDS, f"the note page header offering {expected}")
    expect_eventually(page.note_page_header_controls_on_right, RECEIVE_SECONDS, "the note page header controls sitting at its right")


@then("the note page header has no title")
def _(vtt: Vtt):
    page = sole_page(vtt)
    expect_eventually(page.note_page_header_has_no_title, RECEIVE_SECONDS, "the note page header having no title")


@then(rx("{nick} has wrap {wrap} in {who}'s model", nick=QUOTED("nick"), wrap=WRAP_STATE, who=WHO()))
def _(vtt: Vtt, nick: str, wrap: str, who: str):
    expect_model(page_of(vtt, who), vtt.objects.id_of(nick), lambda obj: obj["props"].get("wrap") is (wrap == "on"), f"{nick!r} with wrap {wrap} in {who}'s model")


@then(rx("the new note has wrap {wrap} in {who}'s model", wrap=WRAP_STATE, who=WHO()))
def _(vtt: Vtt, wrap: str, who: str):
    page = page_of(vtt, who)
    expect_model(page, new_object_of_kind(page, "note"), lambda obj: obj["props"].get("wrap") is (wrap == "on"), f"the new note with wrap {wrap} in {who}'s model")


@when(rx("{who} clicks {at} with the {tool} tool, moving {delta} screen pixels before the release", who=WHO(), at=POINT(), tool=TOOL, delta=POINT("dx", "dy")))
def _(vtt: Vtt, who: str, x: float, y: float, tool: str, dx: float, dy: float):
    page = page_of(vtt, who)
    page.use_tool(tool)
    page.press_moving(page.screen_point((x, y)), [(dx, dy)])


@when(rx("{who} clicks {nick}, moving {delta} screen pixels before the release", who=WHO(), nick=QUOTED("nick"), delta=POINT("dx", "dy")))
def _(vtt: Vtt, who: str, nick: str, dx: float, dy: float):
    page = page_of(vtt, who)
    page.use_tool("select")
    page.press_moving(page.screen_point(page.pick_point(vtt.objects.id_of(nick))), [(dx, dy)])


@when(rx("{who} drags {nick} by {delta} screen pixels", who=WHO(), nick=QUOTED("nick"), delta=POINT("dx", "dy")))
def _(vtt: Vtt, who: str, nick: str, dx: float, dy: float):
    page = page_of(vtt, who)
    page.use_tool("select")
    page.press_moving(page.screen_point(page.pick_point(vtt.objects.id_of(nick))), [(dx, dy)])


@when(rx("{who} drags with the {tool} tool from {at} through {away} and back to {back} screen pixels", who=WHO(), tool=TOOL, at=POINT(), away=POINT("ax", "ay"), back=POINT("bx", "by")))
def _(vtt: Vtt, who: str, tool: str, x: float, y: float, ax: float, ay: float, bx: float, by: float):
    page = page_of(vtt, who)
    page.use_tool(tool)
    page.press_moving(page.screen_point((x, y)), [(ax, ay), (bx, by)])


@when(rx("{who} double-clicks {at}, moving {delta} screen pixels before the second release", who=WHO(), at=POINT(), delta=POINT("dx", "dy")))
def _(vtt: Vtt, who: str, x: float, y: float, dx: float, dy: float):
    page = page_of(vtt, who)
    page.double_click_moving(page.screen_point((x, y)), [(dx, dy)])


@when(rx("{who} double-clicks the vertex of {nick} at {at}, moving {delta} screen pixels before the second release", who=WHO(), nick=QUOTED("nick"), at=POINT(), delta=POINT("dx", "dy")))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, dx: float, dy: float):
    page = page_of(vtt, who)
    page.require_vertex(vtt.objects.id_of(nick), (x, y))
    page.double_click_moving(page.screen_point((x, y)), [(dx, dy)])


@when(rx("{who} double-clicks {nick}, moving {delta} screen pixels before the second release", who=WHO(), nick=QUOTED("nick"), delta=POINT("dx", "dy")))
def _(vtt: Vtt, who: str, nick: str, dx: float, dy: float):
    page = page_of(vtt, who)
    page.use_tool("select")
    page.double_click_moving(page.screen_point(page.pick_point(vtt.objects.id_of(nick))), [(dx, dy)])


@when(rx("{who} middle-drags the view by {delta} screen pixels", who=WHO(), delta=POINT("dx", "dy")))
def _(vtt: Vtt, ui_memo: JSON, who: str, dx: float, dy: float):
    page = page_of(vtt, who)
    ui_memo["origin"] = (page.view()["x"], page.view()["y"])
    page.press_moving(page.canvas_center(), [(dx, dy)], button="middle", settle=False)


@then(rx("the view origin moved by {delta} screen pixels", delta=POINT("dx", "dy")))
def _(vtt: Vtt, ui_memo: JSON, dx: float, dy: float):
    page = sole_page(vtt)
    before = ui_memo["origin"]
    expected = (before[0] + dx, before[1] + dy)

    def moved() -> bool:
        view = page.view()
        return approx(view["x"], expected[0]) and approx(view["y"], expected[1])

    expect_eventually(moved, RECEIVE_SECONDS, f"the view origin moving from {before} to {expected}")


# Unconfirmed work ([UI-70] to [UI-74d]), observed through `window.__vtt.unconfirmed` and the probe's per-frame samples.

MARK = ENUM("mark", "changed", "deleting")
OTHER_MARK = {"changed": "deleting", "deleting": "changed"}
# Longer than the 500 ms after which an op is unconfirmed ([UI-70]), so an absence holds past the threshold.
PAST_THRESHOLD_SECONDS = 1.0
# A promptly confirmed op is issued just before its request starts; this leaves room for that gap.
THRESHOLD_FLOOR_MS = 450


def expect_unconfirmed_seam(page: Chamber) -> JSON:
    exposed, value = page.unconfirmed()
    assert exposed and isinstance(value, dict), f"UI contract ([UI-13]): window.__vtt.unconfirmed must be {{count, changed, deleting}}, got {value!r}"
    return value


def marked(page: Chamber, mark: str) -> list[str]:
    return list(expect_unconfirmed_seam(page).get(mark) or [])


def ids_of(vtt: Vtt, names: str) -> list[str]:
    return [vtt.objects.id_of(nick) for nick in names.split(", ")]


def expect_marked(vtt: Vtt, who: str, names: str, mark: str) -> None:
    page = page_of(vtt, who)
    ids = ids_of(vtt, names)

    def shown() -> bool:
        value = expect_unconfirmed_seam(page)
        return all(i in (value.get(mark) or []) and i not in (value.get(OTHER_MARK[mark]) or []) for i in ids)

    expect_eventually(shown, RECEIVE_SECONDS, f"{who}'s board marking {names} as {mark}")


@then(rx("{who}'s board marks only {names}", who=WHO(), names=QUOTED("names")))
def _(vtt: Vtt, who: str, names: str):
    page = page_of(vtt, who)
    past_threshold(page)
    value = expect_unconfirmed_seam(page)
    expected = sorted(ids_of(vtt, names))
    changed = sorted(value.get("changed") or [])
    deleting = sorted(value.get("deleting") or [])
    assert changed == expected and not deleting, f"{who}'s board marks changed {changed} and deleting {deleting}, expected only {expected}: {value}"


def past_threshold(page: Chamber) -> None:
    page.barrier()
    time.sleep(PAST_THRESHOLD_SECONDS)


def first_send_of(page: Chamber, object_id: str) -> float:
    for request in page.op_requests(since_mark=False):
        if any(op["type"] == "add" and op["object"]["id"] == object_id for op in objs.flattened([request["body"]])):
            return float(request["start"])
    raise AssertionError(f"no op adding {object_id!r} was sent")


@given(rx("{who}'s event stream is paused", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).pause_events()


@given(rx("the server will reject {who}'s next op after {seconds} second{s}", who=WHO(), seconds=INT("seconds"), s=S()))
def _(vtt: Vtt, who: str, seconds: int):
    page_of(vtt, who).reject_next_op_after(seconds * 1000)


@when(rx("the refusal reaches {who}", who=WHO()))
def _(vtt: Vtt, who: str):
    """Waits until the op armed for rejection is refused and its notice shows, so what follows sees the board after it."""
    page = page_of(vtt, who)
    expect_eventually(lambda: not page.rejection_armed(), RECEIVE_SECONDS, f"{who}'s next op being refused")
    expect_eventually(lambda: len(page.notices()) > 0, RECEIVE_SECONDS, f"{who} seeing the refusal's notice")
    page.barrier()


@when(rx("another member resizes {nick} to {at} sized {size}", nick=QUOTED("nick"), at=POINT(), size=SIZE()))
def _(vtt: Vtt, nick: str, x: float, y: float, w: float, h: float):
    post_by_another_member(vtt, vtt.objects.update_of(nick, {"x": x, "y": y, "w": w, "h": h}))


@when(rx("another member resizes {nick} to {at} sized {size} meanwhile", nick=QUOTED("nick"), at=POINT(), size=SIZE()))
def _(vtt: Vtt, nick: str, x: float, y: float, w: float, h: float):
    """Applies the resize without waiting for its echo, which a disconnected board cannot receive."""
    expect_applied(vtt.post_op(vtt.helper.name, vtt.objects.update_of(nick, {"x": x, "y": y, "w": w, "h": h})))


@given(rx("{who} placed an unconfirmed note {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page_of(vtt, who).place_note(nick)


@when(rx("{who} places {n} note{s}", who=WHO(), n=INT("n"), s=S()))
def _(vtt: Vtt, who: str, n: int):
    page = page_of(vtt, who)
    for index in range(n):
        page.place_note(f"Note {index + 1}")


@given(rx("{who}'s board marked {names} as {mark}", who=WHO(), names=QUOTED("names"), mark=MARK))
@then(rx("{who}'s board marks {names} as {mark}", who=WHO(), names=QUOTED("names"), mark=MARK))
def _(vtt: Vtt, who: str, names: str, mark: str):
    expect_marked(vtt, who, names, mark)


@then(rx("{who}'s board first marks {nick} at least half a second after sending it", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of(nick)
    expect_marked(vtt, who, nick, "changed")

    def sampled() -> list[float]:
        return [sample["at"] for sample in page.unconfirmed_samples() if object_id in sample["changed"]]

    expect_eventually(lambda: bool(sampled()), RECEIVE_SECONDS, f"{who}'s frame sampler seeing {nick!r} marked")
    first = min(sampled())
    waited = first - first_send_of(page, object_id)
    assert waited >= THRESHOLD_FLOOR_MS, f"{who}'s board marked {nick!r} {waited:.0f} ms after sending it, before half a second"


@then(rx("{who}'s board marked {nick} as changed during the gesture", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of(nick)
    expect_unconfirmed_seam(page)
    seen = [sample for sample in page.unconfirmed_samples() if object_id in sample["changed"]]
    assert seen, f"{who}'s board never marked {nick!r} as changed during the gesture"


@then(rx("{who}'s board showed nothing unconfirmed during the gesture", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    past_threshold(page)
    expect_unconfirmed_seam(page)
    shown = page.unconfirmed_samples()
    assert not shown, f"{who}'s board showed unconfirmed work during the gesture: {shown[:3]}"


@then(rx("{who}'s board marks no object", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    page.barrier()

    def unmarked() -> bool:
        value = expect_unconfirmed_seam(page)
        return not value.get("changed") and not value.get("deleting")

    expect_eventually(unmarked, RECEIVE_SECONDS, f"{who}'s board dropping every mark")
    time.sleep(PAST_THRESHOLD_SECONDS)
    value = expect_unconfirmed_seam(page)
    assert not value.get("changed") and not value.get("deleting"), f"{who}'s board marks objects again: {value}"


@then(rx("{who}'s board does not mark {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = page_of(vtt, who)
    past_threshold(page)
    object_id = vtt.objects.id_of(nick)
    value = expect_unconfirmed_seam(page)
    assert object_id not in (value.get("changed") or []) and object_id not in (value.get("deleting") or []), f"{who}'s board marks {nick!r}: {value}"


@then(rx("{who}'s render list still holds {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = page_of(vtt, who)
    past_threshold(page)
    object_id = vtt.objects.id_of(nick)
    assert object_id in [entry["id"] for entry in page.render_list()], f"{who}'s board no longer draws {nick!r} before its delete is echoed"


@given(rx("{who}'s unconfirmed chip read {text}", who=WHO(), text=QUOTED("text")))
@then(rx("{who}'s unconfirmed chip reads {text}", who=WHO(), text=QUOTED("text")))
def _(vtt: Vtt, who: str, text: str):
    page = page_of(vtt, who)
    expect_eventually(lambda: page.unconfirmed_chip_text() == text, RECEIVE_SECONDS, f"{who}'s unconfirmed chip reading {text!r}, not {page.unconfirmed_chip_text()!r}")


@then(rx("{who}'s unconfirmed chip is named {name}", who=WHO(), name=QUOTED("name")))
def _(vtt: Vtt, who: str, name: str):
    page = page_of(vtt, who)
    chip = page.page.get_by_role("status", name=name, exact=True)
    expect_eventually(lambda: chip.count() == 1 and chip.is_visible(), RECEIVE_SECONDS, f"{who}'s unconfirmed chip named {name!r}")


@then(rx("{who}'s top bar shows no unconfirmed chip", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    past_threshold(page)

    def gone() -> bool:
        return expect_unconfirmed_seam(page).get("count") == 0 and page.unconfirmed_chip_text() is None

    expect_eventually(gone, RECEIVE_SECONDS, f"{who}'s unconfirmed chip going")


@given(rx("{who}'s ops after the next one are held", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).hold_ops_after(1)


@given(rx("{who}'s op requests are held", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).hold_ops_after(0)


@given(rx("{who} deleted the selection", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    page.delete_selection()
    page.settle()


@given(rx("{who}'s held upload goes through", who=WHO()))
@when(rx("{who}'s held upload goes through", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    expect_eventually(lambda: page.held_uploads() > 0, RECEIVE_SECONDS, f"{who}'s upload waiting to be sent")
    page.release_uploads()
    vtt.objects.adopt("the new image", page.new_object_id_of_kind("image"))
    page.settle()


EDITS_PAUSED_NOTICE = "Edits are paused until the connection returns."


@when(rx("{who}'s held upload is answered", who=WHO()))
def _(vtt: Vtt, who: str):
    """Lets the held upload reach the server and waits for its answer and the paused notice its refused add shows ([SYNC-15])."""
    page = page_of(vtt, who)
    expect_eventually(lambda: page.held_uploads() > 0, RECEIVE_SECONDS, f"{who}'s upload waiting to be sent")
    page.release_uploads()

    def answered() -> bool:
        uploads = page.upload_requests(since_mark=False)
        return bool(uploads) and all(upload["end"] is not None for upload in uploads)

    expect_eventually(answered, RECEIVE_SECONDS, f"{who}'s held upload being answered")

    def paused_notice() -> bool:
        return any(EDITS_PAUSED_NOTICE.casefold() in message.casefold() for message in page.notice_messages())

    expect_eventually(paused_notice, RECEIVE_SECONDS, f"{who} seeing the paused notice; shown: {page.notice_messages()}")


@given(rx("{who} placed a POI at {at}", who=WHO(), at=POINT()))
def _(vtt: Vtt, who: str, x: float, y: float):
    page = page_of(vtt, who)
    page.click_with_tool("poi", (x, y))
    vtt.objects.adopt("the new POI", page.new_object_id_of_kind("poi"))


@then(rx("{who}'s selection holds the new {kind} from the sent add", who=WHO(), kind=OBJECT_WORD("kind", "room", "poi", "note", "image", "line")))
def _(vtt: Vtt, who: str, kind: str):
    page = page_of(vtt, who)
    object_id = page.new_object_id_of_kind(kind)
    expect_eventually(lambda: page.selection() == [object_id], RECEIVE_SECONDS, f"{who}'s selection holding the new {kind} {object_id!r} from the sent add, not {page.selection()}")


def drawn_new_entry(page: Chamber, object_id: str, kind: str) -> JSON | None:
    """The render entry of an object this seat draws but the committed model does not hold."""
    if object_id in page.model_objects():
        return None

    return next((entry for entry in page.render_list() if entry.get("id") == object_id and entry.get("kind") == kind), None)


@then(rx("{who}'s selection holds the new {kind} on the board", who=WHO(), kind=OBJECT_WORD("kind", "room", "poi", "note", "image", "line")))
def _(vtt: Vtt, who: str, kind: str):
    page = page_of(vtt, who)

    def holds() -> bool:
        ids = page.selection()
        held = drawn_new_entry(page, ids[0], kind) if len(ids) == 1 else None
        assert held is not None, f"{who}'s selection was {described_selection(page)}, not only the new {kind} on the board"
        return True

    expect_eventually(holds, RECEIVE_SECONDS, f"{who}'s selection holding only the new {kind} on the board")


@then(rx("{who}'s selection holds the new {kind} at {at}", who=WHO(), kind=OBJECT_WORD("kind", "room", "poi", "note", "image", "line"), at=POINT()))
def _(vtt: Vtt, who: str, kind: str, x: float, y: float):
    page = page_of(vtt, who)

    def holds() -> bool:
        ids = page.selection()
        entry = drawn_new_entry(page, ids[0], kind) if len(ids) == 1 else None
        if entry is not None:
            center = entry["center"]
            if approx(float(center["x"]), x) and approx(float(center["y"]), y):
                return True
        assert False, f"{who}'s selection was {described_selection(page)}, not the new {kind} at ({x}, {y})"

    expect_eventually(holds, RECEIVE_SECONDS, f"{who}'s selection holding the new {kind} at ({x}, {y})")


@then(rx("{who}'s board draws the new {kind} at {at}", who=WHO(), kind=OBJECT_WORD("kind", "room", "poi", "note", "image", "line"), at=POINT()))
def _(vtt: Vtt, who: str, kind: str, x: float, y: float):
    page = page_of(vtt, who)
    committed = page.model_objects()

    def drawn() -> bool:
        for entry in page.render_list():
            if entry.get("kind") != kind or entry.get("id") in committed:
                continue
            center = entry["center"]
            if approx(float(center["x"]), x) and approx(float(center["y"]), y):
                return True
        return False

    expect_eventually(drawn, RECEIVE_SECONDS, f"{who}'s board drawing the new {kind} at ({x}, {y})")


@then(rx("{who}'s render list includes the new {kind}", who=WHO(), kind=OBJECT_WORD("kind", "room", "poi", "note", "image", "line", "frame")))
def _(vtt: Vtt, who: str, kind: str):
    page = page_of(vtt, who)
    object_id = page.new_object_id_of_kind(kind)
    expect_eventually(lambda: object_id in page.draw_order(), RECEIVE_SECONDS, f"the new {kind} {object_id!r} being in {who}'s render list")


@given(rx("{who}'s selection holds the pending image", who=WHO()))
@then(rx("{who}'s selection holds the pending image", who=WHO()))
def _(vtt: Vtt, ui_memo: JSON, who: str):
    page = page_of(vtt, who)

    def pending() -> str | None:
        ids = page.selection()
        assert len(ids) == 1, f"{who}'s selection is {ids}, not one pending image"
        object_id = ids[0]
        assert object_id not in page.model_objects(), f"{object_id} is in {who}'s committed model, so it is not a pending image"
        assert object_id in page.draw_order(), f"{who}'s board draws no placeholder for {object_id}"
        return object_id

    object_id = expect_eventually(pending, RECEIVE_SECONDS, f"{who}'s selection holding a drawn pending image")
    vtt.objects.adopt("the pending image", object_id)
    ui_memo["pending_image"] = object_id


@given(rx("{who}'s pending image is at {at} sized {size}", who=WHO(), at=POINT(), size=SIZE()))
@then(rx("{who}'s pending image is at {at} sized {size}", who=WHO(), at=POINT(), size=SIZE()))
def _(vtt: Vtt, who: str, x: float, y: float, w: float, h: float):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of("the pending image")

    def fits() -> bool:
        entries = [entry for entry in page.render_list() if entry["id"] == object_id]
        assert entries, f"{who}'s render list has no pending image {object_id!r}"
        corners = [(corner["x"], corner["y"]) for corner in entries[0]["corners"]]
        left, top = min(c[0] for c in corners), min(c[1] for c in corners)
        right, bottom = max(c[0] for c in corners), max(c[1] for c in corners)
        shown = f"({left}, {top}) sized {right - left} by {bottom - top}"
        assert approx(left, x) and approx(top, y) and approx(right - left, w) and approx(bottom - top, h), f"{who}'s pending image is at {shown}, expected ({x}, {y}) sized {w} by {h}"
        return True

    expect_eventually(fits, RECEIVE_SECONDS, f"{who}'s pending image being at ({x}, {y}) sized {w} by {h}")


@when(rx("{who} drags the pending image by {delta}", who=WHO(), delta=POINT("dx", "dy")))
def _(vtt: Vtt, who: str, dx: float, dy: float):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of("the pending image")
    center = page.render_center(object_id)
    page.drag_object(object_id, center_to=(center[0] + dx, center[1] + dy), intermediate=DRAG_INTERMEDIATE)


@then(rx("the pending image is the new image"))
def _(vtt: Vtt, ui_memo: JSON):
    page = sole_page(vtt)
    object_id = ui_memo.get("pending_image") or vtt.objects.id_of("the pending image")
    added = page.new_object_id_of_kind("image")
    assert object_id == added, f"the pending image {object_id!r} became {added!r} instead"


@given(rx("{who}'s image file reads are held", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).hold_image_reads()


@when(rx("{who}'s held image reads finish", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).finish_image_reads()


@when(rx("{who}'s held image reads fail", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).fail_image_reads()


@given(rx("the clock is held for {who}'s next image add", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).hold_clock_for_image_adds(1)


@given(rx("the clock is held for {who}'s next {n} image adds", who=WHO(), n=INT("n")))
def _(vtt: Vtt, who: str, n: int):
    page_of(vtt, who).hold_clock_for_image_adds(n)


@when(rx("{ms} ms {verb} on the held clock", ms=INT("ms"), verb=ENUM("verb", "pass", "passes")))
def _(vtt: Vtt, ms: int, verb: str):
    sole_page(vtt).advance_clock(ms)


@given(rx("{who}'s browser asks for reduced motion", who=WHO()))
def _(vtt: Vtt, who: str):
    page_of(vtt, who).ask_for_reduced_motion()


OTHER_FILE = ENUM("file", *images.OTHER_FILES)
TURNED_FORMAT = ENUM("format", *images.TURNED_FORMATS)
LISTED_IMAGE = re.compile(r"a (?P<width>\d+) by (?P<height>\d+) image")


@when(rx("{who} drops {file} on the canvas", who=WHO(), file=OTHER_FILE))
def _(vtt: Vtt, who: str, file: str):
    page = page_of(vtt, who)
    page.drop_files([images.OTHER_FILES[file]])
    page.settle()


@when(rx("{who} pastes {file} on the board", who=WHO(), file=OTHER_FILE))
def _(vtt: Vtt, who: str, file: str):
    page = page_of(vtt, who)
    page.paste_files([images.OTHER_FILES[file]])
    page.settle()


@when(rx("{who} drops a {width} by {height} {format} turned a quarter turn at {at}", who=WHO(), width=INT("width"), height=INT("height"), format=TURNED_FORMAT, at=POINT()))
def _(vtt: Vtt, who: str, width: int, height: int, format: str, x: float, y: float):
    page = page_of(vtt, who)
    make, mime, name = images.TURNED_FORMATS[format]
    page.drop_files([(make(width, height), name, mime)], (x, y))
    page.settle()


def listed_file(index: int, description: str) -> tuple[bytes, str, str]:
    """A file a table row names: one of the files the board cannot take, or `a W by H image`, a PNG."""
    if description in images.OTHER_FILES:
        return images.OTHER_FILES[description]
    listed = LISTED_IMAGE.fullmatch(description)
    assert listed, f"no file fixture for {description!r}"
    return images.png(int(listed["width"]), int(listed["height"])), f"image-{index}.png", "image/png"


@when(rx("{who} drops these files at {at}:", who=WHO(), at=POINT()))
def _(vtt: Vtt, who: str, x: float, y: float, datatable: list[list[str]]):
    header, *rows = datatable
    assert header == ["file"], f"the table of dropped files has the header {header}, not file"
    page = page_of(vtt, who)
    page.drop_files([listed_file(index, row[0]) for index, row in enumerate(rows)], (x, y))
    page.settle()


@then(rx("{who}'s held upload was cancelled", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    expect_eventually(lambda: page.aborted_uploads() > 0, RECEIVE_SECONDS, f"{who}'s held upload being cancelled")
    assert page.held_uploads() == 0, f"{who} still holds {page.held_uploads()} upload(s) after the cancel"


def marker_of(entry: JSON) -> Point | None:
    """The world point a render entry drawn as a drop-point marker marks ([UI-13d]), or None for any other entry."""
    marker = entry.get("marker")
    return (float(marker["x"]), float(marker["y"])) if isinstance(marker, dict) else None


def pending_marker(page: Chamber, object_id: str) -> JSON:
    """The render entry of the pending image, which must be drawn as a drop-point marker."""
    entry = page.render_entry(object_id)
    assert marker_of(entry) is not None, f"{object_id} is drawn without a drop-point marker: {entry}"
    return entry


def corner_bounds(entry: JSON) -> tuple[float, float, float, float]:
    xs = [float(corner["x"]) for corner in entry["corners"]]
    ys = [float(corner["y"]) for corner in entry["corners"]]
    return min(xs), min(ys), max(xs), max(ys)


@then(rx("{who}'s board shows an image marker at {at}", who=WHO(), at=POINT()))
def _(vtt: Vtt, who: str, x: float, y: float):
    page = page_of(vtt, who)

    def shown() -> bool:
        points = [marker_of(entry) for entry in page.marker_entries()]
        assert any(approx(px, x) and approx(py, y) for px, py in points), f"{who}'s board shows image markers at {points}, none at ({x}, {y})"
        return True

    expect_eventually(shown, RECEIVE_SECONDS, f"{who}'s board showing an image marker at ({x}, {y})")


@then(rx("{who}'s board shows no image marker", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    page.barrier()
    shown = [marker_of(entry) for entry in page.marker_entries()]
    assert not shown, f"{who}'s board shows image markers at {shown}"


@then(rx("{who}'s board showed no image marker during the gesture", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    page.barrier()
    seen = page.marker_samples()
    assert not seen, f"{who}'s board showed image markers during the gesture: {seen[:3]}"
    shown = [marker_of(entry) for entry in page.marker_entries()]
    assert not shown, f"{who}'s board shows image markers at {shown}"


@then(rx("{who}'s selection is the image marker at {at}", who=WHO(), at=POINT()))
def _(vtt: Vtt, who: str, x: float, y: float):
    page = page_of(vtt, who)

    def selected() -> bool:
        ids = page.selection()
        drawn = {entry["id"]: marker_of(entry) for entry in page.marker_entries()}
        point = drawn.get(ids[0]) if len(ids) == 1 else None
        assert point is not None and approx(point[0], x) and approx(point[1], y), f"{who}'s selection is {described_selection(page)} with markers drawn at {drawn}, not only the image marker at ({x}, {y})"
        return True

    expect_eventually(selected, RECEIVE_SECONDS, f"{who}'s selection being the image marker at ({x}, {y})")
    page.barrier()
    selected()


@then(rx("{who}'s image marker has its top-left corner at {at}", who=WHO(), at=POINT()))
def _(vtt: Vtt, who: str, x: float, y: float):
    page = page_of(vtt, who)
    left, top, _, _ = corner_bounds(pending_marker(page, vtt.objects.id_of("the pending image")))
    assert approx(left, x) and approx(top, y), f"{who}'s image marker has its top-left corner at ({left}, {top}), not ({x}, {y})"


@then(rx("{who}'s image marker is centered at {at}", who=WHO(), at=POINT()))
def _(vtt: Vtt, who: str, x: float, y: float):
    page = page_of(vtt, who)
    left, top, right, bottom = corner_bounds(pending_marker(page, vtt.objects.id_of("the pending image")))
    center = ((left + right) / 2, (top + bottom) / 2)
    assert approx(center[0], x) and approx(center[1], y), f"{who}'s image marker is centered at {center}, not ({x}, {y})"


@then(rx("{who}'s image marker {motion}", who=WHO(), motion=ENUM("motion", "pulses", "holds still")))
def _(vtt: Vtt, who: str, motion: str):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of("the pending image")
    page.barrier()
    pulsing = pending_marker(page, object_id)["marker"].get("pulsing")
    assert pulsing is (motion == "pulses"), f"{who}'s image marker has pulsing {pulsing!r}, expected it to be drawn as one that {motion}"


SCREEN_SIZE_TOLERANCE = 0.5


def screen_size(page: Chamber, object_id: str) -> tuple[float, float]:
    left, top, right, bottom = corner_bounds(page.render_entry(object_id))
    scale = page.pixels_per_unit()
    return (right - left) * scale, (bottom - top) * scale


@given(rx("{who} recorded the on-screen size of {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, ui_memo: JSON, who: str, nick: str):
    page = page_of(vtt, who)
    page.barrier()
    ui_memo["screen_size"] = screen_size(page, vtt.objects.id_of(nick))
    ui_memo["pixels_per_unit"] = page.pixels_per_unit()


@then(rx("{nick} is as large on {who}'s screen as before", nick=QUOTED("nick"), who=WHO()))
def _(vtt: Vtt, ui_memo: JSON, nick: str, who: str):
    page = page_of(vtt, who)
    page.barrier()
    scale = page.pixels_per_unit()
    assert not approx(scale, ui_memo["pixels_per_unit"]), f"{who}'s view still draws {scale} pixels per unit, so the zoom changed nothing"
    (width, height), (was_width, was_height) = screen_size(page, vtt.objects.id_of(nick)), ui_memo["screen_size"]
    assert approx(width, was_width, SCREEN_SIZE_TOLERANCE) and approx(height, was_height, SCREEN_SIZE_TOLERANCE), f"{nick!r} is {width} by {height} pixels on {who}'s screen, not {was_width} by {was_height} as before"


@then(rx("{who}'s board shows no handles", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    page.barrier()
    shown = page.handles()
    assert not shown, f"{who}'s board shows handles at {shown}"


@when(rx("{who} holds the pending image dragged by {delta} without releasing", who=WHO(), delta=POINT("dx", "dy")))
def _(vtt: Vtt, who: str, dx: float, dy: float):
    page_of(vtt, who).hold_drag_by(vtt.objects.id_of("the pending image"), (dx, dy), intermediate=DRAG_INTERMEDIATE)


@when(rx("{who} moves the held pointer by {delta}", who=WHO(), delta=POINT("dx", "dy")))
def _(vtt: Vtt, who: str, dx: float, dy: float):
    page_of(vtt, who).move_held_pointer((dx, dy), intermediate=DRAG_INTERMEDIATE)


@then(rx("{who}'s render list holds no {kind}", who=WHO(), kind=OBJECT_WORD("kind", "image", "line")))
def _(vtt: Vtt, who: str, kind: str):
    page = page_of(vtt, who)
    page.barrier()
    shown = [entry["id"] for entry in page.render_list() if entry.get("kind") == kind]
    assert not shown, f"{who}'s render list still holds {kind}s {shown}"


@then(rx("{who}'s board shows one changed mark on {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = page_of(vtt, who)
    object_id = vtt.objects.id_of(nick)
    page.barrier()
    changed = expect_unconfirmed_seam(page).get("changed") or []
    assert changed.count(object_id) == 1, f"{who}'s board marks {nick!r} {changed.count(object_id)} times: {changed}"


@then(rx("the selection is still {names}", names=QUOTED("names")))
def _(vtt: Vtt, names: str):
    page = sole_page(vtt)
    expected = sorted(vtt.objects.id_of(nick) for nick in names.split(", "))
    page.barrier()
    selection = sorted(page.selection())
    assert selection == expected, f"once every answered op was echoed, the selection was {described_selection(page)}, not {names} ({expected})"


@then(rx("the selection is still the new {kind}", kind=OBJECT_WORD("kind", "room", "line", "poi", "note", "image")))
def _(vtt: Vtt, kind: str):
    page = sole_page(vtt)
    page.barrier()
    object_id = new_object_of_kind(page, kind)
    selection = page.selection()
    assert selection == [object_id], f"once every answered op was echoed, the selection was {described_selection(page)}, not only the new {kind} {object_id!r}"


def described_selection(page: Chamber) -> list[str]:
    """Each selected id with its kind and its position among this tab's adds, so a failure names what took the selection."""
    added = [op["object"]["id"] for op in page.sent_object_ops(since_mark=False) if op["type"] == "add"]
    objects = page.model_objects()
    drawn = {entry.get("id"): entry for entry in page.render_list()}
    described = []
    for object_id in page.selection():
        kind = objects.get(object_id, drawn.get(object_id, {})).get("kind", "unknown")
        if object_id in added:
            origin = f"add #{added.index(object_id) + 1} of {len(added)} sent"
        elif object_id in drawn and object_id not in objects:
            origin = "drawn, not sent"
        else:
            origin = "not added by this tab"
        described.append(f"{object_id} ({kind}, {origin})")
    return described


@given(rx("{who} switched her board to touch emulation", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.open_chamber_page(who, touch=True)


@when(rx("{who} touch-drags the view by {delta} screen pixels", who=WHO(), delta=POINT("dx", "dy")))
def _(vtt: Vtt, ui_memo: JSON, who: str, dx: float, dy: float):
    page = page_of(vtt, who)
    ui_memo["origin"] = (page.view()["x"], page.view()["y"])
    page.touch_pan(dx, dy)


@when(rx("{who} touch-drags the {handle} handle of {nick} to {to}", who=WHO(), handle=ENUM("handle", "top-left", "top-right", "bottom-right", "bottom-left"), nick=QUOTED("nick"), to=POINT()))
def _(vtt: Vtt, who: str, handle: str, nick: str, x: float, y: float):
    page_of(vtt, who).touch_drag_handle(vtt.objects.id_of(nick), handle, (x, y))


@when(rx("{who} taps {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page_of(vtt, who).touch_tap_object(vtt.objects.id_of(nick))


@when(rx("{who} touch-drags {nick} by {delta} screen pixels", who=WHO(), nick=QUOTED("nick"), delta=POINT("dx", "dy")))
def _(vtt: Vtt, who: str, nick: str, dx: float, dy: float):
    page_of(vtt, who).touch_drag_object_by(vtt.objects.id_of(nick), dx, dy)


@when(rx("{who} touch-drags a box with the {tool} tool from {start} to {end}", who=WHO(), tool=BOX_TOOL, start=POINT("sx", "sy"), end=POINT("ex", "ey")))
def _(vtt: Vtt, who: str, tool: str, sx: float, sy: float, ex: float, ey: float):
    page = page_of(vtt, who)
    page.use_tool(tool)
    page.touch_drag((sx, sy), (ex, ey))


@when(rx("{who} touch-drags from {start} to {end}", who=WHO(), start=POINT("sx", "sy"), end=POINT("ex", "ey")))
def _(vtt: Vtt, who: str, sx: float, sy: float, ex: float, ey: float):
    page_of(vtt, who).touch_drag((sx, sy), (ex, ey))


@then(rx("{who}'s notices read from top to bottom {kinds}", who=WHO(), kinds=NOTICE_KINDS))
def _(vtt: Vtt, who: str, kinds: list[str]):
    page = page_of(vtt, who)

    def kind_of(text: str) -> str:
        refusals = [str(notice.get("message", "")) if isinstance(notice, dict) else str(notice) for notice in page.notices()]
        playful = {str(notice.get("text")): str(notice.get("status", "playful")) for notice in page.presence_notices() or []}
        if text in refusals:
            return "refusal"
        if text in playful:
            return f"{playful[text]} notice"
        return f"unknown {text!r}"

    def in_order() -> bool:
        shown = [kind_of(text) for text in page.notice_texts_top_to_bottom()]
        assert shown == kinds, f"{who}'s notices read {shown} from top to bottom, expected {kinds}"
        return True

    expect_eventually(in_order, RECEIVE_SECONDS, f"{who}'s notices reading {kinds} from top to bottom")

@when(rx("{who} presses {modifier}+Z", who=WHO(), modifier=ENUM("modifier", "Shift", "Alt", "Cmd")))
def _(vtt: Vtt, who: str, modifier: str):
    key = {"Shift": "Shift+z", "Alt": "Alt+z", "Cmd": "Meta+z"}[modifier]
    page_of(vtt, who).press_key(key)


@given(rx("{who} moved the pointer to {at}", who=WHO(), at=POINT()))
@when(rx("{who} moves the pointer to {at}", who=WHO(), at=POINT()))
def _(vtt: Vtt, who: str, x: float, y: float):
    page_of(vtt, who).move((x, y))


@when(rx("{who} toggles snap using {control}", who=WHO(), control=ENUM("control", "snap button", "X key")))
def _(vtt: Vtt, who: str, control: str):
    page = page_of(vtt, who)
    before = page.snapping()
    if control == "snap button":
        page.set_snapping(not before)
    else:
        page.press_key("x")
    expect_eventually(lambda: page.snapping() != before, RECEIVE_SECONDS, f"{who}'s snap preference toggling with {control}")


@when(rx("{who} double-clicks the canvas at {at}", who=WHO(), at=POINT()))
def _(vtt: Vtt, who: str, x: float, y: float):
    page_of(vtt, who).double_click((x, y))


@given(rx("{who} noted her model and undo depth", who=WHO()))
def _(vtt: Vtt, ui_memo: JSON, who: str):
    page = page_of(vtt, who)
    page.barrier()
    ui_memo["ruler model"] = page.model_objects()
    ui_memo["ruler undo depth"] = page.undo_depth()


@then(rx("{who}'s ruler button is {pressed}", who=WHO(), pressed=ENUM("pressed", "pressed", "unpressed")))
def _(vtt: Vtt, who: str, pressed: str):
    page = page_of(vtt, who)
    button = page.loc("tool.ruler")
    if button.count() != 1:
        raise AssertionError("UI-98 missing feature: the ruler tool button is absent")
    expect_eventually(lambda: button.get_attribute("aria-pressed") == ("true" if pressed == "pressed" else "false"), RECEIVE_SECONDS, f"{who}'s ruler button being {pressed}")


def _ruler_measurement(page: Chamber) -> JSON:
    measurement = page.ruler_measurement()
    assert measurement is not None, f"{page.name} has no active ruler measurement"
    return measurement


def expect_ruler_point(page: Chamber, endpoint: str, expected: Point) -> None:
    measurement = _ruler_measurement(page)
    actual = measurement[endpoint]
    assert approx(actual["x"], expected[0], TOLERANCE) and approx(actual["y"], expected[1], TOLERANCE), (
        f"{page.name}'s ruler {endpoint} is ({actual['x']}, {actual['y']}), expected {expected}"
    )


@then(rx("{who}'s ruler measurement runs from {start} to {end} and reads {distance}", who=WHO(), start=POINT("sx", "sy"), end=POINT("ex", "ey"), distance=QUOTED("distance")))
def _(vtt: Vtt, who: str, sx: float, sy: float, ex: float, ey: float, distance: str):
    page = page_of(vtt, who)
    measurement = _ruler_measurement(page)
    expect_ruler_point(page, "from", (sx, sy))
    expect_ruler_point(page, "to", (ex, ey))
    assert measurement["text"] == distance, f"{who}'s ruler reads {measurement['text']!r}, expected {distance!r}"


@then(rx("{who}'s ruler distance reads {distance}", who=WHO(), distance=QUOTED("distance")))
def _(vtt: Vtt, who: str, distance: str):
    page = page_of(vtt, who)

    def reads() -> bool:
        shown = _ruler_measurement(page)["text"]
        assert shown == distance, f"{who}'s ruler reads {shown!r}, expected {distance!r}"
        return True

    expect_eventually(reads, RECEIVE_SECONDS, f"{who}'s ruler reading {distance!r}")


@then(rx("{who} has an active ruler measurement", who=WHO()))
def _(vtt: Vtt, who: str):
    assert _ruler_measurement(page_of(vtt, who)) is not None, f"{who} has no active ruler measurement"


@then(rx("{who} has no active ruler measurement", who=WHO()))
def _(vtt: Vtt, who: str):
    page = page_of(vtt, who)
    assert page.ruler_measurement() is None, f"{who}'s ruler measurement remains active: {page.ruler_measurement()!r}"


@then(rx("{who}'s moving ruler endpoint is {at}", who=WHO(), at=POINT()))
def _(vtt: Vtt, who: str, x: float, y: float):
    expect_ruler_point(page_of(vtt, who), "to", (x, y))


@then(rx("{who}'s moving ruler endpoint is the center of {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = page_of(vtt, who)
    expected = page.render_center(vtt.objects.id_of(nick))
    expect_ruler_point(page, "to", expected)


@then(rx("{who}'s ruler anchor is the center of {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = page_of(vtt, who)
    expected = page.render_center(vtt.objects.id_of(nick))
    expect_ruler_point(page, "from", expected)


@then(rx("{who}'s model and undo depth are unchanged", who=WHO()))
def _(vtt: Vtt, ui_memo: JSON, who: str):
    page = page_of(vtt, who)
    page.barrier()
    model = page.model_objects()
    assert model == ui_memo["ruler model"], f"{who}'s model changed during a ruler measurement"
    assert page.undo_depth() == ui_memo["ruler undo depth"], f"{who}'s undo depth changed during a ruler measurement"
