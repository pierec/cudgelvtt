"""Steps whose phrase appears in two or more feature files, and the foundational ones.

Phrases that `@ui` scenarios share with `@http` ones dispatch per member: when `who` has a
chamber page open (`who in vtt.chamber_pages`) the action goes through that member's `Chamber` page object;
objects are always seeded over HTTP by the helper member and the browser model is awaited
(`Vtt.await_echo`).
"""

import re
import time
from typing import TYPE_CHECKING, Any

import pytest
from pytest_bdd import given, then, when

from steps import images
from steps import objects as objs
from steps.harness import ECHO_TOLERANCE, approx, expect_close, expect_eventually
from steps.members import Reply, StreamEvent
from steps.rx import ENUM, INT, NAMES, NUM, OPT, POINT, QUOTED, S, SIZE, WHO, Fragment, rx, split_names
from steps.vtt import Vtt

if TYPE_CHECKING:
    from steps.chamber import Chamber

SETTLE_SECONDS = 0.3
RECEIVE_SECONDS = 5.0
DRAG_INTERMEDIATE = 3
FORM_BLOCK = re.compile(r"<form\b.*?</form\s*>", re.IGNORECASE | re.DOTALL)
OBOL_INPUT = re.compile(r"<input\b[^>]*obol", re.IGNORECASE | re.DOTALL)
STATIC_SCRIPT = re.compile(r"""<script\b[^>]*\bsrc\s*=\s*["']/static/[^"']+["']""", re.IGNORECASE | re.DOTALL)
SHAPE = ENUM("shape", "rect", "ellipse", "triangle", "hex")
DOORS_CLAUSE = Fragment(r"(?P<with_doors> with doors:)?")
LOST_SOUL = re.compile(r"Lost soul #[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}")


def object_fields(
    vtt: Vtt,
    x: float,
    y: float,
    w: float | None = None,
    h: float | None = None,
    z: int | None = None,
    rot: float | None = None,
    parent: str | None = None,
) -> dict:
    fields: dict = {"x": x, "y": y}
    if w is not None:
        fields.update(w=w, h=h)
    if z is not None:
        fields["z"] = z
    if rot is not None:
        fields["rot"] = rot
    if parent is not None:
        fields["parent"] = vtt.objects.id_of(parent)
    return fields


def doors_from(datatable: list[list[str]] | None) -> list[dict]:
    """Doors from a `side | t | n` table, with an optional `label` column."""
    if not datatable:
        return []
    header, *rows = datatable
    assert header in (["side", "t", "n"], ["side", "t", "n", "label"]), f"door table header is {header}"
    return [objs.door(row[0], float(row[1]), int(row[2]), row[3] if len(row) > 3 else None) for row in rows]


def room_props(shape: str, datatable: list[list[str]] | None) -> dict:
    props: dict = {"shape": shape}
    if datatable is not None:
        props["doors"] = doors_from(datatable)
    return props


def seed_room_with_doors(vtt: Vtt, nick: str, x: float, y: float, w: float, h: float, doors: list[dict]) -> None:
    fields = object_fields(vtt, x, y, w, h)
    vtt.seed(nick, objs.room(props={**objs.default_props("room"), **room_props("rect", None), "doors": doors}, **fields))


def seed_corridor(vtt: Vtt, nick: str, room: str, side: str, t: float, anchor: tuple[float, float] | None) -> int:
    ax, ay = anchor or vtt.corridor_anchor
    points = [objs.free_point(0, 0), objs.attached_point(vtt.objects.id_of(room), side, t)]
    return vtt.seed(nick, objs.corridor(x=ax, y=ay, points=points))


def last_point(vtt: Vtt, who: str, nick: str) -> dict:
    """The last corridor point in `who`'s model; empty when the corridor is absent."""
    points = model_of(vtt, who, nick).get("props", {}).get("points")
    return points[-1] if points else {}


def snapshot_object(vtt: Vtt, who: str, nick: str) -> dict | None:
    object_id = vtt.objects.id_of(nick)
    return next((o for o in vtt.member(who).snapshot["objects"] if o["id"] == object_id), None)


def expect_snapshot_object(vtt: Vtt, who: str, nick: str) -> dict:
    found = snapshot_object(vtt, who, nick)
    assert found is not None, f"{who}'s snapshot has no {nick!r}"
    return found


