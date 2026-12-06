"""Step definitions: ops."""

import copy
import json
import time

import pytest
from pytest_bdd import given, then, when

from steps import objects as objs
from steps.harness import ECHO_TOLERANCE, expect_close, expect_eventually
from steps.members import Reply
from steps.rx import CHARACTERS, ENUM, INT, NUM, OWNER, POINT, QUOTED, SIZE, WHO, Fragment, owner_of, rx
from steps.steps_common import VALID_KINDS, batch_of_two_notes, batch_with_missing_room, expect_applied, expect_rejected, expect_snapshot_object, object_fields, op_events_since_mark, post_applied, snapshot_object, valid_object_of
from steps.vtt import Vtt

RECEIVE_SECONDS = 5.0
PATCH_FIELD = ENUM("field", "x", "y", "w", "h", "rot", "z")
UNKNOWN_KIND = "statue"
NEVER_UPLOADED_FILE = "f" * 64 + ".png"
NON_FINITE_MARKER = "__non_finite__"


@pytest.fixture
def sent_ops() -> dict[tuple[str, str], dict]:
    return {}


def note_props(text: str, color: str, size: int, wrap: bool = True) -> dict:
    return {"text": text, "color": color, "size": size, "wrap": wrap}


WRAP = ENUM("wrap", "on", "off")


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
    walled_end = objs.add_op(objs.line(points=[objs.free_end(0, 0), {"object": objs.new_id(), "side": "N"}]))
    non_finite = json.dumps(objs.add_op(objs.note(x=NON_FINITE_MARKER, y=2))).replace(f'"{NON_FINITE_MARKER}"', "1e999")

    return {
        "that is not JSON": '{"op_id": "x", "type": ',
        "with no op_id": json.dumps(without_op_id),
        "with an unknown op type": json.dumps(wrong_type),
        "with an unknown field": json.dumps(extra_field),
        "with a string for x": json.dumps(string_x),
        "with an unknown shape": json.dumps(odd_shape),
        "with the non-finite number 1e999": non_finite,
        "with a line end carrying a side": json.dumps(walled_end),
    }


MALFORMED_BODIES = tuple(malformed_bodies())


