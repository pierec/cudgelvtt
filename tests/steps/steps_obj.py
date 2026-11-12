"""Step definitions: obj."""

from collections.abc import Callable

from pytest_bdd import then, when

from steps import images
from steps import objects as objs
from steps.harness import ECHO_TOLERANCE, approx, expect_eventually
from steps.rx import ENUM, INT, NUM, OPT, POINT, QUOTED, SIZE, WHO, rx
from steps.steps_common import expect_fields, op_events_since_mark, upload_recorded
from steps.vtt import JSON, Vtt

RECEIVE_SECONDS = 5.0
KIND = ENUM("kind", "note", "image", "shape", "room", "corridor")
SHAPE = ENUM("shape", "rect", "ellipse", "triangle", "hex")
UPLOAD_SIZE = (300, 200)


def uploaded_image_fields(vtt: Vtt, who: str) -> dict:
    reply = upload_recorded(vtt, who, images.png(*UPLOAD_SIZE))
    assert reply.status == 201, f"upload failed: {reply.status} {reply.text}"
    uploaded = reply.json
    return {"file": uploaded["file"], "natural_w": uploaded["natural_w"], "natural_h": uploaded["natural_h"]}


def valid_object_of(vtt: Vtt, who: str, kind: str, **fields) -> dict:
    if kind == "image":
        return objs.image(**uploaded_image_fields(vtt, who), **fields)
    return objs.valid_object(kind, **fields)


def connected_members(vtt: Vtt) -> list[str]:
    return [name for name, member in vtt.members.items() if member.live_connections and member.chamber == vtt.chamber]


def expect_every_member_sees(vtt: Vtt, nick: str, check: Callable[[JSON], bool]) -> None:
    names = connected_members(vtt)
    assert names, "no member has an event stream open"
    for who in names:
        vtt.expect_observed(who, nick, check, RECEIVE_SECONDS)


@then(rx("{who} receives {nick} with fields {fields}", who=WHO(), nick=QUOTED("nick"), fields=QUOTED("fields")))
def _(vtt: Vtt, who: str, nick: str, fields: str):
    found = vtt.expect_observed(who, nick, lambda o: True)
    expect_fields(found, fields, nick)


@then(rx("{who}'s snapshot has grid period {period}", who=WHO(), period=NUM("period")))
def _(vtt: Vtt, who: str, period: float):
    actual = vtt.member(who).snapshot["meta"]["grid_period"]
    assert approx(actual, period, ECHO_TOLERANCE), f"{who}'s snapshot has grid period {actual}, expected {period}"


@then(rx("{who} receives a meta op with grid period {period}", who=WHO(), period=NUM("period")))
def _(vtt: Vtt, who: str, period: float):
    def arrived() -> bool:
        events = vtt.member(who).stream.events_named("op", since_mark=True)
        patches = [e.data["op"].get("patch", {}) for e in events if e.data["op"]["type"] == "meta"]
        return any("grid_period" in p and approx(p["grid_period"], period, ECHO_TOLERANCE) for p in patches)

    expect_eventually(arrived, RECEIVE_SECONDS, f"{who} receiving a meta op with grid period {period}")


