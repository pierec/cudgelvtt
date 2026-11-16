"""Steps whose phrase appears in two or more feature files, and the foundational ones.

Phrases that `@ui` scenarios share with `@http` ones dispatch per member: when `who` has a
chamber page open (`who in vtt.chamber_pages`) the action goes through that member's `Chamber` page object;
objects are always seeded over HTTP by the helper member and the browser model is awaited
(`Vtt.await_echo`).
"""

import math
import re
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from pytest_bdd import given, then, when

from steps import images
from steps import objects as objs
from steps.harness import ECHO_TOLERANCE, TOLERANCE, approx, expect_close, expect_eventually, line_with
from steps.members import Reply, StreamEvent
from steps.rx import COMPOSITE, END, ENUM, INT, NAMES, NUM, OBJECT_WORD, OPT, POINT, QUOTED, S, SIZE, VERTICES, WHO, Fragment, parse_points, rx, split_names
from steps.server_log import LEVELS, current_display_name, expect_logged_entry, expect_not_logged, logfmt_value, member_identity
from steps.vtt import Vtt

JSON = dict[str, Any]

if TYPE_CHECKING:
    from steps.chamber import Chamber

SETTLE_SECONDS = 0.3
RECEIVE_SECONDS = 5.0
FLUSH_WAIT_SECONDS = 5.0
PRESENCE_QUIET_SECONDS = 1.0
DRAG_INTERMEDIATE = 3
FORM_BLOCK = re.compile(r"<form\b.*?</form\s*>", re.IGNORECASE | re.DOTALL)
OBOL_INPUT = re.compile(r"<input\b[^>]*obol", re.IGNORECASE | re.DOTALL)
STATIC_SCRIPT = re.compile(r"""<script\b[^>]*\bsrc\s*=\s*["']/static/[^"']+["']""", re.IGNORECASE | re.DOTALL)
SHAPE = ENUM("shape", "point", "rect", "ellipse", "poly")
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


@dataclass(frozen=True)
class Decor:
    """The optional label, label offset and color clauses that follow an object's geometry."""

    label: str | None = None
    label_at: tuple[float, float] | None = None
    color: str | None = None

    def props(self) -> dict:
        found: dict = {}
        if self.label is not None:
            found["label"] = self.label
        if self.label_at is not None:
            found["label_at"] = objs.label_at(*self.label_at)
        if self.color is not None:
            found["color"] = self.color
        return found


def build_decor(groups: dict) -> Decor:
    offset = None if groups.get("ox") is None else (groups["ox"], groups["oy"])
    return Decor(groups.get("label"), offset, groups.get("color"))


DECOR = COMPOSITE(
    "decor",
    "{label}{offset}{color}",
    build_decor,
    label=OPT(" labelled ", QUOTED("label")),
    offset=OPT(" with label offset ", POINT("ox", "oy")),
    color=OPT(" with color ", QUOTED("color")),
)
ROUTE_WORD = Fragment(r"(?: (?P<route>straight|elbow))?")
VALID_KINDS = ("room", "note", "image", "line", "poi")
UPLOAD_SIZE = (300, 200)


@dataclass(frozen=True)
class LineClauses:
    """What follows `line "Nick"`: a Free end is a world point, an Attached end a nickname."""

    start: tuple[float, float] | str
    end: tuple[float, float] | str
    width: float | None = None
    anchor: tuple[float, float] = (0.0, 0.0)
    decor: Decor = Decor()


def line_end_of(groups: dict, prefix: str) -> tuple[float, float] | str:
    nick = groups.get(f"{prefix}_nick")
    return nick if nick is not None else (groups[f"{prefix}_x"], groups[f"{prefix}_y"])


def build_line_clauses(groups: dict) -> LineClauses:
    anchor = (0.0, 0.0) if groups.get("ax") is None else (groups["ax"], groups["ay"])
    return LineClauses(line_end_of(groups, "start"), line_end_of(groups, "end"), groups.get("width"), anchor, groups["decor"])


LINE_CLAUSES = COMPOSITE(
    "clauses",
    "{width}{anchor} from {start} to {end}{decor}",
    build_line_clauses,
    width=OPT(" of width ", NUM("width")),
    anchor=OPT(" anchored at ", POINT("ax", "ay")),
    start=END("start"),
    end=END("end"),
    decor=DECOR,
)