@when(rx("{who} adds another object with the id of {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    vtt.add_object(who, nick, objs.note(x=0, y=0))


@when(rx("{who} patches {nick} with {field} {value}", who=WHO(), nick=QUOTED("nick"), field=PATCH_FIELD, value=NUM("value")))
def _(vtt: Vtt, who: str, nick: str, field: str, value: float):
    post_applied(vtt, who, vtt.objects.update_of(nick, {field: value}))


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
    vtt.post_op(who, vtt.objects.update_of(nick, {"props": note_props(text, color, size)}))


@when(
    rx(
        "{who} patches the props of {nick} with text {text}, color {color}, size {size}, and wrap {wrap}",
        who=WHO(),
        nick=QUOTED("nick"),
        text=QUOTED("text"),
        color=QUOTED("color"),
        size=INT("size"),
        wrap=WRAP,
    )
)
def _(vtt: Vtt, who: str, nick: str, text: str, color: str, size: int, wrap: str):
    vtt.post_op(who, vtt.objects.update_of(nick, {"props": note_props(text, color, size, wrap == "on")}))


@when(rx("{who} patches the props of {nick} with only text {text}", who=WHO(), nick=QUOTED("nick"), text=QUOTED("text")))
def _(vtt: Vtt, who: str, nick: str, text: str):
    vtt.post_op(who, vtt.objects.update_of(nick, {"props": {"text": text}}))


@then(
    rx(
        "{who} receives an update of {nick} with exactly props text {text}, color {color}, size {size}, wrap {wrap}",
        who=WHO(),
        nick=QUOTED("nick"),
        text=QUOTED("text"),
        color=QUOTED("color"),
        size=INT("size"),
        wrap=WRAP,
    )
)
def _(vtt: Vtt, who: str, nick: str, text: str, color: str, size: int, wrap: str):
    def with_props() -> dict | None:
        return next((e.data for e in op_events_since_mark(vtt, who, "update", nick) if "props" in e.data["op"]["patch"]), None)

    event = expect_eventually(with_props, RECEIVE_SECONDS, f"{who} receiving a props update of {nick!r}")
    assert event["op"]["patch"]["props"] == note_props(text, color, size, wrap == "on"), f"props patch is {event['op']['patch']}"


@when(rx("{who} patches {nick} with field {field}", who=WHO(), nick=QUOTED("nick"), field=QUOTED("field")))
def _(vtt: Vtt, who: str, nick: str, field: str):
    replacement = {"id": objs.new_id(), "kind": "room"}[field]
    vtt.post_op(who, vtt.objects.update_of(nick, {field: replacement}))


@when(rx("{who} sends {op} naming an unknown id", who=WHO(), op=ENUM("op", "an update", "a delete")))
def _(vtt: Vtt, who: str, op: str):
    if op == "an update":
        vtt.post_op(who, objs.update_op(unknown_id(), "note", {"x": 5}))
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


@when(rx("{who} adds a note with the object id {object_id}", who=WHO(), object_id=Fragment(r"(?P<object_id>.+)")))
def _(vtt: Vtt, who: str, object_id: str):
    """`object_id` is a JSON literal, so an outline can send a string id or a value of another type."""
    vtt.post_op(who, objs.add_op(objs.note(x=0, y=0, id=json.loads(object_id))))


@when(rx("{who} adds a note with an op id of the characters {characters}", who=WHO(), characters=CHARACTERS))
def _(vtt: Vtt, who: str, characters: str):
    vtt.post_op(who, {**objs.add_op(objs.note(x=0, y=0)), "op_id": characters})


@when(rx("{who} adds a note {nick} at {at} with text of the characters {characters}", who=WHO(), nick=QUOTED("nick"), at=POINT(), characters=CHARACTERS))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, characters: str):
    vtt.add_object(who, nick, objs.note(**object_fields(vtt, x, y), text=characters))


@when(rx("{who} adds a valid {kind} {nick} labelled with the characters {characters}", who=WHO(), kind=ENUM("kind", *VALID_KINDS), nick=QUOTED("nick"), characters=CHARACTERS))
def _(vtt: Vtt, who: str, kind: str, nick: str, characters: str):
    vtt.add_object(who, nick, valid_object_of(vtt, who, kind, label=characters))


def text_change(vtt: Vtt, nick: str, text: str) -> dict:
    """An `update` replacing the note's props whole ([OPS-3b]) with `text` in place of its text."""
    return vtt.objects.update_of(nick, {"props": {**vtt.objects.object(nick)["props"], "text": text}})


@when(rx("{who} changes the text of {nick} to the characters {characters}", who=WHO(), nick=QUOTED("nick"), characters=CHARACTERS))
def _(vtt: Vtt, who: str, nick: str, characters: str):
    vtt.post_op(who, text_change(vtt, nick, characters))


@when(rx("{who} changes the z of {nick} to {z}", who=WHO(), nick=QUOTED("nick"), z=INT("z")))
def _(vtt: Vtt, who: str, nick: str, z: int):
    vtt.post_op(who, vtt.objects.update_of(nick, {"z": z}))


@given(rx("{who} changed the text of {nick} to {text}", who=WHO(), nick=QUOTED("nick"), text=QUOTED("text")))
def _(vtt: Vtt, who: str, nick: str, text: str):
    reply = post_applied(vtt, who, text_change(vtt, nick, text))
    vtt.await_echo(reply.seq)


@when(rx("{who} renames the chamber to the characters {characters}", who=WHO(), characters=CHARACTERS))
def _(vtt: Vtt, who: str, characters: str):
    vtt.post_op(who, objs.meta_op(name=characters))


@then(rx("{who} receives {nick} with text of the characters {characters}", who=WHO(), nick=QUOTED("nick"), characters=CHARACTERS))
def _(vtt: Vtt, who: str, nick: str, characters: str):
    vtt.expect_observed(who, nick, lambda note: note.get("props", {}).get("text") == characters)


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
    expect_rejected(reply, 422, "parent_not_container")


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


@when(rx("{who} adds a note sized {size}", who=WHO(), size=SIZE()))
def _(vtt: Vtt, who: str, w: float, h: float):
    vtt.post_op(who, objs.add_op(objs.note(x=0, y=0, w=w, h=h)))


@when(rx("{who} adds a {kind} with color {color}", who=WHO(), kind=ENUM("kind", "note", "room", "line", "poi"), color=QUOTED("color")))
def _(vtt: Vtt, who: str, kind: str, color: str):
    vtt.post_op(who, objs.add_op(objs.build_object(kind, color=color)))


@when(rx("{who} posts the op body {body}", who=WHO(), body=ENUM("body", *MALFORMED_BODIES)))
def _(vtt: Vtt, who: str, body: str):
    vtt.post_op(who, malformed_bodies()[body])


@when(rx("{who} changes the shape of {nick} to {shape} keeping its points", who=WHO(), nick=QUOTED("nick"), shape=QUOTED("shape")))
def _(vtt: Vtt, who: str, nick: str, shape: str):
    props = {**vtt.objects.object(nick)["props"], "shape": shape}
    vtt.post_op(who, vtt.objects.update_of(nick, {"props": props}))


@when(rx("{who} changes the shape of {nick} to {shape}", who=WHO(), nick=QUOTED("nick"), shape=QUOTED("shape")))
def _(vtt: Vtt, who: str, nick: str, shape: str):
    props = {**vtt.objects.object(nick)["props"], "shape": shape}
    if shape == "poly":
        props["points"] = objs.poly_points([(0, 0), (1, 0), (1, 1), (0, 1)])
    reply = post_applied(vtt, who, vtt.objects.update_of(nick, {"props": props}))
    vtt.await_echo(reply.seq)


@when(rx("{who} moves {nick} naming the kind {kind}", who=WHO(), nick=QUOTED("nick"), kind=QUOTED("kind")))
def _(vtt: Vtt, who: str, nick: str, kind: str):
    vtt.post_op(who, objs.update_op(vtt.objects.id_of(nick), kind, moved_by_one_cell(vtt.objects.object(nick))))


@when(rx("{who} moves {nick} naming no kind", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    op = vtt.objects.update_of(nick, moved_by_one_cell(vtt.objects.object(nick)))
    del op["kind"]
    vtt.post_op(who, op)


def moved_by_one_cell(obj: objs.JSON) -> objs.JSON:
    return {"x": obj["x"] + 10, "y": obj["y"]}


@when(rx("{who} adds an image referencing a file that was never uploaded", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.post_op(who, objs.add_op(objs.image(file=NEVER_UPLOADED_FILE)))


@when(rx("{who} renames the chamber to an empty name", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.post_op(who, objs.meta_op(name=""))


def malformed_batches() -> dict[str, dict]:
    note = objs.add_op(objs.note(x=0, y=0))
    inner_note = {key: value for key, value in note.items() if key != "op_id"}
    nested = objs.batch_op([objs.add_op(objs.note(x=0, y=0))])

    return {
        "with no ops": {**objs.batch_op([]), "ops": []},
        "holding a meta": objs.batch_op([objs.meta_op(name="Elsewhere")]),
        "holding a batch": objs.batch_op([nested]),
        "holding an op with an op id": {**objs.batch_op([]), "ops": [{**inner_note, "op_id": objs.new_id()}]},
        "holding an op with an age": {**objs.batch_op([]), "ops": [{**inner_note, "age_ms": 0}]},
        "holding an op with effects": {**objs.batch_op([]), "ops": [{**inner_note, "effects": []}]},
        "holding a revert": objs.batch_op([objs.revert_op(1)]),
    }


MALFORMED_BATCHES = tuple(malformed_batches())


@when(rx("{who} sends a batch adding a room {room} at {at} and a note {nick} at {inner} inside it", who=WHO(), room=QUOTED("room"), at=POINT(), nick=QUOTED("nick"), inner=POINT("ix", "iy")))
def _(vtt: Vtt, who: str, room: str, x: float, y: float, nick: str, ix: float, iy: float):
    hall = objs.room(x=x, y=y)
    hall["id"] = vtt.objects.id_of(room)
    note = objs.note(x=ix, y=iy, w=20, h=20, parent=hall["id"])
    note["id"] = vtt.objects.id_of(nick)
    vtt.post_op(who, objs.batch_op([objs.add_op(hall), objs.add_op(note)]))


@when(rx("{who} sends a batch adding a note {nick} at {at} and a note {other} inside the missing room {room}", who=WHO(), nick=QUOTED("nick"), at=POINT(), other=QUOTED("other"), room=QUOTED("room")))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, other: str, room: str):
    vtt.post_op(who, batch_with_missing_room(vtt, nick, (x, y), other, room))


@when(rx("{who} sends a batch adding a note {nick} at {at} and a note with the object id {object_id}", who=WHO(), nick=QUOTED("nick"), at=POINT(), object_id=QUOTED("object_id")))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, object_id: str):
    first = objs.note(x=x, y=y, id=vtt.objects.id_of(nick))
    malformed = objs.note(x=0, y=0, id=object_id)
    vtt.post_op(who, objs.batch_op([objs.add_op(first), objs.add_op(malformed)]))


@when(
    rx(
        "{who} sends a batch adding a note {nick} at {at} with text of the characters {characters} and a note {other} at {other_at}",
        who=WHO(),
        nick=QUOTED("nick"),
        at=POINT(),
        characters=CHARACTERS,
        other=QUOTED("other"),
        other_at=POINT("ox", "oy"),
    )
)
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, characters: str, other: str, ox: float, oy: float):
    first = objs.note(x=x, y=y, id=vtt.objects.id_of(nick), text=characters)
    second = objs.note(x=ox, y=oy, id=vtt.objects.id_of(other))
    vtt.post_op(who, objs.batch_op([objs.add_op(first), objs.add_op(second)]))


@when(rx("{who} sends a batch deleting {n} unknown ids", who=WHO(), n=INT("n")))
def _(vtt: Vtt, who: str, n: int):
    vtt.post_op(who, objs.batch_op([objs.delete_op(unknown_id()) for _ in range(n)]))


@when(
    rx(
        "{who} sends a batch with op id {op_id} adding a note {nick} at {at} and a note {other} at {other_at}",
        who=WHO(),
        op_id=QUOTED("op_id"),
        nick=QUOTED("nick"),
        at=POINT(),
        other=QUOTED("other"),
        other_at=POINT("ox", "oy"),
    )
)
def _(vtt: Vtt, sent_ops: dict, who: str, op_id: str, nick: str, x: float, y: float, other: str, ox: float, oy: float):
    batch = batch_of_two_notes(vtt, nick, (x, y), other, (ox, oy))
    post_remembered(vtt, sent_ops, who, {**batch, "op_id": op_id})


@when(rx("{who} sends a batch {content}", who=WHO(), content=ENUM("content", *MALFORMED_BATCHES)))
def _(vtt: Vtt, who: str, content: str):
    vtt.post_op(who, malformed_batches()[content])


RETIRED_LINE_PROPS = {"width": 4, "route": "straight"}


@when(rx("{who} adds a line {nick} with {prop} {value}", who=WHO(), nick=QUOTED("nick"), prop=ENUM("prop", "weight", "dash"), value=QUOTED("value")))
def _(vtt: Vtt, who: str, nick: str, prop: str, value: str):
    vtt.add_object(who, nick, objs.line(**{prop: value}))


@when(rx("{who} adds a line {nick} carrying the retired prop {prop}", who=WHO(), nick=QUOTED("nick"), prop=QUOTED("prop")))
def _(vtt: Vtt, who: str, nick: str, prop: str):
    line = objs.line()
    line["props"][prop] = RETIRED_LINE_PROPS[prop]
    vtt.add_object(who, nick, line)


@when(rx("{who} adds a line {nick} with a bend attached to {target}", who=WHO(), nick=QUOTED("nick"), target=QUOTED("target")))
def _(vtt: Vtt, who: str, nick: str, target: str):
    vtt.add_object(who, nick, objs.line(bends=[objs.attached_end(vtt.objects.id_of(target))]))


@when(rx("{who} adds a line {nick} with {n} bends", who=WHO(), nick=QUOTED("nick"), n=INT("n")))
def _(vtt: Vtt, who: str, nick: str, n: int):
    vtt.add_object(who, nick, objs.line(bends=objs.bends_at(objs.zigzag((0, 0), (50, 0), n))))


MALFORMED_DECORATIONS = {"an unknown value": ["wavy"], "not a list": True, "a list holding a number": [1]}


@when(rx("{who} adds a line {nick} whose decorations are {malformed}", who=WHO(), nick=QUOTED("nick"), malformed=ENUM("malformed", *MALFORMED_DECORATIONS)))
def _(vtt: Vtt, who: str, nick: str, malformed: str):
    vtt.add_object(who, nick, objs.line(decorations=MALFORMED_DECORATIONS[malformed]))


@when(rx("{who} adds a POI {nick} at {at} sized {size} whose icon is {icon}", who=WHO(), nick=QUOTED("nick"), at=POINT(), size=SIZE(), icon=Fragment(r"(?P<icon>.+)")))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, w: float, h: float, icon: str):
    """`icon` is the JSON value sent as the prop, as written: `"skull"`, `null`, `1`."""
    vtt.add_object(who, nick, objs.poi(props={**objs.default_props("poi"), "icon": json.loads(icon)}, x=x, y=y, w=w, h=h))


@when(rx("{who} adds a valid {kind} {nick} with icon {icon}", who=WHO(), kind=ENUM("kind", *VALID_KINDS), nick=QUOTED("nick"), icon=QUOTED("icon")))
def _(vtt: Vtt, who: str, kind: str, nick: str, icon: str):
    obj = valid_object_of(vtt, who, kind)
    obj["props"]["icon"] = icon
    vtt.add_object(who, nick, obj)


def post_echoed(vtt: Vtt, who: str, op: dict) -> None:
    reply = post_applied(vtt, who, op)
    vtt.await_echo(reply.seq)


@given(rx("{who} moved {nick} out of {room} to {to}", who=WHO(), nick=QUOTED("nick"), room=QUOTED("room"), to=POINT()))
def _(vtt: Vtt, who: str, nick: str, room: str, x: float, y: float):
    assert vtt.objects.object(nick)["parent"] == vtt.objects.id_of(room), f"{nick!r} is not inside {room!r}"
    post_echoed(vtt, who, vtt.objects.update_of(nick, {"parent": "", "x": x, "y": y}))


@given(rx("{who} sent a batch moving {nick} to {at} and {other} to {other_at}", who=WHO(), nick=QUOTED("nick"), at=POINT(), other=QUOTED("other"), other_at=POINT("ox", "oy")))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, other: str, ox: float, oy: float):
    post_echoed(vtt, who, objs.batch_op([vtt.objects.update_of(nick, {"x": x, "y": y}), vtt.objects.update_of(other, {"x": ox, "y": oy})]))


@given(rx("{who} sent a batch adding a rect room {room} at {at} sized {size} and moving {nick} into it at {to}", who=WHO(), room=QUOTED("room"), at=POINT(), size=SIZE(), nick=QUOTED("nick"), to=POINT("tx", "ty")))
def _(vtt: Vtt, who: str, room: str, x: float, y: float, w: float, h: float, nick: str, tx: float, ty: float):
    hall = objs.room(**object_fields(vtt, x, y, w, h))
    hall["id"] = vtt.objects.id_of(room)
    post_echoed(vtt, who, objs.batch_op([objs.add_op(hall), vtt.objects.update_of(nick, {"parent": hall["id"], "x": tx, "y": ty})]))


@given(rx("{who} sent a batch deleting {nick} and adding a note with its id", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    replaced = vtt.objects.object(nick)
    note = objs.note(x=replaced["x"], y=replaced["y"])
    note["id"] = vtt.objects.id_of(nick)
    post_echoed(vtt, who, objs.batch_op([objs.delete_op(note["id"]), objs.add_op(note)]))


@then(rx("{who}'s snapshot has no {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    found = snapshot_object(vtt, who, nick)
    assert found is None, f"{who}'s snapshot still has {nick!r}: {found}"


@given(rx("{who} reverted {owner} last op", who=WHO(), owner=OWNER()))
def _(vtt: Vtt, who: str, owner: str):
    (seq,) = vtt.last_applied_seqs(owner_of(who, owner))
    post_echoed(vtt, who, objs.revert_op(seq))


@when(rx("{who} reverts a seq not yet applied", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.post_op(who, objs.revert_op(vtt.latest_seq() + 1))
