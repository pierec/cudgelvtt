"""Step definitions: obj_ui."""

from collections.abc import Callable
from typing import Any

from pytest_bdd import given, then, when

from steps import objects as objs
from steps.harness import ECHO_TOLERANCE, approx, expect_eventually
from steps.rx import ENUM, INT, POINT, QUOTED, SIZE, WHO, S, rx
from steps.steps_common import RECEIVE_SECONDS, object_fields, post_by_another_member, sole_page
from steps.vtt import Vtt

FIT_TOLERANCE = 0.01  # the client computes the fit-within-100 size, which can be fractional
NOTE_ORIGIN = (50.0, 50.0)
NOTE_SPACING = 40.0
FIT_SLACK = 0.01  # keeps a box that fits its body lines exactly from clipping on float rounding
LAYOUT_TOLERANCE = 0.01


def note_entry(vtt: Vtt, nick: str) -> dict[str, Any]:
    return sole_page(vtt).render_entry(vtt.objects.id_of(nick))


def note_lines(vtt: Vtt, nick: str) -> tuple[list[dict], float]:
    entry = note_entry(vtt, nick)
    assert "lines" in entry and "textWidth" in entry, f"UI-13: the render list entry of {nick!r} lacks lines or textWidth: {sorted(entry)}"
    return entry["lines"], float(entry["textWidth"])


def seed_lettered_notes(vtt: Vtt, who: str, notes: list[tuple[str, int]]) -> None:
    vtt.open_chamber_page(who)
    for index, (nick, z) in enumerate(notes):
        vtt.seed(nick, objs.note(**object_fields(vtt, NOTE_ORIGIN[0] + NOTE_SPACING * index, NOTE_ORIGIN[1], z=z)))


@given(rx("a board open for {who} containing notes with equal z and ids {ids}", who=WHO(), ids=QUOTED("ids")))
def _(vtt: Vtt, who: str, ids: str):
    names = ids.split(", ")
    for name in names:
        vtt.objects.adopt(name, objs.uuid_ordered_like(name))
    seed_lettered_notes(vtt, who, [(name, 1) for name in names])


@given(
    rx(
        "a board open for {who} containing notes {a} with z {za}, {b} with z {zb}, and {c} with z {zc}",
        who=WHO(),
        a=QUOTED("a"),
        za=INT("za"),
        b=QUOTED("b"),
        zb=INT("zb"),
        c=QUOTED("c"),
        zc=INT("zc"),
    )
)
def _(vtt: Vtt, who: str, a: str, za: int, b: str, zb: int, c: str, zc: int):
    seed_lettered_notes(vtt, who, [(a, za), (b, zb), (c, zc)])


def seed_note_on_board(vtt: Vtt, who: str, nick: str, w: float, h: float, text: str, wrap: bool = True) -> None:
    vtt.open_chamber_page(who)
    vtt.seed(nick, objs.note(**object_fields(vtt, *NOTE_ORIGIN, w, h), text=text, wrap=wrap))


@given(rx("a board open for {who} containing a note {nick} sized {size} with {wrap}text {text}", who=WHO(), nick=QUOTED("nick"), size=SIZE(), wrap=ENUM("wrap", "", "wrap off and "), text=QUOTED("text")))
def _(vtt: Vtt, who: str, nick: str, w: float, h: float, wrap: str, text: str):
    seed_note_on_board(vtt, who, nick, w, h, text, wrap=not wrap)


@given(rx("a board open for {who} containing a note {nick} sized {size} with text:", who=WHO(), nick=QUOTED("nick"), size=SIZE()))
def _(vtt: Vtt, who: str, nick: str, w: float, h: float, docstring: str):
    seed_note_on_board(vtt, who, nick, w, h, docstring.strip("\n"))


@given(rx("a board open for {who} containing a note {nick} sized {size} with a tab between {before} and {after}", who=WHO(), nick=QUOTED("nick"), size=SIZE(), before=QUOTED("before"), after=QUOTED("after")))
def _(vtt: Vtt, who: str, nick: str, w: float, h: float, before: str, after: str):
    seed_note_on_board(vtt, who, nick, w, h, f"{before}\t{after}")