def line_object(vtt: Vtt, route: str | None, clauses: LineClauses) -> dict:
    """A line whose Free ends are stored relative to its anchor, whose Attached ends name registered objects."""
    ax, ay = clauses.anchor

    def stored(end: tuple[float, float] | str) -> dict:
        if isinstance(end, str):
            return objs.attached_end(vtt.objects.id_of(end))
        return objs.free_end(end[0] - ax, end[1] - ay)

    props: dict = {**clauses.decor.props(), "points": [stored(clauses.start), stored(clauses.end)]}
    if route is not None:
        props["route"] = route
    if clauses.width is not None:
        props["width"] = clauses.width
    return objs.line(x=ax, y=ay, **props)


def points_match(actual: list[dict] | None, expected: list[tuple[float, float]], tolerance: float) -> bool:
    """Whether polygon `points` (fractions of the box) equal `expected`, in order."""
    return actual is not None and len(actual) == len(expected) and all(approx(a["x"], e[0], tolerance) and approx(a["y"], e[1], tolerance) for a, e in zip(actual, expected))


def label_offset_of(obj: dict) -> dict | None:
    return obj.get("props", {}).get("label_at")


def outlined_props(kind: str, shape: str, points: str | None, decor: Decor) -> dict:
    props = {**objs.default_props(kind), "shape": shape, **decor.props()}
    if points is not None:
        props["points"] = objs.poly_points(parse_points(points))
    return props


def poi_size(shape: str, w: float | None, h: float | None) -> tuple[float | None, float | None]:
    """A point POI has no size unless the scenario gives one."""
    return (0, 0) if shape == "point" and w is None else (w, h)


def ring(n: int) -> list[tuple[float, float]]:
    """`n` distinct points on a circle inscribed in the unit box."""
    return [(round(0.5 + 0.5 * math.cos(2 * math.pi * index / n), 6), round(0.5 + 0.5 * math.sin(2 * math.pi * index / n), 6)) for index in range(n)]


def uploaded_image_fields(vtt: Vtt, who: str) -> dict:
    reply = upload_recorded(vtt, who, images.png(*UPLOAD_SIZE))
    assert reply.status == 201, f"upload failed: {reply.status} {reply.text}"
    uploaded = reply.json
    return {"file": uploaded["file"], "natural_w": uploaded["natural_w"], "natural_h": uploaded["natural_h"]}


def valid_object_of(vtt: Vtt, who: str, kind: str, **fields) -> dict:
    if kind == "image":
        return objs.image(**uploaded_image_fields(vtt, who), **fields)
    return objs.valid_object(kind, **fields)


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


@when(rx("a visitor creates a chamber named {name} with the request id {request_id}", name=QUOTED("name"), request_id=QUOTED("request_id")))
def _(vtt: Vtt, name: str, request_id: str):
    vtt.create_chamber(name, headers=[("X-Request-Id", request_id)])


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


