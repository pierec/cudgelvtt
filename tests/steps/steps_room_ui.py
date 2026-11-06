"""Step definitions: room_ui."""

from typing import Any

import pytest
from pytest_bdd import given, then, when

from steps import objects as objs
from steps.harness import approx, expect_eventually
from steps.rx import ENUM, INT, NUM, POINT, QUOTED, SIZE, WHO, rx
from steps.steps_common import DRAG_INTERMEDIATE, RECEIVE_SECONDS, SHAPE, expect_model_object, model_of, object_fields, room_props
from steps.vtt import Vtt

NEW_NOTE = "the new note"
WALL = ENUM("wall", "north", "east", "south", "west")
SIDE_OF = {"north": "N", "east": "E", "south": "S", "west": "W"}
DOOR_CLICK_ORDER = [0.5, 0.1, 0.9, 0.3, 0.7]


@pytest.fixture
def door_target() -> dict[str, Any]:
    """The room, door number, and side that "that door" refers to."""
    return {}


def room_doors(vtt: Vtt, who: str, nick: str) -> list[dict]:
    return model_of(vtt, who, nick).get("props", {}).get("doors", [])


def parent_of(vtt: Vtt, who: str, nick: str) -> str | None:
    return expect_model_object(vtt, who, nick).get("parent") or ""


def expect_parent(vtt: Vtt, who: str, nick: str, parent: str | None) -> None:
    page = vtt.chamber_page(who)
    page.barrier()
    expected = vtt.objects.id_of(parent) if parent else ""
    expect_eventually(lambda: parent_of(vtt, who, nick) == expected, RECEIVE_SECONDS, f"{nick!r} with parent {parent!r} in {who}'s model")


def expect_update_sent(vtt: Vtt, who: str, nick: str) -> None:
    page = vtt.chamber_page(who)
    object_id = vtt.objects.id_of(nick)
    expect_eventually(
        lambda: any(op["type"] == "update" and op["id"] == object_id for op in page.sent_ops()),
        RECEIVE_SECONDS,
        f"{who}'s drag sending an update of {nick!r}",
    )


def seed_room_with_doors(vtt: Vtt, nick: str, x: float, y: float, w: float, h: float, doors: list[dict]) -> None:
    fields = object_fields(vtt, x, y, w, h)
    vtt.seed(nick, objs.room(props={**objs.default_props("room"), **room_props("rect", None), "doors": doors}, **fields))


@given(
    rx(
        "a board open for {who} containing a {shape} room {nick} at {at} sized {size}",
        who=WHO(),
        shape=SHAPE,
        nick=QUOTED("nick"),
        at=POINT(),
        size=SIZE(),
    )
)
def _(vtt: Vtt, who: str, shape: str, nick: str, x: float, y: float, w: float, h: float):
    vtt.open_chamber_page(who)
    vtt.seed(nick, objs.room(props={**objs.default_props("room"), "shape": shape}, **object_fields(vtt, x, y, w, h)))


@given(rx("a rect room {nick} at {at} sized {size} with door numbers {numbers}", nick=QUOTED("nick"), at=POINT(), size=SIZE(), numbers=QUOTED("numbers")))
def _(vtt: Vtt, nick: str, x: float, y: float, w: float, h: float, numbers: str):
    listed = [int(n) for n in numbers.split(", ")]
    doors = [objs.door("W", (index + 1) / (len(listed) + 1), n) for index, n in enumerate(listed)]
    seed_room_with_doors(vtt, nick, x, y, w, h, doors)


@given(rx("a rect room {nick} at {at} sized {size} with a north door at t {t}", nick=QUOTED("nick"), at=POINT(), size=SIZE(), t=NUM("t")))
def _(vtt: Vtt, door_target: dict, nick: str, x: float, y: float, w: float, h: float, t: float):
    seed_room_with_doors(vtt, nick, x, y, w, h, [objs.door("N", t, 1)])
    door_target.update(room=nick, number=1, side="N")