def expect_position(obj: dict, x: float, y: float, what: str, tolerance: float = ECHO_TOLERANCE) -> None:
    expect_close(obj["x"], x, f"{what} x", tolerance)
    expect_close(obj["y"], y, f"{what} y", tolerance)


def expect_applied(reply: Reply) -> None:
    assert reply.status == 200, f"expected the op to apply, got {reply.status}: {reply.text}"
    assert isinstance(reply.seq, int), f"expected a numeric seq, got {reply.text}"


def post_by_another_member(vtt: Vtt, op: dict) -> None:
    reply = vtt.post_op(vtt.helper.name, op)
    expect_applied(reply)
    vtt.await_echo(reply.seq)


def expect_rejected(reply: Reply, status: int, code: str) -> None:
    assert reply.status == status, f"expected status {status}, got {reply.status}: {reply.text}"
    assert reply.error == code, f"expected code {code!r}, got {reply.text}"


def post_applied(vtt: Vtt, who: str, op: dict) -> Reply:
    reply = vtt.post_op(who, op)
    expect_applied(reply)
    return reply


def op_events_since_mark(vtt: Vtt, who: str, op_type: str | None = None, nick: str | None = None) -> list[StreamEvent]:
    """The op events `who` received since the scenario's `When`, optionally only of `op_type` on `nick`."""
    object_id = None if nick is None else vtt.objects.id_of(nick)
    events = vtt.member(who).stream.events_named("op", since_mark=True)
    return [
        e
        for e in events
        if (op_type is None or e.data["op"]["type"] == op_type) and (object_id is None or e.data["op"].get("id") == object_id)
    ]


def expect_op_event(vtt: Vtt, who: str, op_type: str | None = None, nick: str | None = None) -> StreamEvent:
    """Wait for the first matching op event since the mark and return it."""
    what = f"{who} receiving {'an' if op_type is None else 'a ' + op_type} op event" + ("" if nick is None else f" for {nick!r}")
    return expect_eventually(lambda: next(iter(op_events_since_mark(vtt, who, op_type, nick)), None), RECEIVE_SECONDS, what)


def is_valid_grid_period(period: float) -> bool:
    return period > 0


def forms_of(html: str) -> list[str]:
    return FORM_BLOCK.findall(html)


def has_obol_input(form: str) -> bool:
    return OBOL_INPUT.search(form) is not None


def expect_forms(html: str, with_obol_input: bool, what: str) -> None:
    matching = [form for form in forms_of(html) if has_obol_input(form) == with_obol_input]
    kind = "with" if with_obol_input else "without"
    assert matching, f"no {what} (a form {kind} an obol input) in the page:\n{html[:500]}"


def expect_fields(actual: dict, fields: str, what: str) -> None:
    expected = {name.strip() for name in fields.split(",")}
    assert set(actual) == expected, f"{what} has fields {sorted(actual)}, expected {sorted(expected)}"


def expect_op_count(vtt: Vtt, who: str, count: int) -> None:
    stream = vtt.member(who).stream
    expect_eventually(lambda: len(stream.events_named("op", since_mark=True)) >= count, RECEIVE_SECONDS, f"{who} receiving {count} op(s)")
    time.sleep(SETTLE_SECONDS)
    received = len(stream.events_named("op", since_mark=True))
    assert received == count, f"{who} received {received} op(s), expected exactly {count}"


def expect_presence(vtt: Vtt, who: str, status: str, name: str, seconds: float) -> None:
    stream = vtt.member(who).stream

    def seen() -> bool:
        events = [event.data for event in stream.events_named("presence", since_mark=True)]
        return any(e.get("status") == status and e.get("name") == name for e in events)

    expect_eventually(seen, seconds, f"{who} receiving presence {status!r} naming {name!r}")


def expect_sent_ops(vtt: Vtt, who: str, count: int) -> None:
    page = vtt.chamber_page(who)
    expect_eventually(lambda: len(page.sent_ops()) >= count, RECEIVE_SECONDS, f"{who} sending {count} op(s)")
    page.barrier()
    sent = page.sent_ops()
    assert len(sent) == count, f"{who} sent {len(sent)} op(s), expected {count}: {sent}"


def model_of(vtt: Vtt, who: str, nick: str) -> dict:
    """The nicknamed object in `who`'s model, or an empty dict when absent."""
    return vtt.chamber_page(who).model_object(vtt.objects.id_of(nick)) or {}