@when(rx("{who} brings {nick} to the front", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = vtt.chamber_page(who)
    page.select([vtt.objects.id_of(nick)])
    page.popover_front()
    page.settle()


@when(rx("{who} clicks front in the popover", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    page.popover_front()
    page.settle()


@when(rx("{who} sends {nick} to the back", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = vtt.chamber_page(who)
    page.select([vtt.objects.id_of(nick)])
    page.popover_back()
    page.settle()


@then(rx("{nick} renders more than one line", nick=QUOTED("nick")))
def _(vtt: Vtt, nick: str):
    expect_eventually(lambda: len(note_lines(vtt, nick)[0]) > 1, RECEIVE_SECONDS, f"{nick!r} rendering more than one line")


@then(rx("every line width of {nick} is within its text width", nick=QUOTED("nick")))
def _(vtt: Vtt, nick: str):
    sole_page(vtt).barrier()
    lines, text_width = note_lines(vtt, nick)
    assert text_width > 0 and lines, f"{nick!r} has no text laid out: textWidth {text_width}, lines {lines}"
    text = vtt.objects.object(nick)["props"]["text"]
    joined = "".join("".join(str(line.get("text", "")).split()) for line in lines)
    assert joined == "".join(text.split()), f"the lines of {nick!r} read {joined!r}, not its text {text!r}"
    wide = [line for line in lines if line["width"] > text_width + 0.01]
    assert not wide, f"lines wider than the text width {text_width}: {wide}"


@then(rx("{nick} renders as clipped", nick=QUOTED("nick")))
def _(vtt: Vtt, nick: str):
    expect_eventually(lambda: note_entry(vtt, nick).get("clipped") is True, RECEIVE_SECONDS, f"{nick!r} rendering as clipped")


@then(rx("{nick} renders as not clipped", nick=QUOTED("nick")))
def _(vtt: Vtt, nick: str):
    sole_page(vtt).barrier()
    entry = note_entry(vtt, nick)
    assert entry.get("lines"), f"{nick!r} renders no text lines, so its clipping is meaningless: {entry}"
    assert entry.get("clipped") is False, f"{nick!r} renders as clipped: {entry.get('clipped')!r}"


@then(rx("the new image has size {size} in {who}'s model", size=SIZE(), who=WHO()))
def _(vtt: Vtt, w: float, h: float, who: str):
    page = vtt.chamber_page(who)
    image = page.new_object_id()

    def sized() -> bool:
        found = page.model_object(image) or {}
        return approx(found.get("w", float("nan")), w, FIT_TOLERANCE) and approx(found.get("h", float("nan")), h, FIT_TOLERANCE)

    expect_eventually(sized, RECEIVE_SECONDS, f"the new image at {w} by {h} in {who}'s model")


@then(rx("the new {kind} is at {at} in {who}'s model", kind=ENUM("kind", "image", "room", "note"), at=POINT(), who=WHO()))
def _(vtt: Vtt, kind: str, x: float, y: float, who: str):
    page = vtt.chamber_page(who)
    object_id = page.new_object_id_of_kind(kind)

    def placed() -> bool:
        found = page.model_object(object_id) or {}
        return found.get("kind") == kind and approx(found.get("x", float("nan")), x, ECHO_TOLERANCE) and approx(found.get("y", float("nan")), y, ECHO_TOLERANCE)

    expect_eventually(placed, RECEIVE_SECONDS, f"the new {kind} at ({x}, {y}) in {who}'s model")


def is_plain_line(line: dict) -> bool:
    return not line.get("heading") and not line.get("rule") and not line.get("bold") and not line.get("centered")


def is_centered_on_its_text(line: dict, text_width: float) -> bool:
    text = str(line.get("text", ""))
    width = float(line.get("width", 0.0))
    if line.get("centered") is not True or "offset" not in line or not text or width > text_width + LAYOUT_TOLERANCE:
        return False

    visible = len(text.rstrip(" ")) * width / len(text)
    return approx(float(line["offset"]), max(0.0, (text_width - visible) / 2), LAYOUT_TOLERANCE)


def is_level_heading(line: dict, level: int) -> bool:
    return line.get("heading") is True and line.get("level") == level


def bold_ranges_of(line: dict) -> list[list[int]]:
    return [list(r) for r in line.get("bold") or []]


def expect_centered_line(vtt: Vtt, nick: str, check: Callable[[dict], bool], what: str) -> None:
    text_width = note_lines(vtt, nick)[1]
    expect_line(vtt, nick, lambda line: check(line) and is_centered_on_its_text(line, text_width), f"{what}, centered on its text within {text_width}")


def describe_lines(lines: list[dict]) -> str:
    return "; ".join(f"{line.get('text')!r} {dict((key, value) for key, value in line.items() if key != 'text')}" for line in lines)


def expect_line(vtt: Vtt, nick: str, check: Callable[[dict], bool], what: str) -> None:
    def found() -> bool:
        return any(check(line) for line in note_lines(vtt, nick)[0])

    sole_page(vtt).barrier()
    expect_eventually(found, RECEIVE_SECONDS, f"{nick!r} drawing {what}; it draws: {describe_lines(note_lines(vtt, nick)[0])}")


def line_heights(vtt: Vtt, nick: str) -> list[float]:
    lines = note_lines(vtt, nick)[0]
    assert lines and all("height" in line for line in lines), f"UI-13: every line of {nick!r} carries its height: {describe_lines(lines)}"
    return [float(line["height"]) for line in lines]


@then(rx("{nick} draws the line {text}", nick=QUOTED("nick"), text=QUOTED("text")))
def _(vtt: Vtt, nick: str, text: str):
    expect_line(vtt, nick, lambda line: line.get("text") == text and is_plain_line(line), f"the plain line {text!r}")


@then(rx("{nick} draws the level {level} heading {text}", nick=QUOTED("nick"), level=INT("level"), text=QUOTED("text")))
def _(vtt: Vtt, nick: str, level: int, text: str):
    expect_line(vtt, nick, lambda line: line.get("text") == text and is_level_heading(line, level), f"the level {level} heading {text!r}")


@then(rx("{nick} draws the centered level {level} heading {text}", nick=QUOTED("nick"), level=INT("level"), text=QUOTED("text")))
def _(vtt: Vtt, nick: str, level: int, text: str):
    expect_centered_line(vtt, nick, lambda line: line.get("text") == text and is_level_heading(line, level), f"the level {level} heading {text!r}")


@then(rx("{nick} draws the centered line {text}", nick=QUOTED("nick"), text=QUOTED("text")))
def _(vtt: Vtt, nick: str, text: str):
    expect_centered_line(vtt, nick, lambda line: line.get("text") == text and not line.get("heading") and not line.get("bold"), f"the body line {text!r}")


@then(rx("{nick} draws the centered line {text} with {bold} bold", nick=QUOTED("nick"), text=QUOTED("text"), bold=QUOTED("bold")))
def _(vtt: Vtt, nick: str, text: str, bold: str):
    start = text.index(bold)
    expected = [[start, start + len(bold)]]
    expect_centered_line(vtt, nick, lambda line: line.get("text") == text and not line.get("heading") and bold_ranges_of(line) == expected, f"the line {text!r} with bold ranges {expected}")


@then(rx("{nick} draws the centered line {text} from its left edge", nick=QUOTED("nick"), text=QUOTED("text")))
def _(vtt: Vtt, nick: str, text: str):
    def from_left_edge(line: dict) -> bool:
        return line.get("text") == text and line.get("centered") is True and approx(float(line.get("offset", float("nan"))), 0.0, LAYOUT_TOLERANCE)

    expect_line(vtt, nick, from_left_edge, f"the centered line {text!r} starting at the left edge")


@then(rx("every line of {nick} is centered on its own text", nick=QUOTED("nick")))
def _(vtt: Vtt, nick: str):
    sole_page(vtt).barrier()

    def all_centered() -> bool:
        lines, text_width = note_lines(vtt, nick)
        return bool(lines) and all(is_centered_on_its_text(line, text_width) for line in lines)

    expect_eventually(all_centered, RECEIVE_SECONDS, f"every line of {nick!r} centered on its own text; it draws: {describe_lines(note_lines(vtt, nick)[0])} within {note_lines(vtt, nick)[1]}")


@then(rx("{nick} draws the line {text} with {bold} bold", nick=QUOTED("nick"), text=QUOTED("text"), bold=QUOTED("bold")))
def _(vtt: Vtt, nick: str, text: str, bold: str):
    start = text.index(bold)
    expected = [[start, start + len(bold)]]
    expect_line(vtt, nick, lambda line: line.get("text") == text and bold_ranges_of(line) == expected and not line.get("centered"), f"the uncentered line {text!r} with bold ranges {expected}")


@then(rx("{nick} draws a rule as its line {n}", nick=QUOTED("nick"), n=INT("n")))
def _(vtt: Vtt, nick: str, n: int):
    def ruled() -> bool:
        lines = note_lines(vtt, nick)[0]
        return len(lines) >= n and lines[n - 1].get("rule") is True and not lines[n - 1].get("text")

    sole_page(vtt).barrier()
    expect_eventually(ruled, RECEIVE_SECONDS, f"{nick!r} drawing a rule as its line {n}; it draws: {describe_lines(note_lines(vtt, nick)[0])}")


@then(rx("{nick} renders exactly {n} line{s}", nick=QUOTED("nick"), n=INT("n"), s=S()))
def _(vtt: Vtt, nick: str, n: int):
    sole_page(vtt).barrier()
    lines = note_lines(vtt, nick)[0]
    assert len(lines) == n, f"{nick!r} renders {len(lines)} lines, expected {n}: {describe_lines(lines)}"


@then(rx("the lines of {nick} together read its text", nick=QUOTED("nick")))
def _(vtt: Vtt, nick: str):
    sole_page(vtt).barrier()
    lines = note_lines(vtt, nick)[0]
    text = vtt.objects.object(nick)["props"]["text"]
    joined = "".join(str(line.get("text", "")) for line in lines)
    assert joined == text, f"the lines of {nick!r} read {joined!r}, not its text {text!r}, spaces included: {describe_lines(lines)}"


@then(rx("the two lines of {nick} are equally wide", nick=QUOTED("nick")))
def _(vtt: Vtt, nick: str):
    sole_page(vtt).barrier()
    lines = note_lines(vtt, nick)[0]
    assert len(lines) == 2, f"{nick!r} renders {len(lines)} lines, expected 2: {describe_lines(lines)}"
    first, second = (float(line["width"]) for line in lines)
    assert approx(first, second), f"the lines of {nick!r} are {first} and {second} wide: {describe_lines(lines)}"


@then(rx("the heading of {nick} is taller than its body line", nick=QUOTED("nick")))
def _(vtt: Vtt, nick: str):
    sole_page(vtt).barrier()
    lines = note_lines(vtt, nick)[0]
    heights = line_heights(vtt, nick)
    headings = [height for line, height in zip(lines, heights) if line.get("heading") is True]
    bodies = [height for line, height in zip(lines, heights) if is_plain_line(line)]
    assert headings and bodies, f"{nick!r} draws no heading and body line to compare: {describe_lines(lines)}"
    assert min(headings) > max(bodies), f"the heading of {nick!r} is {headings} high, its body lines {bodies}"


def heading_heights(vtt: Vtt, nick: str, level: int) -> list[float]:
    lines = note_lines(vtt, nick)[0]
    return [height for line, height in zip(lines, line_heights(vtt, nick)) if is_level_heading(line, level)]


@then(rx("the level 1 heading of {nick} is taller than its level 2 heading", nick=QUOTED("nick")))
def _(vtt: Vtt, nick: str):
    sole_page(vtt).barrier()
    first, second = heading_heights(vtt, nick, 1), heading_heights(vtt, nick, 2)
    assert first and second, f"{nick!r} draws no level 1 and level 2 heading to compare: {describe_lines(note_lines(vtt, nick)[0])}"
    assert min(first) > max(second), f"the level 1 heading of {nick!r} is {first} high, its level 2 heading {second}"


@then(rx("the level 2 heading of {nick} is taller than its body line", nick=QUOTED("nick")))
def _(vtt: Vtt, nick: str):
    sole_page(vtt).barrier()
    lines = note_lines(vtt, nick)[0]
    second = heading_heights(vtt, nick, 2)
    bodies = [height for line, height in zip(lines, line_heights(vtt, nick)) if is_plain_line(line)]
    assert second and bodies, f"{nick!r} draws no level 2 heading and body line to compare: {describe_lines(lines)}"
    assert min(second) > max(bodies), f"the level 2 heading of {nick!r} is {second} high, its body lines {bodies}"


@when(rx("another member resizes {nick} to fit its lines as body lines", nick=QUOTED("nick")))
def _(vtt: Vtt, nick: str):
    entry = note_entry(vtt, nick)
    lines = entry.get("lines") or []
    heights = line_heights(vtt, nick)
    assert "textHeight" in entry, f"UI-13: the render list entry of {nick!r} lacks textHeight: {sorted(entry)}"
    body = next((height for line, height in zip(lines, heights) if is_plain_line(line)), None)
    assert body is not None, f"{nick!r} draws no body line to measure: {describe_lines(lines)}"

    note = vtt.objects.object(nick)
    padding = float(note["h"]) - float(entry["textHeight"])
    post_by_another_member(vtt, vtt.objects.update_of(nick, {"h": padding + body * len(lines) + FIT_SLACK}))