@when(rx("{who} drags {nick} so its center lands at {at}", who=WHO(), nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    vtt.chamber_page(who).drag_object(vtt.objects.id_of(nick), center_to=(x, y), intermediate=DRAG_INTERMEDIATE)
    expect_update_sent(vtt, who, nick)


@when(rx("{who} drags {nick} across {room} so its center lands at {at}", who=WHO(), nick=QUOTED("nick"), room=QUOTED("room"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, room: str, x: float, y: float):
    page = vtt.chamber_page(who)
    over = page.render_center(vtt.objects.id_of(room))
    page.drag_object(vtt.objects.id_of(nick), center_to=(x, y), via=[over], intermediate=DRAG_INTERMEDIATE)
    expect_update_sent(vtt, who, nick)


@when(rx("{who} places a new note with the note tool at {at}", who=WHO(), at=POINT()))
def _(vtt: Vtt, who: str, x: float, y: float):
    vtt.chamber_page(who).place_note(NEW_NOTE, at=(x, y))


@then(rx("{nick} is not a child of {parent} in {who}'s model", nick=QUOTED("nick"), parent=QUOTED("parent"), who=WHO()))
def _(vtt: Vtt, nick: str, parent: str, who: str):
    vtt.chamber_page(who).barrier()
    actual = parent_of(vtt, who, nick)
    assert actual != vtt.objects.id_of(parent), f"{nick!r} is a child of {parent!r} in {who}'s model"


@then(rx("{nick} has no parent in {who}'s model", nick=QUOTED("nick"), who=WHO()))
def _(vtt: Vtt, nick: str, who: str):
    expect_parent(vtt, who, nick, None)


@then(rx("the new note is a child of {parent} in {who}'s model", parent=QUOTED("parent"), who=WHO()))
def _(vtt: Vtt, parent: str, who: str):
    expect_parent(vtt, who, NEW_NOTE, parent)


@when(rx("{who} clicks the {wall} wall of {nick} with the door tool", who=WHO(), wall=WALL, nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, wall: str, nick: str):
    vtt.chamber_page(who).click_wall(vtt.objects.id_of(nick), SIDE_OF[wall])


@when(rx("{who} adds {n} doors to the {wall} wall of {nick} with the door tool", who=WHO(), n=INT("n"), wall=WALL, nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, n: int, wall: str, nick: str):
    assert n <= len(DOOR_CLICK_ORDER), f"at most {len(DOOR_CLICK_ORDER)} doors can be added with distinct clicks"
    page = vtt.chamber_page(who)
    for t in DOOR_CLICK_ORDER[:n]:
        page.click_wall(vtt.objects.id_of(nick), SIDE_OF[wall], t)


@when(rx("{who} drags that door to t {t} with the door tool", who=WHO(), t=NUM("t")))
def _(vtt: Vtt, door_target: dict, who: str, t: float):
    assert door_target, "no door has been set up"
    vtt.chamber_page(who).drag_door(vtt.objects.id_of(door_target["room"]), door_target["number"], door_target["side"], t)


@when(rx("{who} clicks that door with the door tool", who=WHO()))
def _(vtt: Vtt, door_target: dict, who: str):
    assert door_target, "no door has been set up"
    vtt.chamber_page(who).click_door(vtt.objects.id_of(door_target["room"]), door_target["number"])


@then(rx("{nick} has a door numbered {n} in {who}'s model", nick=QUOTED("nick"), n=INT("n"), who=WHO()))
def _(vtt: Vtt, nick: str, n: int, who: str):
    expect_eventually(lambda: n in [d["n"] for d in room_doors(vtt, who, nick)], RECEIVE_SECONDS, f"{nick!r} with a door numbered {n} in {who}'s model")


@then(rx("{nick} has no doors in {who}'s model", nick=QUOTED("nick"), who=WHO()))
def _(vtt: Vtt, nick: str, who: str):
    vtt.chamber_page(who).barrier()
    expect_model_object(vtt, who, nick)
    doors = room_doors(vtt, who, nick)
    assert doors == [], f"{nick!r} still has doors in {who}'s model: {doors}"


@then(rx("{who}'s render list labels the door of {nick} with {label}", who=WHO(), nick=QUOTED("nick"), label=QUOTED("label")))
def _(vtt: Vtt, who: str, nick: str, label: str):
    page = vtt.chamber_page(who)
    object_id = vtt.objects.id_of(nick)
    expect_eventually(lambda: label in [str(d["n"]) for d in page.render_doors(object_id)], RECEIVE_SECONDS, f"a door of {nick!r} labelled {label!r} in {who}'s render list")


@then(rx("the {wall} doors of {nick} are at t {ts} in {who}'s model", wall=WALL, nick=QUOTED("nick"), ts=QUOTED("ts"), who=WHO()))
def _(vtt: Vtt, wall: str, nick: str, ts: str, who: str):
    expected = sorted(float(t) for t in ts.split(", "))

    def spread() -> bool:
        actual = sorted(d["t"] for d in room_doors(vtt, who, nick) if d["side"] == SIDE_OF[wall])
        return len(actual) == len(expected) and all(approx(a, e) for a, e in zip(actual, expected))

    expect_eventually(spread, RECEIVE_SECONDS, f"the {wall} doors of {nick!r} at t {expected} in {who}'s model")


@then(rx("the {wall} door of {nick} is at t {t} in {who}'s model", wall=WALL, nick=QUOTED("nick"), t=NUM("t"), who=WHO()))
def _(vtt: Vtt, wall: str, nick: str, t: float, who: str):
    def moved() -> bool:
        ts = [d["t"] for d in room_doors(vtt, who, nick) if d["side"] == SIDE_OF[wall]]
        return len(ts) == 1 and approx(ts[0], t)

    expect_eventually(moved, RECEIVE_SECONDS, f"the only {wall} door of {nick!r} at t {t} in {who}'s model")
