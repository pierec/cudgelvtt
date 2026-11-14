"""Step definitions: obj_ui."""

from typing import Any

from pytest_bdd import given, then, when

from steps import objects as objs
from steps.harness import ECHO_TOLERANCE, approx, expect_eventually
from steps.rx import ENUM, INT, POINT, QUOTED, SIZE, WHO, rx
from steps.steps_common import RECEIVE_SECONDS, object_fields, sole_page
from steps.vtt import Vtt

FIT_TOLERANCE = 0.01  # the client computes the fit-within-400 size, which can be fractional
NOTE_ORIGIN = (50.0, 50.0)
NOTE_SPACING = 160.0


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
        vtt.objects.adopt(name, name)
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


@given(rx("a board open for {who} containing a note {nick} sized {size} with text {text}", who=WHO(), nick=QUOTED("nick"), size=SIZE(), text=QUOTED("text")))
def _(vtt: Vtt, who: str, nick: str, w: float, h: float, text: str):
    vtt.open_chamber_page(who)
    vtt.seed(nick, objs.note(**object_fields(vtt, *NOTE_ORIGIN, w, h), text=text))


@when(rx("{who} brings {nick} to the front", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = vtt.chamber_page(who)
    page.select([vtt.objects.id_of(nick)])
    page.popover_front()
    page.settle()


@when(rx("{who} sends {nick} to the back", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = vtt.chamber_page(who)
    page.select([vtt.objects.id_of(nick)])
    page.popover_back()
    page.settle()


@then(rx("{who}'s render list has the first corner of {nick} at {at}", who=WHO(), nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    page = vtt.chamber_page(who)
    object_id = vtt.objects.id_of(nick)

    def cornered() -> bool:
        cx, cy = page.render_corners(object_id)[0]
        return approx(cx, x) and approx(cy, y)

    expect_eventually(cornered, RECEIVE_SECONDS, f"the first corner of {nick!r} at ({x}, {y}) in {who}'s render list")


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
