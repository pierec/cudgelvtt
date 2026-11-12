"""Step definitions: ops."""

import copy
import json
import time

import pytest
from pytest_bdd import given, then, when

from steps import objects as objs
from steps.harness import ECHO_TOLERANCE, expect_close, expect_eventually
from steps.members import Reply
from steps.rx import ENUM, INT, NUM, POINT, QUOTED, SIZE, WHO, Fragment, rx
from steps.steps_common import expect_applied, expect_rejected, expect_snapshot_object, op_events_since_mark, post_applied, sole_page
from steps.vtt import Vtt

RECEIVE_SECONDS = 5.0
PATCH_FIELD = ENUM("field", "x", "y", "w", "h", "rot", "z")
UNKNOWN_KIND = "statue"
NEVER_UPLOADED_FILE = "f" * 64 + ".png"
NON_FINITE_MARKER = "__non_finite__"
UNKNOWN_ROUTE = "zigzag"


@pytest.fixture
def sent_ops() -> dict[tuple[str, str], dict]:
    return {}


def note_props(text: str, color: str, size: int) -> dict:
    return {"text": text, "color": color, "size": size}


def post_remembered(vtt: Vtt, sent_ops: dict[tuple[str, str], dict], who: str, op: dict) -> Reply:
    sent_ops[(who, op["op_id"])] = copy.deepcopy(op)
    return vtt.post_op(who, op)


def unknown_id() -> str:
    return objs.new_id()


def malformed_bodies() -> dict[str, str]:
    valid = objs.add_op(objs.note(x=1, y=2))
    without_op_id = {key: value for key, value in valid.items() if key != "op_id"}
    wrong_type = {**valid, "type": "explode"}
    extra_field = {**valid, "bogus": 1}
    string_x = objs.add_op(objs.note(x="1", y=2))
    odd_shape = objs.add_op(objs.room(props={**objs.default_props("room"), "shape": "pentagon"}))
    odd_side = objs.add_op(objs.room(props={**objs.default_props("room"), "doors": [objs.door("Q", 0.5, 1)]}))
    door_with_kind = objs.add_op(objs.room(props={**objs.default_props("room"), "doors": [{**objs.door("N", 0.5, 1), "kind": "arch"}]}))
    odd_route = objs.add_op(objs.corridor(route=UNKNOWN_ROUTE))
    non_finite = json.dumps(objs.add_op(objs.note(x=NON_FINITE_MARKER, y=2))).replace(f'"{NON_FINITE_MARKER}"', "1e999")

    return {
        "that is not JSON": '{"op_id": "x", "type": ',
        "with no op_id": json.dumps(without_op_id),
        "with an unknown op type": json.dumps(wrong_type),
        "with an unknown field": json.dumps(extra_field),
        "with a string for x": json.dumps(string_x),
        "with an unknown shape": json.dumps(odd_shape),
        "with an unknown side": json.dumps(odd_side),
        "with the non-finite number 1e999": non_finite,
        "with a door carrying a kind": json.dumps(door_with_kind),
        "with an unknown route": json.dumps(odd_route),
    }


MALFORMED_BODIES = tuple(malformed_bodies())