@when(rx("{who}'s connection is reset", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.member(who).stream.reset()


@when("the chamber has been flushed")
def _(vtt: Vtt):
    seq = vtt.reply.seq
    assert seq is not None, f"the last op was not applied: {vtt.reply.status} {vtt.reply.text}"

    flushed = line_with("event=chamber_flushed", f"id={vtt.current_chamber.id}", f"seq={seq}")
    line = vtt.server.log.wait_for(flushed, FLUSH_WAIT_SECONDS, since=0)
    assert line is not None, f"seq {seq} was not flushed within {FLUSH_WAIT_SECONDS} seconds:\n{vtt.server.output}"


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


@given(rx("an image {nick} referencing that upload{at} sized {size}{inside}", nick=QUOTED("nick"), at=OPT(" at ", POINT()), size=SIZE(), inside=OPT(" inside ", QUOTED("parent"))))
def _(vtt: Vtt, nick: str, x: float | None, y: float | None, w: float, h: float, parent: str | None):
    assert vtt.last_upload is not None, "no upload has been made"
    uploaded = vtt.last_upload["reply"].json
    fields = object_fields(vtt, x or 0, y or 0, w, h, None, None, parent)
    vtt.seed(nick, objs.image(file=uploaded["file"], natural_w=uploaded["natural_w"], natural_h=uploaded["natural_h"], **fields))



@given(rx("a note {nick} at {at}{size}{z}{rot}{inside}", nick=QUOTED("nick"), **NOTE_TAIL))
def _(vtt: Vtt, nick: str, x: float, y: float, w: float | None, h: float | None, z: int | None, rot: float | None, parent: str | None):
    vtt.seed(nick, objs.note(**object_fields(vtt, x, y, w, h, z, rot, parent)))


@given(
    rx(
        "{article} {shape} room {nick} at {at} sized {size}{z}{points}{decor}",
        article=ENUM("article", "a", "an"),
        shape=SHAPE,
        nick=QUOTED("nick"),
        at=POINT(),
        size=SIZE(),
        z=OPT(" with z ", INT("z")),
        points=OPT(" with points ", VERTICES("points")),
        decor=DECOR,
    )
)
def _(vtt: Vtt, shape: str, nick: str, x: float, y: float, w: float, h: float, z: int | None, points: str | None, decor: Decor):
    vtt.seed(nick, objs.room(props=outlined_props("room", shape, points, decor), **object_fields(vtt, x, y, w, h, z)))


@given(
    rx(
        "{article} {shape} POI {nick} at {at}{size}{points}{decor}",
        article=ENUM("article", "a", "an"),
        shape=SHAPE,
        nick=QUOTED("nick"),
        at=POINT(),
        size=OPT(" sized ", SIZE()),
        points=OPT(" with points ", VERTICES("points")),
        decor=DECOR,
    )
)
def _(vtt: Vtt, shape: str, nick: str, x: float, y: float, w: float | None, h: float | None, points: str | None, decor: Decor):
    w, h = poi_size(shape, w, h)
    vtt.seed(nick, objs.poi(props=outlined_props("poi", shape, points, decor), **object_fields(vtt, x, y, w, h)))


@given(rx("a POI {nick} at {at} sized {size}{decor}", nick=QUOTED("nick"), at=POINT(), size=SIZE(), decor=DECOR))
def _(vtt: Vtt, nick: str, x: float, y: float, w: float, h: float, decor: Decor):
    vtt.seed(nick, objs.poi(props=outlined_props("poi", "rect", None, decor), **object_fields(vtt, x, y, w, h)))


@given(rx("{article}{route} line {nick}{clauses}", article=ENUM("article", "a", "an"), route=ROUTE_WORD, nick=QUOTED("nick"), clauses=LINE_CLAUSES))
def _(vtt: Vtt, route: str | None, nick: str, clauses: LineClauses):
    vtt.seed(nick, line_object(vtt, route, clauses))


@given(rx("a valid {kind} {nick}", kind=ENUM("kind", *VALID_KINDS), nick=QUOTED("nick")))
def _(vtt: Vtt, kind: str, nick: str):
    vtt.seed(nick, valid_object_of(vtt, vtt.helper.name, kind))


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
        "{who} adds {article} {shape} room {nick}{at}{size}{points}",
        who=WHO(),
        article=ENUM("article", "a", "an"),
        shape=SHAPE,
        nick=QUOTED("nick"),
        at=OPT(" at ", POINT()),
        size=OPT(" sized ", SIZE()),
        points=OPT(" with points ", VERTICES("points")),
    )
)
def _(vtt: Vtt, who: str, shape: str, nick: str, x: float | None, y: float | None, w: float | None, h: float | None, points: str | None):
    fields = object_fields(vtt, x or 0, y or 0, w, h)
    vtt.add_object(who, nick, objs.room(props=outlined_props("room", shape, points, Decor()), **fields))


@when(
    rx(
        "{who} adds {article} {shape} POI {nick} at {at}{size}{points}",
        who=WHO(),
        article=ENUM("article", "a", "an"),
        shape=SHAPE,
        nick=QUOTED("nick"),
        at=POINT(),
        size=OPT(" sized ", SIZE()),
        points=OPT(" with points ", VERTICES("points")),
    )
)
def _(vtt: Vtt, who: str, shape: str, nick: str, x: float, y: float, w: float | None, h: float | None, points: str | None):
    w, h = poi_size(shape, w, h)
    vtt.add_object(who, nick, objs.poi(props=outlined_props("poi", shape, points, Decor()), **object_fields(vtt, x, y, w, h)))


@when(rx("{who} adds a POI {nick} at {at} sized {size}{parent}", who=WHO(), nick=QUOTED("nick"), at=POINT(), size=SIZE(), parent=OPT(" with parent ", QUOTED("parent"))))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, w: float, h: float, parent: str | None):
    vtt.add_object(who, nick, objs.poi(**object_fields(vtt, x, y, w, h, parent=parent)))