def expect_model_object(vtt: Vtt, who: str, nick: str) -> dict:
    model = vtt.chamber_page(who).model_object(vtt.objects.id_of(nick))
    assert model is not None, f"{nick!r} is not in {who}'s model"
    return model


def expect_gone(vtt: Vtt, who: str, nick: str) -> None:
    vtt.chamber_page(who).barrier()
    expect_eventually(lambda: vtt.chamber_page(who).model_object(vtt.objects.id_of(nick)) is None, RECEIVE_SECONDS, f"{nick!r} leaving {who}'s model")


def sole_page(vtt: Vtt) -> "Chamber":
    assert len(vtt.chamber_pages) == 1, f"expected exactly one open board, found {sorted(vtt.chamber_pages)}"
    return next(iter(vtt.chamber_pages.values()))


def expect_still_shown(vtt: Vtt, who: str, nick: str) -> None:
    vtt.chamber_page(who).barrier()
    expect_model_object(vtt, who, nick)


def display(vtt: Vtt, object_id: str) -> str:
    return vtt.objects.nick_of(object_id) or object_id


@pytest.fixture
def door_target() -> dict[str, Any]:
    """The room, door number, and side that "that door" refers to."""
    return {}


NOTE_TAIL = dict(at=POINT(), size=OPT(" sized ", SIZE()), z=OPT(" with z ", INT("z")), rot=OPT(" with rot ", NUM("rot")), inside=OPT(" inside ", QUOTED("parent")))



@given("a server configured with:")
def _(vtt: Vtt, datatable: list[list[str]]):
    for key, value in datatable:
        vtt.server.configure(key, value)


@given("a server configured through the environment with:")
def _(vtt: Vtt, datatable: list[list[str]]):
    for name, value in datatable:
        vtt.server.set_env(name, value)


@when("the server is stopped")
def _(vtt: Vtt):
    assert vtt.server.stop() is not None, f"graceful shutdown hung and needed SIGKILL:\n{vtt.server.output}"


@when("the server is started again")
def _(vtt: Vtt):
    vtt.server.start()


@when("the server restarts")
def _(vtt: Vtt):
    vtt.server.restart()


@when("the server is killed with SIGKILL")
def _(vtt: Vtt):
    vtt.server.kill()


@when("the server receives SIGTERM")
def _(vtt: Vtt):
    vtt.server.terminate()


@then(rx("the server process exits with status {code} within {seconds} seconds", code=INT("code"), seconds=NUM("seconds")))
def _(vtt: Vtt, code: int, seconds: float):
    assert vtt.server.wait_for_exit(seconds) == code, f"server exit status is {vtt.server.exit_code}\n{vtt.server.output}"


@when(rx("{seconds} seconds pass", seconds=NUM("seconds")))
@when(rx("{seconds} second passes", seconds=NUM("seconds")))
def _(seconds: float):
    time.sleep(seconds)



@given(rx("a visitor created a chamber named {name}", name=QUOTED("name")))
def _(vtt: Vtt, name: str):
    reply = vtt.create_chamber(name)
    assert reply.status == 201, f"chamber creation failed: {reply.status} {reply.text}"


@when(rx("a visitor creates a chamber named {name}", name=QUOTED("name")))
def _(vtt: Vtt, name: str):
    vtt.create_chamber(name)