@when(rx("{who} adds a note {nick} at {at} without parent or rot", who=WHO(), nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    vtt.add_object(who, nick, objs.note(x=x, y=y, omit=("parent", "rot")))


@then(rx("{who} receives {nick} with parent {parent} at rot {rot}", who=WHO(), nick=QUOTED("nick"), parent=QUOTED("parent"), rot=NUM("rot")))
def _(vtt: Vtt, who: str, nick: str, parent: str, rot: float):
    vtt.expect_observed(who, nick, lambda o: o.get("parent") == parent and approx(o.get("rot", float("nan")), rot, ECHO_TOLERANCE))


@when(rx("{who} adds a note {nick} at {at} without a z", who=WHO(), nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    vtt.add_object(who, nick, objs.note(x=x, y=y, omit=("z",)))


@then(rx("{who} receives {nick} with z {z}", who=WHO(), nick=QUOTED("nick"), z=INT("z")))
def _(vtt: Vtt, who: str, nick: str, z: int):
    vtt.expect_observed(who, nick, lambda o: o.get("z") == z)


@when(rx("{who} adds a {kind} {nick} with rot {rot}", who=WHO(), kind=KIND, nick=QUOTED("nick"), rot=NUM("rot")))
def _(vtt: Vtt, who: str, kind: str, nick: str, rot: float):
    vtt.add_object(who, nick, valid_object_of(vtt, who, kind, rot=rot))


@then(rx("{who} receives {nick} with rot {rot}", who=WHO(), nick=QUOTED("nick"), rot=NUM("rot")))
def _(vtt: Vtt, who: str, nick: str, rot: float):
    vtt.expect_observed(who, nick, lambda o: approx(o.get("rot", float("nan")), rot, ECHO_TOLERANCE))


@when(rx("{who} adds a valid {kind} {nick}", who=WHO(), kind=KIND, nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, kind: str, nick: str):
    vtt.add_object(who, nick, valid_object_of(vtt, who, kind))


@then(rx("{who} receives {nick} of kind {kind}", who=WHO(), nick=QUOTED("nick"), kind=QUOTED("kind")))
def _(vtt: Vtt, who: str, nick: str, kind: str):
    vtt.expect_observed(who, nick, lambda o: o.get("kind") == kind)


@then(rx("{who} receives {nick} with props {fields}", who=WHO(), nick=QUOTED("nick"), fields=QUOTED("fields")))
def _(vtt: Vtt, who: str, nick: str, fields: str):
    found = vtt.expect_observed(who, nick, lambda o: isinstance(o.get("props"), dict))
    expect_fields(found["props"], fields, f"{nick} props")


@then(rx("{nick} has shape {shape}", nick=QUOTED("nick"), shape=QUOTED("shape")))
def _(vtt: Vtt, nick: str, shape: str):
    expect_every_member_sees(vtt, nick, lambda o: o.get("props", {}).get("shape") == shape)


@when(rx("{who} adds a {shape} shape {nick} at {at} sized {size}", who=WHO(), shape=SHAPE, nick=QUOTED("nick"), at=POINT(), size=SIZE()))
def _(vtt: Vtt, who: str, shape: str, nick: str, x: float, y: float, w: float, h: float):
    vtt.add_object(who, nick, objs.shape(shape=shape, x=x, y=y, w=w, h=h))


@then(rx("{who} receives an update of {nick} to {size}", who=WHO(), nick=QUOTED("nick"), size=SIZE()))
def _(vtt: Vtt, who: str, nick: str, w: float, h: float):
    def resized() -> bool:
        patches = [e.data["op"]["patch"] for e in op_events_since_mark(vtt, who, "update", nick)]
        return any("w" in p and "h" in p and approx(p["w"], w, ECHO_TOLERANCE) and approx(p["h"], h, ECHO_TOLERANCE) for p in patches)

    expect_eventually(resized, RECEIVE_SECONDS, f"{who} receiving an update of {nick!r} to {w} by {h}")


@when(rx("{who} adds an image {nick} referencing that upload", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    assert vtt.last_upload is not None, "no upload has been made"
    uploaded = vtt.last_upload["reply"].json
    vtt.add_object(who, nick, objs.image(file=uploaded["file"], natural_w=uploaded["natural_w"], natural_h=uploaded["natural_h"]))


@when(rx("{who} adds a corridor {nick} at {at} of width {width} with points:", who=WHO(), nick=QUOTED("nick"), at=POINT(), width=NUM("width")))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, width: float, datatable: list[list[str]]):
    header, *rows = datatable
    assert header == ["type", "a", "b", "c"], f"point table header is {header}"
    points = [corridor_point(vtt, *row) for row in rows]
    vtt.add_object(who, nick, objs.corridor(x=x, y=y, width=width, points=points))


def corridor_point(vtt: Vtt, kind: str, a: str, b: str, c: str) -> dict:
    if kind == "free":
        return objs.free_point(float(a), float(b))
    assert kind == "attached", f"unknown point type {kind!r}"
    return objs.attached_point(vtt.objects.id_of(a), b, float(c))


def added_corridor(vtt: Vtt) -> str:
    assert vtt.last_op is not None and vtt.last_op["type"] == "add", "no corridor was added"
    nick = vtt.objects.nick_of(vtt.last_op["object"]["id"])
    assert nick is not None, "the added corridor has no nickname"
    return nick


def last_corridor_point(corridor: dict) -> dict:
    return (corridor.get("props", {}).get("points") or [{}])[-1]


@then(rx("the corridor's last point references {room} side {side} at t {t}", room=QUOTED("room"), side=QUOTED("side"), t=NUM("t")))
def _(vtt: Vtt, room: str, side: str, t: float):
    def references(corridor: dict) -> bool:
        point = last_corridor_point(corridor)
        return point.get("room") == vtt.objects.id_of(room) and point.get("side") == side and approx(point.get("t", float("nan")), t, ECHO_TOLERANCE)

    expect_every_member_sees(vtt, added_corridor(vtt), references)


@then(rx("the corridor's last point references door {n} of {room}", n=INT("n"), room=QUOTED("room")))
def _(vtt: Vtt, n: int, room: str):
    expected = objs.door_attachment(vtt.objects.id_of(room), n)
    expect_every_member_sees(vtt, added_corridor(vtt), lambda corridor: last_corridor_point(corridor) == expected)


@when(rx("{who} adds a corridor {nick} with route {route}", who=WHO(), nick=QUOTED("nick"), route=QUOTED("route")))
def _(vtt: Vtt, who: str, nick: str, route: str):
    vtt.add_object(who, nick, objs.corridor(route=route))


@then(rx("{who} receives {nick} with route {route}", who=WHO(), nick=QUOTED("nick"), route=QUOTED("route")))
def _(vtt: Vtt, who: str, nick: str, route: str):
    vtt.expect_observed(who, nick, lambda corridor: corridor.get("props", {}).get("route") == route)


@when(rx("{who} adds a corridor {nick} sized {size}", who=WHO(), nick=QUOTED("nick"), size=SIZE()))
def _(vtt: Vtt, who: str, nick: str, w: float, h: float):
    vtt.add_object(who, nick, objs.corridor(w=w, h=h))


@then(
    rx(
        "{who} receives {nick} with a door on side {side} at t {t} numbered {n}{label}",
        who=WHO(),
        nick=QUOTED("nick"),
        side=QUOTED("side"),
        t=NUM("t"),
        n=INT("n"),
        label=OPT(" labelled ", QUOTED("label")),
    )
)
def _(vtt: Vtt, who: str, nick: str, side: str, t: float, n: int, label: str | None):
    def has_door(room: dict) -> bool:
        doors = room.get("props", {}).get("doors", [])
        return any(
            d.get("side") == side and approx(d.get("t", float("nan")), t, ECHO_TOLERANCE) and d.get("n") == n and (label is None or d.get("label") == label)
            for d in doors
        )

    vtt.expect_observed(who, nick, has_door)