@when(rx("{who} adds a poly {kind} with {n} points", who=WHO(), kind=ENUM("kind", "room", "poi"), n=INT("n")))
def _(vtt: Vtt, who: str, kind: str, n: int):
    props = {**objs.default_props(kind), "shape": "poly", "points": objs.poly_points(ring(n))}
    vtt.post_op(who, objs.add_op(objs.build_object(kind, props=props)))


@when(rx("{who} adds {article}{route} line {nick}{clauses}", who=WHO(), article=ENUM("article", "a", "an"), route=ROUTE_WORD, nick=QUOTED("nick"), clauses=LINE_CLAUSES))
def _(vtt: Vtt, who: str, route: str | None, nick: str, clauses: LineClauses):
    vtt.add_object(who, nick, line_object(vtt, route, clauses))


@when(rx("{who} adds a line {nick} with parent {parent}", who=WHO(), nick=QUOTED("nick"), parent=QUOTED("parent")))
def _(vtt: Vtt, who: str, nick: str, parent: str):
    vtt.add_object(who, nick, objs.line(parent=vtt.objects.id_of(parent)))


@when(rx("{who} adds a line {nick} with route {route}", who=WHO(), nick=QUOTED("nick"), route=QUOTED("route")))
def _(vtt: Vtt, who: str, nick: str, route: str):
    vtt.add_object(who, nick, objs.line(route=route))


@when(rx("{who} adds a line {nick} sized {size}", who=WHO(), nick=QUOTED("nick"), size=SIZE()))
def _(vtt: Vtt, who: str, nick: str, w: float, h: float):
    vtt.add_object(who, nick, objs.line(w=w, h=h))


@when(rx("{who} adds a line with {n} ends", who=WHO(), n=INT("n")))
def _(vtt: Vtt, who: str, n: int):
    vtt.post_op(who, objs.add_op(objs.line(points=[objs.free_end(index * 10, 0) for index in range(n)])))


@when(rx("{who} adds a line of width {width}", who=WHO(), width=NUM("width")))
def _(vtt: Vtt, who: str, width: float):
    vtt.post_op(who, objs.add_op(objs.line(width=width)))