@when(rx("{who} adds another object with the id of {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    vtt.add_object(who, nick, objs.note(x=0, y=0))


@when(rx("{who} patches {nick} with {field} {value}", who=WHO(), nick=QUOTED("nick"), field=PATCH_FIELD, value=NUM("value")))
def _(vtt: Vtt, who: str, nick: str, field: str, value: float):
    post_applied(vtt, who, objs.update_op(vtt.objects.id_of(nick), {field: value}))


@then(
    rx(
        "{who}'s snapshot has {nick} at {at} sized {size}",
        who=WHO(),
        nick=QUOTED("nick"),
        at=POINT(),
        size=SIZE(),
    )
)
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, w: float, h: float):
    found = expect_snapshot_object(vtt, who, nick)
    expect_close(found["x"], x, f"{nick} x", ECHO_TOLERANCE)
    expect_close(found["y"], y, f"{nick} y", ECHO_TOLERANCE)
    expect_close(found["w"], w, f"{nick} w", ECHO_TOLERANCE)
    expect_close(found["h"], h, f"{nick} h", ECHO_TOLERANCE)


@given(
    rx(
        "a note {nick} with text {text}, color {color}, and size {size}",
        nick=QUOTED("nick"),
        text=QUOTED("text"),
        color=QUOTED("color"),
        size=INT("size"),
    )
)
def _(vtt: Vtt, nick: str, text: str, color: str, size: int):
    vtt.seed(nick, objs.note(text=text, color=color, size=size))


@when(
    rx(
        "{who} patches the props of {nick} with text {text}, color {color}, and size {size}",
        who=WHO(),
        nick=QUOTED("nick"),
        text=QUOTED("text"),
        color=QUOTED("color"),
        size=INT("size"),
    )
)
def _(vtt: Vtt, who: str, nick: str, text: str, color: str, size: int):
    vtt.post_op(who, objs.update_op(vtt.objects.id_of(nick), {"props": note_props(text, color, size)}))


@when(rx("{who} patches the props of {nick} with only text {text}", who=WHO(), nick=QUOTED("nick"), text=QUOTED("text")))
def _(vtt: Vtt, who: str, nick: str, text: str):
    vtt.post_op(who, objs.update_op(vtt.objects.id_of(nick), {"props": {"text": text}}))


@then(
    rx(
        "{who} receives an update of {nick} with exactly props text {text}, color {color}, size {size}",
        who=WHO(),
        nick=QUOTED("nick"),
        text=QUOTED("text"),
        color=QUOTED("color"),
        size=INT("size"),
    )
)
def _(vtt: Vtt, who: str, nick: str, text: str, color: str, size: int):
    def with_props() -> dict | None:
        return next((e.data for e in op_events_since_mark(vtt, who, "update", nick) if "props" in e.data["op"]["patch"]), None)

    event = expect_eventually(with_props, RECEIVE_SECONDS, f"{who} receiving a props update of {nick!r}")
    assert event["op"]["patch"]["props"] == note_props(text, color, size), f"props patch is {event['op']['patch']}"


@when(rx("{who} patches {nick} with field {field}", who=WHO(), nick=QUOTED("nick"), field=QUOTED("field")))
def _(vtt: Vtt, who: str, nick: str, field: str):
    replacement = {"id": objs.new_id(), "kind": "shape"}[field]
    vtt.post_op(who, objs.update_op(vtt.objects.id_of(nick), {field: replacement}))


@when(rx("{who} sends {op} naming an unknown id", who=WHO(), op=ENUM("op", "an update", "a delete")))
def _(vtt: Vtt, who: str, op: str):
    if op == "an update":
        vtt.post_op(who, objs.update_op(unknown_id(), {"x": 5}))
    else:
        vtt.post_op(who, objs.delete_op(unknown_id()))


@then("the response is status 200 with a null seq")
def _(vtt: Vtt):
    reply = vtt.reply
    assert reply.status == 200, f"status is {reply.status}: {reply.text}"
    assert reply.json == {"seq": None}, f"expected a null seq, got {reply.text}"


@then(rx("{who} receives no op within {seconds} second{s}", who=WHO(), seconds=NUM("seconds"), s=Fragment("s?")))
def _(vtt: Vtt, who: str, seconds: float):
    stream = vtt.member(who).stream
    assert stream.status == 200 and not stream.closed, f"{who}'s event stream is not open"
    time.sleep(seconds)
    received = stream.events_named("op", since_mark=True)
    assert not received, f"{who} received {len(received)} op(s): {[e.data for e in received]}"
    assert not stream.closed, f"{who}'s event stream closed while waiting"


@when(rx("{who} clears the chamber", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.post_op(who, objs.clear_op())


@when(
    rx(
        "{who} adds a note {nick} at {at} with op id {op_id}",
        who=WHO(),
        nick=QUOTED("nick"),
        at=POINT(),
        op_id=QUOTED("op_id"),
    )
)
def _(vtt: Vtt, sent_ops: dict, who: str, nick: str, x: float, y: float, op_id: str):
    obj = objs.note(x=x, y=y)
    obj["id"] = vtt.objects.id_of(nick)
    post_remembered(vtt, sent_ops, who, objs.add_op(obj, op_id))


@when(rx("{who} resubmits op id {op_id}", who=WHO(), op_id=QUOTED("op_id")))
def _(vtt: Vtt, sent_ops: dict, who: str, op_id: str):
    assert (who, op_id) in sent_ops, f"{who} never sent an op with id {op_id!r}"
    vtt.post_op(who, copy.deepcopy(sent_ops[(who, op_id)]))


@when(rx("{who} resubmits op id {op_id} after {age} ms pending", who=WHO(), op_id=QUOTED("op_id"), age=INT("age")))
def _(vtt: Vtt, sent_ops: dict, who: str, op_id: str, age: int):
    assert (who, op_id) in sent_ops, f"{who} never sent an op with id {op_id!r}"
    vtt.post_op(who, {**copy.deepcopy(sent_ops[(who, op_id)]), "age_ms": age})


@when(rx("{who} adds a note after {age} ms pending", who=WHO(), age=INT("age")))
def _(vtt: Vtt, who: str, age: int):
    vtt.post_op(who, {**objs.add_op(objs.note(x=0, y=0)), "age_ms": age})


@when(rx("{who} adds a note with an op id of {length} bytes", who=WHO(), length=INT("length")))
def _(vtt: Vtt, who: str, length: int):
    vtt.post_op(who, {**objs.add_op(objs.note(x=0, y=0)), "op_id": "o" * length})


@then("both responses carry the same seq")
def _(vtt: Vtt):
    first, second = vtt.op_replies[-2:]
    expect_applied(first)
    expect_applied(second)
    assert first.seq == second.seq, f"first seq {first.seq}, retried seq {second.seq}"


@then("both ops are applied with different seqs")
def _(vtt: Vtt):
    first, second = vtt.op_replies[-2:]
    expect_applied(first)
    expect_applied(second)
    assert first.seq != second.seq, f"both ops got seq {first.seq}"


@given(
    rx(
        "{who}'s op {op_id} was rejected for naming the missing parent {parent}",
        who=WHO(),
        op_id=QUOTED("op_id"),
        parent=QUOTED("parent"),
    )
)
def _(vtt: Vtt, sent_ops: dict, who: str, op_id: str, parent: str):
    obj = objs.note(x=0, y=0, parent=vtt.objects.id_of(parent))
    obj["id"] = vtt.objects.id_of("Orphan")
    reply = post_remembered(vtt, sent_ops, who, objs.add_op(obj, op_id))
    expect_rejected(reply, 422, "parent_not_room")


@then(rx("the responses carry seqs {seqs}", seqs=QUOTED("seqs")))
def _(vtt: Vtt, seqs: str):
    expected = [int(seq) for seq in seqs.split(", ")]
    actual = [reply.seq for reply in vtt.op_replies]
    assert actual == expected, f"responses carry seqs {actual}, expected {expected}"


@when("Alice sends an op that is rejected")
def _(vtt: Vtt):
    obj = objs.note(x=0, y=0)
    obj["kind"] = UNKNOWN_KIND
    vtt.post_op("Alice", objs.add_op(obj))


@when(rx("{who} adds an object of kind {kind}", who=WHO(), kind=QUOTED("kind")))
def _(vtt: Vtt, who: str, kind: str):
    obj = objs.note(x=0, y=0)
    obj["kind"] = kind
    vtt.post_op(who, objs.add_op(obj))


@when(rx("{who} adds a note {nick} with parent {parent}", who=WHO(), nick=QUOTED("nick"), parent=QUOTED("parent")))
def _(vtt: Vtt, who: str, nick: str, parent: str):
    vtt.add_object(who, nick, objs.note(x=0, y=0, parent=vtt.objects.id_of(parent)))


@when(rx("{who} adds a corridor attached to room {room}", who=WHO(), room=QUOTED("room")))
def _(vtt: Vtt, who: str, room: str):
    points = [objs.free_point(0, 0), objs.attached_point(vtt.objects.id_of(room), "N", 0.5)]
    vtt.post_op(who, objs.add_op(objs.corridor(points=points)))


@when(rx("{who} adds {subject} with t {t}", who=WHO(), subject=ENUM("subject", "a door", "a corridor attachment"), t=NUM("t")))
def _(vtt: Vtt, who: str, subject: str, t: float):
    if subject == "a door":
        doors = [objs.door("N", t, 1)]
        vtt.post_op(who, objs.add_op(objs.room(props={**objs.default_props("room"), "doors": doors})))
        return

    vtt.seed("Wall", objs.room(x=0, y=0, w=40, h=20))
    points = [objs.free_point(0, 0), objs.attached_point(vtt.objects.id_of("Wall"), "N", t)]
    vtt.post_op(who, objs.add_op(objs.corridor(points=points)))


@when(rx("{who} adds a note sized {size}", who=WHO(), size=SIZE()))
def _(vtt: Vtt, who: str, w: float, h: float):
    vtt.post_op(who, objs.add_op(objs.note(x=0, y=0, w=w, h=h)))


@when(rx("{who} adds a {kind} with color {color}", who=WHO(), kind=ENUM("kind", "note", "room", "shape"), color=QUOTED("color")))
def _(vtt: Vtt, who: str, kind: str, color: str):
    vtt.post_op(who, objs.add_op(objs.build_object(kind, color=color)))


@when(rx("{who} posts the op body {body}", who=WHO(), body=ENUM("body", *MALFORMED_BODIES)))
def _(vtt: Vtt, who: str, body: str):
    vtt.post_op(who, malformed_bodies()[body])


@when(rx("{who} adds a corridor with {n} point{s}", who=WHO(), n=INT("n"), s=Fragment("s?")))
def _(vtt: Vtt, who: str, n: int):
    points = [objs.free_point(index * 10, 0) for index in range(n)]
    vtt.post_op(who, objs.add_op(objs.corridor(points=points)))


def corridor_with_route(route: str, n: int) -> dict:
    return objs.corridor(route=route, points=[objs.free_point(index * 10, index % 2 * 10) for index in range(n)])


@when(rx("{who} adds a corridor with route {route} and {n} points", who=WHO(), route=QUOTED("route"), n=INT("n")))
def _(vtt: Vtt, who: str, route: str, n: int):
    vtt.post_op(who, objs.add_op(corridor_with_route(route, n)))


@given(rx("a corridor {nick} with route {route} and {n} points", nick=QUOTED("nick"), route=QUOTED("route"), n=INT("n")))
def _(vtt: Vtt, nick: str, route: str, n: int):
    vtt.seed(nick, corridor_with_route(route, n))


@when(rx("{who} changes the route of {nick} to {route} keeping its points", who=WHO(), nick=QUOTED("nick"), route=QUOTED("route")))
def _(vtt: Vtt, who: str, nick: str, route: str):
    props = {**vtt.objects.object(nick)["props"], "route": route}
    vtt.post_op(who, objs.update_op(vtt.objects.id_of(nick), {"props": props}))


@when(rx("{who} adds a corridor of width {width}", who=WHO(), width=NUM("width")))
def _(vtt: Vtt, who: str, width: float):
    vtt.post_op(who, objs.add_op(objs.corridor(width=width)))


@when(rx("{who} adds an image referencing a file that was never uploaded", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.post_op(who, objs.add_op(objs.image(file=NEVER_UPLOADED_FILE)))


@when(rx("{who} renames the chamber to an empty name", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.post_op(who, objs.meta_op(name=""))


@when(rx("{who} chooses to clear the board", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.chamber_page(who).request_clear()


@when(rx("{who} declines the confirmation", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    assert page.confirmation_open(), f"{who} was not asked to confirm"
    page.decline_clear()


@then("no clear op was sent")
def _(vtt: Vtt):
    page = sole_page(vtt)
    page.barrier()
    clears = [op for op in page.sent_ops() if op["type"] == "clear"]
    assert not clears, f"a clear op was sent: {clears}"