@given(rx("a chamber joined by {who}", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.joined(who)


@given(rx("a chamber with {names} connected", names=NAMES()))
def _(vtt: Vtt, names: str):
    vtt.connected(*split_names(names))


@when(rx("{who} joins the chamber", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.join(who)


@when(rx("{who} joins a new chamber", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.create_chamber()
    vtt.join(who)


@when(rx("{who} joins with the obol {obol}", who=WHO(), obol=QUOTED("obol")))
def _(vtt: Vtt, who: str, obol: str):
    vtt.join(who, obol=obol, take_name=False)


@when(rx("{who} changes the display name to {name}", who=WHO(), name=QUOTED("name")))
def _(vtt: Vtt, who: str, name: str):
    vtt.member(who).rename(name)


@when(rx("{who} connects", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.connect(who)


@when(rx("{who} reconnects", who=WHO()))
def _(vtt: Vtt, who: str):
    member = vtt.member(who)
    for connection in member.live_connections:
        connection.close()
    vtt.connect(who)


@when(rx("{who} disconnects", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.member(who).disconnect()


@when("a visitor requests the chamber page")
def _(vtt: Vtt):
    vtt.visitor.get(vtt.current_chamber.path)


@when(rx("{who} loads the chamber page", who=WHO()))
def _(vtt: Vtt, who: str):
    if who in vtt.chamber_pages:
        vtt.chamber_page(who).load_chamber_page()
    else:
        vtt.last_page = vtt.member(who).get(vtt.current_chamber.path)



def upload_recorded(vtt: Vtt, who: str, content: bytes, content_type: str = "image/png") -> Reply:
    if who in vtt.chamber_pages:
        reply = vtt.chamber_page(who).upload(content, content_type)
    else:
        reply = vtt.member(who).upload(content, content_type)
    vtt.last_upload = {"bytes": content, "reply": reply}
    return reply


@given(rx("{who} uploaded a {w} by {h} {color}PNG", who=WHO(), w=INT("w"), h=INT("h"), color=OPT("", Fragment(rf"(?P<color>{'|'.join(images.COLORS)}) "))))
def _(vtt: Vtt, who: str, w: int, h: int, color: str | None):
    content = images.png(w, h) if color is None else images.png_solid(w, h, images.COLORS[color])
    reply = upload_recorded(vtt, who, content)
    assert reply.status == 201, f"upload failed: {reply.status} {reply.text}"


@when(rx("{who} uploads the same PNG again", who=WHO()))
def _(vtt: Vtt, who: str):
    assert vtt.last_upload is not None, "no upload has been made"
    content, first = vtt.last_upload["bytes"], vtt.last_upload["reply"]
    second = upload_recorded(vtt, who, content)
    vtt.last_upload = {"bytes": content, "reply": first, "again": second}


@when(rx("{who} requests that upload", who=WHO()))
def _(vtt: Vtt, who: str):
    assert vtt.last_upload is not None, "no upload has been made"
    vtt.member(who).fetch_image(vtt.last_upload["reply"].json["file"])


@given(rx("an image {nick} referencing that upload{at} sized {size}", nick=QUOTED("nick"), at=OPT(" at ", POINT()), size=SIZE()))
def _(vtt: Vtt, nick: str, x: float | None, y: float | None, w: float, h: float):
    assert vtt.last_upload is not None, "no upload has been made"
    uploaded = vtt.last_upload["reply"].json
    fields = object_fields(vtt, x or 0, y or 0, w, h)
    vtt.seed(nick, objs.image(file=uploaded["file"], natural_w=uploaded["natural_w"], natural_h=uploaded["natural_h"], **fields))



@given(rx("a note {nick} at {at}{size}{z}{rot}{inside}", nick=QUOTED("nick"), **NOTE_TAIL))
def _(vtt: Vtt, nick: str, x: float, y: float, w: float | None, h: float | None, z: int | None, rot: float | None, parent: str | None):
    vtt.seed(nick, objs.note(**object_fields(vtt, x, y, w, h, z, rot, parent)))


@given(
    rx(
        "{article} {shape} room {nick} at {at} sized {size}{z}{label}{color}{doors}",
        article=ENUM("article", "a", "an"),
        shape=SHAPE,
        nick=QUOTED("nick"),
        at=POINT(),
        size=SIZE(),
        z=OPT(" with z ", INT("z")),
        label=OPT(" labelled ", QUOTED("label")),
        color=OPT(" with color ", QUOTED("color")),
        doors=DOORS_CLAUSE,
    )
)
def _(vtt: Vtt, shape: str, nick: str, x: float, y: float, w: float, h: float, z: int | None, label: str | None, color: str | None, datatable: list[list[str]] | None = None):
    fields = object_fields(vtt, x, y, w, h, z)
    props = {**objs.default_props("room"), **room_props(shape, datatable)}
    if label is not None:
        props["label"] = label
    if color is not None:
        props["color"] = color
    vtt.seed(nick, objs.room(props=props, **fields))


@given(rx("a rect room {nick} at {at} sized {size} with a north door at t {t}", nick=QUOTED("nick"), at=POINT(), size=SIZE(), t=NUM("t")))
def _(vtt: Vtt, door_target: dict, nick: str, x: float, y: float, w: float, h: float, t: float):
    seed_room_with_doors(vtt, nick, x, y, w, h, [objs.door("N", t, 1)])
    door_target.update(room=nick, number=1, side="N")


@given(
    rx(
        "a corridor {nick}{anchor} attached to side {side} of {room} at t {t}",
        nick=QUOTED("nick"),
        anchor=OPT(" anchored at ", POINT("ax", "ay")),
        side=QUOTED("side"),
        room=QUOTED("room"),
        t=NUM("t"),
    )
)
def _(vtt: Vtt, nick: str, ax: float | None, ay: float | None, side: str, room: str, t: float):
    seed_corridor(vtt, nick, room, side, t, None if ax is None else (ax, ay))


@given(rx("the grid period is {period}", period=NUM("period")))
def _(vtt: Vtt, period: float):
    post_by_another_member(vtt, objs.meta_op(grid_period=period))


@given(rx("{who} added {n} notes", who=WHO(), n=INT("n")))
@when(rx("{who} adds {n} notes", who=WHO(), n=INT("n")))
def _(vtt: Vtt, who: str, n: int):
    reply = None
    for index in range(n):
        reply = vtt.post_op(who, objs.add_op(objs.note(x=index * 10, y=0)))
        expect_applied(reply)
    if reply is not None and reply.seq is not None:
        vtt.await_echo(reply.seq)


@when(rx("{who} adds a note {nick} at {at}{size}{z}", who=WHO(), nick=QUOTED("nick"), at=POINT(), size=OPT(" sized ", SIZE()), z=OPT(" with z ", INT("z"))))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, w: float | None, h: float | None, z: int | None):
    vtt.add_object(who, nick, objs.note(**object_fields(vtt, x, y, w, h, z)))


@when(
    rx(
        "{who} adds {article} {shape} room {nick}{at}{size}{doors}",
        who=WHO(),
        article=ENUM("article", "a", "an"),
        shape=SHAPE,
        nick=QUOTED("nick"),
        at=OPT(" at ", POINT()),
        size=OPT(" sized ", SIZE()),
        doors=DOORS_CLAUSE,
    )
)
def _(vtt: Vtt, who: str, shape: str, nick: str, x: float | None, y: float | None, w: float | None, h: float | None, datatable: list[list[str]] | None = None):
    fields = object_fields(vtt, x or 0, y or 0, w, h)
    vtt.add_object(who, nick, objs.room(props={**objs.default_props("room"), **room_props(shape, datatable)}, **fields))



@given(rx("{who} deleted {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    object_id = vtt.objects.id_of(nick)
    if who in vtt.chamber_pages:
        vtt.chamber_page(who).delete_object(object_id)
        return
    reply = vtt.post_op(who, objs.delete_op(object_id))
    expect_applied(reply)
    vtt.await_echo(reply.seq)


@when(rx("{who} adds a corridor{nick} attached to door {n} of {room}", who=WHO(), nick=OPT(" ", QUOTED("nick")), n=INT("n"), room=QUOTED("room")))
def _(vtt: Vtt, who: str, nick: str | None, n: int, room: str):
    corridor = objs.corridor(points=[objs.free_point(0, 0), objs.door_attachment(vtt.objects.id_of(room), n)])
    if nick is None:
        vtt.post_op(who, objs.add_op(corridor))
    else:
        vtt.add_object(who, nick, corridor)


@when(rx("{who} deletes {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    post_applied(vtt, who, objs.delete_op(vtt.objects.id_of(nick)))


@when(rx("another member deletes {nick}", nick=QUOTED("nick")))
def _(vtt: Vtt, nick: str):
    reply = vtt.post_op(vtt.helper.name, objs.delete_op(vtt.objects.id_of(nick)))
    expect_applied(reply)
    vtt.await_echo(reply.seq)


@when(rx("{who} renames the chamber to {name}", who=WHO(), name=QUOTED("name")))
def _(vtt: Vtt, who: str, name: str):
    vtt.post_op(who, objs.meta_op(name=name))


@when(rx("{who} sets the grid period to {period}", who=WHO(), period=NUM("period")))
def _(vtt: Vtt, who: str, period: float):
    reply = vtt.post_op(who, objs.meta_op(grid_period=period))
    if is_valid_grid_period(period):
        expect_applied(reply)


@when(rx("{who} moves {nick} to {to}", who=WHO(), nick=QUOTED("nick"), to=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    post_applied(vtt, who, objs.update_op(vtt.objects.id_of(nick), {"x": x, "y": y}))


@when(rx("another member moves {nick} to {to}", nick=QUOTED("nick"), to=POINT()))
def _(vtt: Vtt, nick: str, x: float, y: float):
    reply = vtt.post_op(vtt.helper.name, objs.update_op(vtt.objects.id_of(nick), {"x": x, "y": y}))
    expect_applied(reply)
    vtt.await_echo(reply.seq)


@when(rx("{who} resizes {nick} to {size}", who=WHO(), nick=QUOTED("nick"), size=SIZE()))
def _(vtt: Vtt, who: str, nick: str, w: float, h: float):
    post_applied(vtt, who, objs.update_op(vtt.objects.id_of(nick), {"w": w, "h": h}))



@given(rx("a board open for {who} in a new chamber", who=WHO()))
def _(vtt: Vtt, who: str):
    reply = vtt.create_chamber()
    assert reply.status == 201, f"chamber creation failed: {reply.status} {reply.text}"
    vtt.open_chamber_page(who)


@given(rx("a board open for {who}", who=WHO()))
@given(rx("a board open for {who} in the same chamber", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.open_chamber_page(who)


@given(rx("a board open for {who} containing a note {nick} at {at}{size}{z}{rot}", who=WHO(), nick=QUOTED("nick"), at=POINT(), size=OPT(" sized ", SIZE()), z=OPT(" with z ", INT("z")), rot=OPT(" with rot ", NUM("rot"))))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, w: float | None, h: float | None, z: int | None, rot: float | None):
    vtt.open_chamber_page(who)
    vtt.seed(nick, objs.note(**object_fields(vtt, x, y, w, h, z, rot)))


@given(rx("{who} selected {names}", who=WHO(), names=QUOTED("names")))
def _(vtt: Vtt, who: str, names: str):
    vtt.chamber_page(who).select([vtt.objects.id_of(nick) for nick in names.split(", ")])


@when(rx("{who} places a note {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    vtt.chamber_page(who).place_note(nick)


@when(rx("{who} deletes the selection", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.chamber_page(who).delete_selection()


@when(rx("{who} renames the chamber to {name} in the top bar", who=WHO(), name=QUOTED("name")))
def _(vtt: Vtt, who: str, name: str):
    page = vtt.chamber_page(who)
    page.rename_chamber(name)
    expect_eventually(lambda: any(op["type"] == "meta" and op["patch"].get("name") == name for op in page.sent_ops()), RECEIVE_SECONDS, f"{who} sending a meta op naming the chamber {name!r}")
    page.settle()


@when(rx("{who} clicks points {a} and {b} with the corridor tool", who=WHO(), a=POINT("ax", "ay"), b=POINT("bx", "by")))
def _(vtt: Vtt, who: str, ax: float, ay: float, bx: float, by: float):
    vtt.chamber_page(who).click_corridor_points([(ax, ay), (bx, by)])


@when(rx("{who} finishes the corridor with the Esc key", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.chamber_page(who).press_key("Escape")


@when(rx("{who} clicks {at} with the door tool", who=WHO(), at=POINT()))
def _(vtt: Vtt, who: str, x: float, y: float):
    vtt.chamber_page(who).click_with_tool("door", (x, y))


@given(rx("the server will reject {who}'s next op", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.chamber_page(who).reject_next_op()



@then("the op is applied")
def _(vtt: Vtt):
    expect_applied(vtt.reply)


@then(rx("the op is rejected with status {status} and code {code}", status=INT("status"), code=QUOTED("code")))
@then(rx("the request is rejected with status {status} and code {code}", status=INT("status"), code=QUOTED("code")))
def _(vtt: Vtt, status: int, code: str):
    expect_rejected(vtt.reply, status, code)


@then(rx("the response status is {status}", status=INT("status")))
def _(vtt: Vtt, status: int):
    assert vtt.reply.status == status, f"status is {vtt.reply.status}: {vtt.reply.text}"


@then(rx("the response carries seq {seq}", seq=INT("seq")))
def _(vtt: Vtt, seq: int):
    assert vtt.reply.seq == seq, f"response is {vtt.reply.text}, expected seq {seq}"


@then(rx("the response has fields {fields}", fields=QUOTED("fields")))
def _(vtt: Vtt, fields: str):
    expect_fields(vtt.reply.json, fields, "the response")


@then("the page shows the join form")
def _(vtt: Vtt):
    expect_forms(vtt.reply.text, with_obol_input=True, what="join form")



@then(rx("{who}'s snapshot has {nick} at {at}", who=WHO(), nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    expect_position(expect_snapshot_object(vtt, who, nick), x, y, nick)


@then(rx("{who}'s snapshot has {nick} at {at} inside {parent}", who=WHO(), nick=QUOTED("nick"), at=POINT(), parent=QUOTED("parent")))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, parent: str):
    found = expect_snapshot_object(vtt, who, nick)
    assert found["parent"] == vtt.objects.id_of(parent), f"{nick!r} has parent {found['parent']!r}, expected {parent!r}"
    expect_position(found, x, y, nick)


@then(rx("{who}'s snapshot has {n} objects", who=WHO(), n=INT("n")))
def _(vtt: Vtt, who: str, n: int):
    assert len(vtt.member(who).snapshot["objects"]) == n


@then(rx("{who}'s snapshot has the chamber name {name}", who=WHO(), name=QUOTED("name")))
def _(vtt: Vtt, who: str, name: str):
    assert vtt.member(who).snapshot["meta"]["name"] == name


@then(rx("{who}'s first event is a snapshot with fields {fields}", who=WHO(), fields=QUOTED("fields")))
def _(vtt: Vtt, who: str, fields: str):
    expect_fields(vtt.member(who).snapshot, fields, "the snapshot")


@then(rx("{who} receives {nick} at {at}", who=WHO(), nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    vtt.expect_observed(who, nick, lambda o: approx(o["x"], x, ECHO_TOLERANCE) and approx(o["y"], y, ECHO_TOLERANCE))


@then(rx("{who} receives exactly {n} op{s}", who=WHO(), n=INT("n"), s=S()))
def _(vtt: Vtt, who: str, n: int):
    expect_op_count(vtt, who, n)


@then(rx("{who} receives a presence {status} naming {name} within {seconds} seconds", who=WHO(), status=QUOTED("status"), name=QUOTED("name"), seconds=NUM("seconds")))
def _(vtt: Vtt, who: str, status: str, name: str, seconds: float):
    expect_presence(vtt, who, status, name, seconds)



@then(rx("{nick} is at {at} in {who}'s model", nick=QUOTED("nick"), at=POINT(), who=WHO()))
def _(vtt: Vtt, nick: str, x: float, y: float, who: str):
    vtt.chamber_page(who).barrier()
    expect_eventually(lambda: approx(model_of(vtt, who, nick).get("x", float("nan")), x, ECHO_TOLERANCE) and approx(model_of(vtt, who, nick).get("y", float("nan")), y, ECHO_TOLERANCE), RECEIVE_SECONDS, f"{nick!r} at ({x}, {y}) in {who}'s model")


@then(rx("{nick} has text {text} in {who}'s model", nick=QUOTED("nick"), text=QUOTED("text"), who=WHO()))
def _(vtt: Vtt, nick: str, text: str, who: str):
    expect_eventually(lambda: model_of(vtt, who, nick).get("props", {}).get("text") == text, RECEIVE_SECONDS, f"{nick!r} with text {text!r} in {who}'s model")


@then(rx("{nick} has z {z} in {who}'s model", nick=QUOTED("nick"), z=INT("z"), who=WHO()))
def _(vtt: Vtt, nick: str, z: int, who: str):
    expect_eventually(lambda: model_of(vtt, who, nick).get("z") == z, RECEIVE_SECONDS, f"{nick!r} with z {z} in {who}'s model")


@then(rx("{nick} is a child of {parent} in {who}'s model", nick=QUOTED("nick"), parent=QUOTED("parent"), who=WHO()))
def _(vtt: Vtt, nick: str, parent: str, who: str):
    expect_eventually(lambda: model_of(vtt, who, nick).get("parent") == vtt.objects.id_of(parent), RECEIVE_SECONDS, f"{nick!r} a child of {parent!r} in {who}'s model")


@then(rx("{nick} is gone from {who}'s board", nick=QUOTED("nick"), who=WHO()))
def _(vtt: Vtt, nick: str, who: str):
    expect_gone(vtt, who, nick)


@then(rx("{who}'s board still shows {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    expect_still_shown(vtt, who, nick)


@then(rx("the last point of {nick} is Free in {who}'s model", nick=QUOTED("nick"), who=WHO()))
def _(vtt: Vtt, nick: str, who: str):
    expect_eventually(lambda: "dx" in last_point(vtt, who, nick) and "room" not in last_point(vtt, who, nick), RECEIVE_SECONDS, f"last point of {nick!r} Free in {who}'s model")


@then(rx("the last point of {nick} references {room} side {side} in {who}'s model", nick=QUOTED("nick"), room=QUOTED("room"), side=QUOTED("side"), who=WHO()))
def _(vtt: Vtt, nick: str, room: str, side: str, who: str):
    def references() -> bool:
        point = last_point(vtt, who, nick)
        return point.get("room") == vtt.objects.id_of(room) and point.get("side") == side

    expect_eventually(references, RECEIVE_SECONDS, f"last point of {nick!r} referencing {room!r} side {side!r} in {who}'s model")


@then(rx("{who}'s draw order is {order}", who=WHO(), order=QUOTED("order")))
def _(vtt: Vtt, who: str, order: str):
    expected = order.split(", ")
    expect_eventually(lambda: [display(vtt, i) for i in vtt.chamber_page(who).draw_order()] == expected, RECEIVE_SECONDS, f"{who}'s draw order being {expected}")


@then(rx("{who}'s render list has the center of {nick} at {at}", who=WHO(), nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    def centered() -> bool:
        cx, cy = vtt.chamber_page(who).render_center(vtt.objects.id_of(nick))
        return approx(cx, x) and approx(cy, y)

    expect_eventually(centered, RECEIVE_SECONDS, f"center of {nick!r} at ({x}, {y}) in {who}'s render list")


@then(rx("{who}'s render list labels the door of {nick} with {text}", who=WHO(), nick=QUOTED("nick"), text=QUOTED("text")))
def _(vtt: Vtt, who: str, nick: str, text: str):
    page = vtt.chamber_page(who)
    object_id = vtt.objects.id_of(nick)
    expect_eventually(lambda: text in [d.get("text") for d in page.render_doors(object_id)], RECEIVE_SECONDS, f"a door of {nick!r} drawn with the text {text!r} in {who}'s render list")


def corridor_in_render_list(page: "Chamber") -> str:
    ids = [entry["id"] for entry in page.render_list() if entry.get("points")]
    assert len(ids) == 1, f"expected exactly one corridor in {page.name}'s render list, found {len(ids)}"
    return ids[0]


@then(rx("{who}'s render list places the endpoint at world {at}", who=WHO(), at=POINT()))
def _(vtt: Vtt, who: str, x: float, y: float):
    page = vtt.chamber_page(who)

    def placed() -> bool:
        ex, ey = page.render_endpoint(corridor_in_render_list(page))
        return approx(ex, x) and approx(ey, y)

    expect_eventually(placed, RECEIVE_SECONDS, f"the corridor endpoint at ({x}, {y}) in {who}'s render list")


@then(rx("{who} has {n} notice{s}", who=WHO(), n=INT("n"), s=S()))
def _(vtt: Vtt, who: str, n: int):
    if n == 0:
        vtt.chamber_page(who).barrier()
    expect_eventually(lambda: len(vtt.chamber_page(who).notices()) == n, RECEIVE_SECONDS, f"{who} having {n} notice(s)")


@then(rx("{who} sent exactly {n} op{s} during the gesture", who=WHO(), n=INT("n"), s=S()))
def _(vtt: Vtt, who: str, n: int):
    expect_sent_ops(vtt, who, n)


@then(rx("{who} sent no op during the gesture", who=WHO()))
def _(vtt: Vtt, who: str):
    expect_sent_ops(vtt, who, 0)


@when(rx("{who} drops a {width} by {height} image on the canvas", who=WHO(), width=INT("width"), height=INT("height")))
def _(vtt: Vtt, who: str, width: int, height: int):
    page = vtt.chamber_page(who)
    page.drop_image(width, height)
    page.settle()


@when(rx("{who} drops a {width} by {height} image on the canvas at {at}", who=WHO(), width=INT("width"), height=INT("height"), at=POINT()))
def _(vtt: Vtt, who: str, width: int, height: int, x: float, y: float):
    page = vtt.chamber_page(who)
    page.drop_image(width, height, (x, y))
    page.settle()