@given(rx("{who} deleted {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    object_id = vtt.objects.id_of(nick)
    if who in vtt.chamber_pages:
        vtt.chamber_page(who).delete_object(object_id)
        return
    reply = vtt.post_op(who, objs.delete_op(object_id))
    expect_applied(reply)
    vtt.await_echo(reply.seq)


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
    post_applied(vtt, who, vtt.objects.update_of(nick, {"x": x, "y": y}))


@when(rx("another member moves {nick} to {to}", nick=QUOTED("nick"), to=POINT()))
def _(vtt: Vtt, nick: str, x: float, y: float):
    reply = vtt.post_op(vtt.helper.name, vtt.objects.update_of(nick, {"x": x, "y": y}))
    expect_applied(reply)
    vtt.await_echo(reply.seq)


@when(rx("another member resizes {nick} to {size}", nick=QUOTED("nick"), size=SIZE()))
def _(vtt: Vtt, nick: str, w: float, h: float):
    post_by_another_member(vtt, vtt.objects.update_of(nick, {"w": w, "h": h}))


@when(rx("{who} resizes {nick} to {size}", who=WHO(), nick=QUOTED("nick"), size=SIZE()))
def _(vtt: Vtt, who: str, nick: str, w: float, h: float):
    post_applied(vtt, who, vtt.objects.update_of(nick, {"w": w, "h": h}))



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


@when(rx("{who} drags with the line tool from {start} to {end}", who=WHO(), start=POINT("sx", "sy"), end=POINT("ex", "ey")))
def _(vtt: Vtt, who: str, sx: float, sy: float, ex: float, ey: float):
    vtt.chamber_page(who).drag_box("line", (sx, sy), (ex, ey), intermediate=DRAG_INTERMEDIATE)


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


@then(rx("{who} receives {nick} at {at} sized {size}", who=WHO(), nick=QUOTED("nick"), at=POINT(), size=SIZE()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, w: float, h: float):
    vtt.expect_observed(who, nick, lambda o: all(approx(o[key], value, ECHO_TOLERANCE) for key, value in (("x", x), ("y", y), ("w", w), ("h", h))))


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


@then(rx("{who}'s render list has the center of the new {kind} at {at}", who=WHO(), kind=OBJECT_WORD("kind", "poi"), at=POINT()))
def _(vtt: Vtt, who: str, kind: str, x: float, y: float):
    page = vtt.chamber_page(who)
    object_id = page.new_object_id()

    def centered() -> bool:
        found = page.model_object(object_id) or {}
        if found.get("kind") != kind:
            return False
        cx, cy = page.render_center(object_id)
        return approx(cx, x) and approx(cy, y)

    expect_eventually(centered, RECEIVE_SECONDS, f"center of the new {kind} at ({x}, {y}) in {who}'s render list")


@then(rx("{who} has {n} notice{s}", who=WHO(), n=INT("n"), s=S()))
def _(vtt: Vtt, who: str, n: int):
    if n == 0:
        vtt.chamber_page(who).barrier()
    expect_eventually(lambda: len(vtt.chamber_page(who).notices()) == n, RECEIVE_SECONDS, f"{who} having {n} notice(s)")


@then(rx("{who} has no notices", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    page.barrier()
    assert page.notices() == [], f"{who} has notices: {page.notices()}"


@when(rx("{who} presses {key}", who=WHO(), key=ENUM("key", "Enter", "Esc")))
def _(vtt: Vtt, who: str, key: str):
    page = vtt.chamber_page(who)
    page.press_key("Escape" if key == "Esc" else key)
    page.settle()


@given(rx("{who}'s connection was lost", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    page.lose_connection()
    expect_eventually(page.disconnected_banner_visible, RECEIVE_SECONDS, f"{who}'s disconnected banner appearing")


@when("the connection returns")
def _(vtt: Vtt):
    page = sole_page(vtt)
    before = page.snapshots_received()
    page.restore_connection()
    expect_eventually(lambda: page.snapshots_received() > before, RECEIVE_SECONDS, "the resync snapshot arriving")


def presence_notices(vtt: Vtt, who: str) -> list[JSON]:
    notices = vtt.chamber_page(who).presence_notices()
    assert isinstance(notices, list), f"window.__vtt.presenceNotices is not a list in {who}'s board: {notices!r}"
    return notices


def expect_presence_notice(vtt: Vtt, who: str, status: str, name: str, also_named: str | None = None) -> None:
    def shown() -> bool:
        return any(
            notice.get("status") == status and notice.get("name") == name and name in str(notice.get("text", "")) and (also_named is None or also_named in str(notice.get("text", "")))
            for notice in presence_notices(vtt, who)
        )

    expect_eventually(shown, RECEIVE_SECONDS, f"{who} seeing a {status} notice naming {name!r}" + ("" if also_named is None else f" and {also_named!r}"))


@then(rx("{who} sees a {status} notice naming {name}", who=WHO(), status=ENUM("status", "join", "leave"), name=QUOTED("name")))
def _(vtt: Vtt, who: str, status: str, name: str):
    expect_presence_notice(vtt, who, status, name)


@then(rx("{who} sees a rename notice naming {old} and {new}", who=WHO(), old=QUOTED("old"), new=QUOTED("new")))
def _(vtt: Vtt, who: str, old: str, new: str):
    expect_presence_notice(vtt, who, "rename", new, also_named=old)


@then(rx("{who} sees no presence notice", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    page.barrier()
    page.page.wait_for_timeout(PRESENCE_QUIET_SECONDS * 1000)
    shown = presence_notices(vtt, who)
    assert shown == [], f"{who} sees presence notices: {shown}"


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


END_WORD = ENUM("which", "first", "last")


def end_of(obj: dict, which: str) -> dict:
    points = obj.get("props", {}).get("points") or [{}]
    return points[0] if which == "first" else points[-1]


def is_free(end: dict) -> bool:
    return "dx" in end and "dy" in end and "object" not in end


def is_attached_to(end: dict, object_id: str) -> bool:
    return end == objs.attached_end(object_id)


def is_free_at(end: dict, dx: float, dy: float, tolerance: float) -> bool:
    return is_free(end) and approx(end["dx"], dx, tolerance) and approx(end["dy"], dy, tolerance)


def expect_line_end(page: "Chamber", object_id: str, which: str, check: Callable[[dict, dict], bool], what: str) -> None:
    def holds() -> bool:
        line = page.model_object(object_id)
        return line is not None and check(end_of(line, which), line)

    expect_eventually(holds, RECEIVE_SECONDS, what)


@then(rx("{who} receives {nick} with its {which} end Free", who=WHO(), nick=QUOTED("nick"), which=END_WORD))
def _(vtt: Vtt, who: str, nick: str, which: str):
    vtt.expect_observed(who, nick, lambda line: is_free(end_of(line, which)))


@then(rx("{who} receives {nick} with its {which} end attached to {target}", who=WHO(), nick=QUOTED("nick"), which=END_WORD, target=QUOTED("target")))
def _(vtt: Vtt, who: str, nick: str, which: str, target: str):
    vtt.expect_observed(who, nick, lambda line: is_attached_to(end_of(line, which), vtt.objects.id_of(target)))


@then(rx("{who}'s snapshot has {nick} with its {which} end attached to {target}", who=WHO(), nick=QUOTED("nick"), which=END_WORD, target=QUOTED("target")))
def _(vtt: Vtt, who: str, nick: str, which: str, target: str):
    end = end_of(expect_snapshot_object(vtt, who, nick), which)
    assert is_attached_to(end, vtt.objects.id_of(target)), f"the {which} end of {nick!r} is {end}, expected it attached to {target!r}"


@then(rx("{who}'s snapshot has {nick} with a Free {which} end at dx {dx} and dy {dy}", who=WHO(), nick=QUOTED("nick"), which=END_WORD, dx=NUM("dx"), dy=NUM("dy")))
def _(vtt: Vtt, who: str, nick: str, which: str, dx: float, dy: float):
    end = end_of(expect_snapshot_object(vtt, who, nick), which)
    assert is_free_at(end, dx, dy, TOLERANCE), f"the {which} end of {nick!r} is {end}, expected Free at dx {dx} and dy {dy}"


@then(rx("{who}'s delete event for {target} has an effect on {nick} whose {which} end is Free at dx {dx} and dy {dy}", who=WHO(), target=QUOTED("target"), nick=QUOTED("nick"), which=END_WORD, dx=NUM("dx"), dy=NUM("dy")))
def _(vtt: Vtt, who: str, target: str, nick: str, which: str, dx: float, dy: float):
    line_id = vtt.objects.id_of(nick)
    event = expect_op_event(vtt, who, "delete", target).data
    effects = [e for e in event.get("effects", []) if e["id"] == line_id]
    assert len(effects) == 1, f"expected one effect on {nick!r}, got {event.get('effects')}"
    end = end_of({"props": effects[0]["patch"]["props"]}, which)
    assert is_free_at(end, dx, dy, TOLERANCE), f"the effect leaves the {which} end of {nick!r} as {end}, expected Free at dx {dx} and dy {dy}"


@then(rx("the {which} end of {nick} is attached to {target} in {who}'s model", which=END_WORD, nick=QUOTED("nick"), target=QUOTED("target"), who=WHO()))
def _(vtt: Vtt, which: str, nick: str, target: str, who: str):
    expected = vtt.objects.id_of(target)
    expect_line_end(vtt.chamber_page(who), vtt.objects.id_of(nick), which, lambda end, line: is_attached_to(end, expected), f"the {which} end of {nick!r} attached to {target!r} in {who}'s model")


@then(rx("the {which} end of {nick} is Free in {who}'s model", which=END_WORD, nick=QUOTED("nick"), who=WHO()))
def _(vtt: Vtt, which: str, nick: str, who: str):
    expect_line_end(vtt.chamber_page(who), vtt.objects.id_of(nick), which, lambda end, line: is_free(end), f"the {which} end of {nick!r} Free in {who}'s model")


@then(rx("the {which} end of {nick} is Free at {at} in {who}'s model", which=END_WORD, nick=QUOTED("nick"), at=POINT(), who=WHO()))
def _(vtt: Vtt, which: str, nick: str, x: float, y: float, who: str):
    def at_world(end: dict, line: dict) -> bool:
        return is_free(end) and approx(line["x"] + end["dx"], x) and approx(line["y"] + end["dy"], y)

    expect_line_end(vtt.chamber_page(who), vtt.objects.id_of(nick), which, at_world, f"the {which} end of {nick!r} Free at ({x}, {y}) in {who}'s model")


@then(rx("the {which} end of the new line is attached to {target} in {who}'s model", which=END_WORD, target=QUOTED("target"), who=WHO()))
def _(vtt: Vtt, which: str, target: str, who: str):
    page = vtt.chamber_page(who)
    expected = vtt.objects.id_of(target)
    expect_line_end(page, page.new_object_id(), which, lambda end, line: is_attached_to(end, expected), f"the {which} end of the new line attached to {target!r} in {who}'s model")


@then(rx("{who}'s render list places the {which} end of {nick} at world {at}", who=WHO(), which=END_WORD, nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, who: str, which: str, nick: str, x: float, y: float):
    page = vtt.chamber_page(who)
    object_id = vtt.objects.id_of(nick)

    def placed() -> bool:
        ex, ey = page.render_end(object_id, 0 if which == "first" else -1)
        return approx(ex, x) and approx(ey, y)

    expect_eventually(placed, RECEIVE_SECONDS, f"the {which} end of {nick!r} at world ({x}, {y}) in {who}'s render list")


@then(rx("{who}'s render list has the first corner of {nick} at {at}", who=WHO(), nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    page = vtt.chamber_page(who)
    object_id = vtt.objects.id_of(nick)

    def cornered() -> bool:
        cx, cy = page.render_corners(object_id)[0]
        return approx(cx, x) and approx(cy, y)

    expect_eventually(cornered, RECEIVE_SECONDS, f"the first corner of {nick!r} at ({x}, {y}) in {who}'s render list")


def batch_of_two_notes(vtt: Vtt, nick: str, at: tuple[float, float], other: str, other_at: tuple[float, float]) -> dict:
    adds = []
    for name, (x, y) in ((nick, at), (other, other_at)):
        note = objs.note(x=x, y=y)
        note["id"] = vtt.objects.id_of(name)
        adds.append(objs.add_op(note))
    return objs.batch_op(adds)


@when(rx("{who} sends a batch adding a note {nick} at {at} and a note {other} at {other_at}", who=WHO(), nick=QUOTED("nick"), at=POINT(), other=QUOTED("other"), other_at=POINT("ox", "oy")))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, other: str, ox: float, oy: float):
    vtt.post_op(who, batch_of_two_notes(vtt, nick, (x, y), other, (ox, oy)))


@when(rx("{who} sends a batch moving {nick} to {to} and deleting an unknown id", who=WHO(), nick=QUOTED("nick"), to=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    vtt.post_op(who, objs.batch_op([vtt.objects.update_of(nick, {"x": x, "y": y}), objs.delete_op(objs.new_id())]))


BATCHED = {"adds": "add", "updates": "update", "deletes": "delete"}


@then(rx("{who}'s last op sent is a batch of {n} {kind}", who=WHO(), n=INT("n"), kind=ENUM("kind", *BATCHED)))
def _(vtt: Vtt, who: str, n: int, kind: str):
    page = vtt.chamber_page(who)

    def last_batch() -> dict | None:
        ops = page.sent_ops()
        return ops[-1] if ops and ops[-1].get("type") == "batch" else None

    batch = expect_eventually(last_batch, RECEIVE_SECONDS, f"{who} sending a batch")
    page.barrier()
    batch = page.sent_ops()[-1]
    assert batch.get("type") == "batch", f"{who}'s last op sent is not a batch: {batch}"
    types = [op.get("type") for op in batch.get("ops", [])]
    assert types == [BATCHED[kind]] * n, f"{who}'s last batch holds {types}, expected {n} {kind}"


@then(rx("the server log has no {event} for the chamber", event=QUOTED("event")))
def _(vtt: Vtt, event: str):
    expect_not_logged(vtt.server.log, event, vtt.current_chamber.id, vtt.log_mark)


@then(rx("the server log records {event} at {level} for the chamber", event=QUOTED("event"), level=ENUM("level", *LEVELS)))
def _(vtt: Vtt, event: str, level: str):
    expect_logged_entry(vtt.server.log, event, level, vtt.log_mark, id=vtt.current_chamber.id)


@then(rx("the server log records {event} at {level} for {who}", event=QUOTED("event"), level=ENUM("level", *LEVELS), who=WHO()))
def _(vtt: Vtt, event: str, level: str, who: str):
    """The line names the member's chamber, client id and display name: the one given at join for `member_joined`, else the current one."""
    member = vtt.member(who)
    display_name = member.joined_as if event == "event=member_joined" else current_display_name(member)
    assert display_name is not None, f"{who} has no display name to look for"
    expect_logged_entry(vtt.server.log, event, level, vtt.log_mark, **member_identity(member), name=logfmt_value(display_name))
