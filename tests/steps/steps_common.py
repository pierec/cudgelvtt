"""Steps whose phrase appears in two or more feature files, and the foundational ones.

Phrases that `@ui` scenarios share with `@http` ones dispatch per member: when `who` has a
chamber page open (`who in vtt.chamber_pages`) the action goes through that member's `Chamber` page object;
objects are always seeded over HTTP by the helper member and the browser model is awaited
(`Vtt.await_echo`).
"""

import json
import math
import re
import sqlite3
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Any

import pytest
from pytest_bdd import given, then, when

from steps import curves
from steps import images
from steps import objects as objs
from steps.harness import ECHO_TOLERANCE, TOLERANCE, approx, expect_close, expect_eventually
from steps.members import ChamberAccess, Reply, StreamEvent
from steps.rx import CHARACTERS, COMPOSITE, END, ENUM, INT, NAMES, NUM, OBJECT_WORD, OPT, OWNER, POINT, QUOTED, S, SIZE, VERTICES, WHO, Fragment, owner_of, parse_points, rx, split_names
from steps.metrics import CHAMBER_UNLOADS, OPS_APPLIED, OPS_LOST, OPS_WRITTEN, Exposition, expect_metrics_reach
from steps.vtt import VISITOR, Vtt

JSON = dict[str, Any]

if TYPE_CHECKING:
    from steps.chamber import Chamber

SETTLE_SECONDS = 0.3
RECEIVE_SECONDS = 5.0
# A board's stream reconnects after up to a few growing delays once the server is back ([SYNC-6]).
RESYNC_SECONDS = 15.0
CHAMBER_DATABASE = "chamber.db"
REFUSED_TABLES = ("meta", "ops", "objects", "recent_ops")
REFUSED_WRITES = ("INSERT", "UPDATE", "DELETE")
DATABASE_LOCK_SECONDS = 5.0
FLUSH_WAIT_SECONDS = 5.0
PRESENCE_QUIET_SECONDS = 1.0
DRAG_INTERMEDIATE = 3
FORM_BLOCK = re.compile(r"<form\b.*?</form\s*>", re.IGNORECASE | re.DOTALL)
OBOL_INPUT = re.compile(r"<input\b[^>]*obol", re.IGNORECASE | re.DOTALL)
STATIC_SCRIPT = re.compile(r"""<script\b[^>]*\bsrc\s*=\s*["']/static/[^"']+["']""", re.IGNORECASE | re.DOTALL)
SHAPE = ENUM("shape", "point", "rect", "ellipse", "poly")
IMAGE_FORMAT = ENUM("format", "PNG", "JPEG", "WebP", "GIF")
LOST_SOUL = re.compile(r"Lost soul #[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}")
NOTE_GRID_COLUMNS = 6
NOTE_GRID_ORIGIN = (40, 40)
NOTE_GRID_STRIDE = (50, 40)
NONEXISTENT_CHAMBER = ChamberAccess("23456789", "23456789-23456789A", "/c/23456789")


def scale_of(text: str) -> JSON:
    """A scale written as `<amount> <unit>`, as the wire carries it ([SCALE-1]): `1.5 m` is `{amount: 1.5, unit: "m"}`."""
    amount, unit = text.split(" ", 1)
    return {"amount": float(amount), "unit": unit}


def frame_scales(square_scale: str | None, hex_scale: str | None) -> JSON:
    """The frame props that carry the scales given, by their wire names ([SCALE-4])."""
    given = {"square_scale": square_scale, "hex_scale": hex_scale}
    return {key: scale_of(text) for key, text in given.items() if text is not None}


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


@when(rx("{who}'s held ops go through", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    expect_eventually(lambda: page.held_ops() > 0, RECEIVE_SECONDS, f"{who}'s op waiting to be sent")
    page.release_ops()
    expect_eventually(lambda: len(page.sent_requests()) > 0, RECEIVE_SECONDS, f"{who}'s held op being posted")
    page.settle()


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
STRAIGHT_WORD = Fragment(r"(?: (?P<straight>straight))?")
ICON = Fragment(r'(?: (?:with|and) icon "(?P<icon>[^"]*)")?')
VALID_KINDS = ("room", "note", "image", "line", "poi", "frame")
CELL = ENUM("cell", "square", "hex")
SCALE_KEYS = {"square": "square_scale", "hex": "hex_scale"}
# A frame's own scales, as `with square scale "1.5 m" and hex scale "6 mi"` ([SCALE-4]).
FRAME_SCALES = Fragment(r'(?: with square scale "(?P<square_scale>[^"]*)")?(?: and hex scale "(?P<hex_scale>[^"]*)")?')
UPLOAD_SIZE = (300, 200)


@dataclass(frozen=True)
class LineClauses:
    """What follows `line "Nick"`: a Free end is a world point, an Attached end a nickname."""

    start: tuple[float, float] | str
    end: tuple[float, float] | str
    bends: tuple[tuple[float, float], ...] = ()
    anchor: tuple[float, float] = (0.0, 0.0)
    decor: Decor = Decor()
    decorations: tuple[str, ...] = ()


def line_end_of(groups: dict, prefix: str) -> tuple[float, float] | str:
    nick = groups.get(f"{prefix}_nick")
    return nick if nick is not None else (groups[f"{prefix}_x"], groups[f"{prefix}_y"])


def build_line_clauses(groups: dict) -> LineClauses:
    anchor = (0.0, 0.0) if groups.get("ax") is None else (groups["ax"], groups["ay"])
    start, end = line_end_of(groups, "start"), line_end_of(groups, "end")
    bends = parse_points(groups["bends"]) if groups.get("bends") else []
    if groups.get("bend_count") is not None:
        assert isinstance(start, tuple) and isinstance(end, tuple), "a line given a count of bends needs Free ends"
        bends = objs.zigzag(start, end, groups["bend_count"])
    decorations = tuple(decorations_of(groups["decorations"])) if groups.get("decorations") else ()
    return LineClauses(start, end, tuple(bends), anchor, groups["decor"], decorations)


def decorations_of(text: str) -> list[str]:
    """A line's `decorations` as a scenario writes them: values separated by commas, in the order given."""
    return [value.strip() for value in text.split(",") if value.strip()]


LINE_CLAUSES = COMPOSITE(
    "clauses",
    "{anchor} from {start} to {end}{bends}{bend_count}{decor}{decorations}",
    build_line_clauses,
    anchor=OPT(" anchored at ", POINT("ax", "ay")),
    start=END("start"),
    end=END("end"),
    bends=OPT(" bending at ", VERTICES("bends")),
    bend_count=Fragment(r"(?: with (?P<bend_count>\d+) bends)?", {"bend_count": int}),
    decor=DECOR,
    decorations=OPT(" with decorations ", QUOTED("decorations")),
)


def line_object(vtt: Vtt, straight: str | None, clauses: LineClauses, parent: str | None = None) -> dict:
    """A line whose Free ends and bends are stored relative to its anchor, whose Attached ends name registered objects.

    `a straight line` names a line without bends, so it cannot be given any. A line `inside` a room takes every
    point, its anchor included, relative to that room's anchor ([OBJ-2b])."""
    ax, ay = clauses.anchor
    assert not (straight and clauses.bends), "a straight line has no bends"

    def stored(end: tuple[float, float] | str) -> dict:
        if isinstance(end, str):
            return objs.attached_end(vtt.objects.id_of(end))
        return objs.free_end(end[0] - ax, end[1] - ay)

    props: dict = {**clauses.decor.props(), "points": [stored(clauses.start), stored(clauses.end)]}
    if clauses.bends:
        props["bends"] = objs.bends_at(list(clauses.bends), (ax, ay))
    if clauses.decorations:
        props["decorations"] = list(clauses.decorations)
    placement = {} if parent is None else {"parent": vtt.objects.id_of(parent)}
    return objs.line(x=ax, y=ay, **placement, **props)


def points_match(actual: list[dict] | None, expected: list[tuple[float, float]], tolerance: float) -> bool:
    """Whether polygon `points` (fractions of the box) equal `expected`, in order."""
    return actual is not None and len(actual) == len(expected) and all(approx(a["x"], e[0], tolerance) and approx(a["y"], e[1], tolerance) for a, e in zip(actual, expected))


def label_offset_of(obj: dict) -> dict | None:
    return obj.get("props", {}).get("label_at")


def outlined_props(kind: str, shape: str, points: str | None, decor: Decor, point_count: int | None = None) -> dict:
    props = {**objs.default_props(kind), "shape": shape, **decor.props()}
    if points is not None:
        props["points"] = objs.poly_points(parse_points(points))
    if point_count is not None:
        props["points"] = objs.poly_points(ring(point_count))
    return props


def with_icon(props: dict, icon: str | None) -> dict:
    """A POI's props carrying `icon`, or as they are when the scenario names none ([OBJ-15c])."""
    return props if icon is None else {**props, "icon": icon}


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
UNWRAPPED = OPT(" with wrap off", Fragment("(?P<unwrapped>)"))
NOTE_TEXT = Fragment(r'(?:(?:(?<=wrap off) and| with) text "(?P<text>[^"]*)")?')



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


def canonical_danake(danake: str) -> str:
    """A danake with hyphens and whitespace removed and case folded ([CHAM-1f])."""
    return re.sub(r"[-\s]", "", danake).upper()


@given(rx("a server whose chambers open with the danake {danake}", danake=QUOTED("danake")))
def _(vtt: Vtt, danake: str):
    """Configure the gate, then check it is in effect, so a scenario that opens a chamber cannot pass on a free server."""
    vtt.server.configure("creation.mode", "danake")
    vtt.server.configure("creation.danake", danake)
    vtt.server.ensure_started()

    probe = vtt.visitor.create_chamber("Gate probe")
    assert probe.status == 403, f"the server does not gate creation: a chamber without a danake answered {probe.status} {probe.text}"


@given(rx("a visitor created a chamber named {name} with the danake {danake}", name=QUOTED("name"), danake=QUOTED("danake")))
def _(vtt: Vtt, name: str, danake: str):
    reply = vtt.create_chamber(name, danake=danake)
    assert reply.status == 201, f"chamber creation with the danake failed: {reply.status} {reply.text}"


@when(rx("a visitor creates a chamber named {name} with the danake {danake}", name=QUOTED("name"), danake=QUOTED("danake")))
def _(vtt: Vtt, name: str, danake: str):
    vtt.create_chamber(name, danake=danake)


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

    expect_metrics_reach(vtt.server, every_applied_op_settled, f"every applied op, up to seq {seq}, written or dropped", FLUSH_WAIT_SECONDS)


def every_applied_op_settled(metrics: Exposition) -> bool:
    applied = metrics.value(OPS_APPLIED)
    assert applied >= 1, "the metrics count no applied op, though the last op was given a seq"
    return metrics.value(OPS_WRITTEN) + metrics.value(OPS_LOST) >= applied


@given("the chamber has been unloaded")
def _(vtt: Vtt):
    expect_metrics_reach(vtt.server, lambda metrics: metrics.value(CHAMBER_UNLOADS) >= 1, "a chamber unloaded")


def refusal_triggers() -> list[tuple[str, str, str]]:
    """One trigger per kind of write on each of the chamber database's tables: `(name, write, table)`."""
    return [(f"refuse_{write.lower()}_{table}", write, table) for table in REFUSED_TABLES for write in REFUSED_WRITES]


def change_chamber_schema(vtt: Vtt, statements: list[str]) -> None:
    """Run `statements` in one transaction from another process, waiting while the server's writer holds the database."""
    path = vtt.server.data_dir / "chambers" / vtt.current_chamber.id / CHAMBER_DATABASE
    assert path.is_file(), f"{path} does not exist"

    database = sqlite3.connect(path, timeout=DATABASE_LOCK_SECONDS, isolation_level=None)
    try:
        database.execute("BEGIN IMMEDIATE")
        for statement in statements:
            database.execute(statement)
        database.execute("COMMIT")
    finally:
        database.close()


@given("the chamber's database refuses every write")
def _(vtt: Vtt):
    """Every write to the chamber's tables aborts with a constraint error, a failure the server cannot retry away ([PER-2c])."""
    change_chamber_schema(vtt, [f"CREATE TRIGGER {name} BEFORE {write} ON {table} BEGIN SELECT RAISE(ABORT, 'refused by the test'); END" for name, write, table in refusal_triggers()])


@when("the chamber's database accepts writes again")
def _(vtt: Vtt):
    change_chamber_schema(vtt, [f"DROP TRIGGER {name}" for name, _, _ in refusal_triggers()])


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


@given(rx("{who} uploaded the {fixture} GIF fixture", who=WHO(), fixture=ENUM("fixture", *images.GIF_FIXTURE_NAMES)))
def _(vtt: Vtt, who: str, fixture: str):
    reply = upload_recorded(vtt, who, images.gif_fixture(fixture), "image/gif")
    assert reply.status == 201, f"GIF upload failed: {reply.status} {reply.text}"


@when(rx("{who} uploads a {w} by {h} {format} image", who=WHO(), w=INT("w"), h=INT("h"), format=IMAGE_FORMAT))
def _(vtt: Vtt, who: str, w: int, h: int, format: str):
    upload_recorded(vtt, who, images.image_of(format, w, h), images.CONTENT_TYPES[format.upper()])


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


@given(
    rx(
        "an image {nick} referencing that upload{at} sized {size}{rot}{inside}{decor}",
        nick=QUOTED("nick"),
        at=OPT(" at ", POINT()),
        size=SIZE(),
        rot=OPT(" with rot ", NUM("rot")),
        inside=OPT(" inside ", QUOTED("parent")),
        decor=DECOR,
    )
)
def _(vtt: Vtt, nick: str, x: float | None, y: float | None, w: float, h: float, rot: float | None, parent: str | None, decor: Decor):
    assert vtt.last_upload is not None, "no upload has been made"
    uploaded = vtt.last_upload["reply"].json
    fields = object_fields(vtt, x or 0, y or 0, w, h, None, rot, parent)
    vtt.seed(nick, objs.image(file=uploaded["file"], natural_w=uploaded["natural_w"], natural_h=uploaded["natural_h"], **decor.props(), **fields))



@given(rx("a note {nick} at {at}{size}{z}{rot}{inside}{unwrapped}{text}", nick=QUOTED("nick"), unwrapped=UNWRAPPED, text=NOTE_TEXT, **NOTE_TAIL))
def _(vtt: Vtt, nick: str, x: float, y: float, w: float | None, h: float | None, z: int | None, rot: float | None, parent: str | None, unwrapped: str | None, text: str | None):
    props = {"wrap": unwrapped is None, **({} if text is None else {"text": text})}
    vtt.seed(nick, objs.note(**object_fields(vtt, x, y, w, h, z, rot, parent), **props))


@given(rx("a note {nick} at {at}{size} stored with text of the characters {characters}", nick=QUOTED("nick"), at=POINT(), size=OPT(" sized ", SIZE()), characters=CHARACTERS))
def _(vtt: Vtt, nick: str, x: float, y: float, w: float | None, h: float | None, characters: str):
    vtt.seed(nick, objs.note(**object_fields(vtt, x, y, w, h)))
    store_object_row(
        vtt,
        nick,
        lambda database_path, object_id: rewrite_stored_note_text(database_path, object_id, characters),
        lambda note: note.get("props", {}).get("text") == characters,
        "stored text",
    )


@given(rx("a note {nick} at {at} stored with z {z}", nick=QUOTED("nick"), at=POINT(), z=INT("z")))
def _(vtt: Vtt, nick: str, x: float, y: float, z: int):
    vtt.seed(nick, objs.note(**object_fields(vtt, x, y, None, None)))
    store_object_row(vtt, nick, lambda database_path, object_id: rewrite_stored_z(database_path, object_id, z), lambda note: note.get("z") == z, f"stored z {z}")


def store_object_row(vtt: Vtt, nick: str, rewrite: Callable[[Path, str], None], stored: Callable[[JSON], bool], what: str) -> None:
    """Rewrite the object's stored row while the server is stopped, as a value kept from before a rule refused it would
    be, then start it again and wait until every open stream and board has the object as `stored` expects."""
    object_id = vtt.objects.id_of(nick)
    streaming = [member for member in vtt.members.values() if member.chamber == vtt.chamber and member.live_connections]

    assert vtt.server.stop() is not None, f"graceful shutdown hung and needed SIGKILL:\n{vtt.server.output}"
    rewrite(vtt.server.data_dir / "chambers" / vtt.current_chamber.id / CHAMBER_DATABASE, object_id)
    vtt.server.start()

    for member in streaming:
        member.reconnect().wait_for_event("snapshot", RECEIVE_SECONDS)
        vtt.expect_observed(member.name, nick, stored)

    for page in vtt.chamber_pages.values():
        expect_eventually(
            lambda: stored(page.model_object(object_id) or {}) and not page.disconnected_banner_visible() and not page.resyncing_visible(),
            RESYNC_SECONDS,
            f"{page.name}'s board resyncing with the {what} of {nick!r}",
        )


def rewrite_stored_z(database_path: Path, object_id: str, z: int) -> None:
    database = sqlite3.connect(database_path)
    try:
        with database:
            updated = database.execute("UPDATE objects SET z = ? WHERE id = ?", (z, object_id)).rowcount
            assert updated == 1, f"the object {object_id} was not written to {database_path}"
    finally:
        database.close()


def rewrite_stored_note_text(database_path: Path, object_id: str, text: str) -> None:
    """Escape the text as JSON written before ADR 0071 did, every character outside ASCII as `\\u`."""
    database = sqlite3.connect(database_path)
    try:
        with database:
            row = database.execute("SELECT props FROM objects WHERE id = ?", (object_id,)).fetchone()
            assert row is not None, f"the note {object_id} was not written to {database_path}"
            props = {**json.loads(row[0]), "text": text}
            database.execute("UPDATE objects SET props = ? WHERE id = ?", (json.dumps(props, ensure_ascii=True), object_id))
    finally:
        database.close()


@given(
    rx(
        "{article} {shape} room {nick} at {at} sized {size}{z}{points}{point_count}{decor}{inside}",
        article=ENUM("article", "a", "an"),
        shape=SHAPE,
        nick=QUOTED("nick"),
        at=POINT(),
        size=SIZE(),
        z=OPT(" with z ", INT("z")),
        points=OPT(" with points ", VERTICES("points")),
        point_count=Fragment(r"(?: with (?P<point_count>\d+) points)?", {"point_count": int}),
        decor=DECOR,
        inside=OPT(" inside ", QUOTED("parent")),
    )
)
def _(vtt: Vtt, shape: str, nick: str, x: float, y: float, w: float, h: float, z: int | None, points: str | None, decor: Decor, point_count: int | None = None, parent: str | None = None):
    fields = object_fields(vtt, x, y, w, h, z, parent=parent)
    vtt.seed(nick, objs.room(props=outlined_props("room", shape, points, decor, point_count), **fields))


@given(rx("a frame {nick} at {at} sized {size}{z}{decor}{scales}", nick=QUOTED("nick"), at=POINT(), size=SIZE(), z=OPT(" with z ", INT("z")), decor=DECOR, scales=FRAME_SCALES))
def _(vtt: Vtt, nick: str, x: float, y: float, w: float, h: float, z: int | None, decor: Decor, square_scale: str | None, hex_scale: str | None):
    vtt.seed(nick, objs.frame(**decor.props(), **frame_scales(square_scale, hex_scale), **object_fields(vtt, x, y, w, h, z)))


@given(
    rx(
        "{article} {shape} POI {nick} at {at}{size}{z}{points}{decor}{icon}",
        article=ENUM("article", "a", "an"),
        shape=SHAPE,
        nick=QUOTED("nick"),
        at=POINT(),
        size=OPT(" sized ", SIZE()),
        z=OPT(" with z ", INT("z")),
        points=OPT(" with points ", VERTICES("points")),
        decor=DECOR,
        icon=ICON,
    )
)
def _(vtt: Vtt, shape: str, nick: str, x: float, y: float, w: float | None = None, h: float | None = None, z: int | None = None, points: str | None = None, decor: Decor | None = None, icon: str | None = None):
    w, h = poi_size(shape, w, h)
    props = with_icon(outlined_props("poi", shape, points, decor), icon)
    vtt.seed(nick, objs.poi(props=props, **object_fields(vtt, x, y, w, h, z)))


@given(rx("a POI {nick} at {at} sized {size}{z}{decor}{icon}{inside}", nick=QUOTED("nick"), at=POINT(), size=SIZE(), z=OPT(" with z ", INT("z")), decor=DECOR, icon=ICON, inside=OPT(" inside ", QUOTED("parent"))))
def _(vtt: Vtt, nick: str, x: float, y: float, w: float, h: float, z: int | None = None, decor: Decor | None = None, icon: str | None = None, parent: str | None = None):
    props = with_icon(outlined_props("poi", "rect", None, decor), icon)
    vtt.seed(nick, objs.poi(props=props, **object_fields(vtt, x, y, w, h, z, parent=parent)))


@given(rx("a{straight} line {nick}{clauses}{inside}", straight=STRAIGHT_WORD, nick=QUOTED("nick"), clauses=LINE_CLAUSES, inside=OPT(" inside ", QUOTED("parent"))))
def _(vtt: Vtt, straight: str | None, nick: str, clauses: LineClauses, parent: str | None):
    vtt.seed(nick, line_object(vtt, straight, clauses, parent))


@given(rx("a line {nick} from {at} to {target} with a {n}-character label", nick=QUOTED("nick"), at=POINT(), target=QUOTED("target"), n=INT("n")))
def _(vtt: Vtt, nick: str, x: float, y: float, target: str, n: int):
    vtt.seed(nick, line_object(vtt, None, LineClauses((x, y), target, decor=Decor(label="x" * n))))


@given(rx("a valid {kind} {nick}", kind=ENUM("kind", *VALID_KINDS), nick=QUOTED("nick")))
def _(vtt: Vtt, kind: str, nick: str):
    vtt.seed(nick, valid_object_of(vtt, vtt.helper.name, kind))


@given(rx("a valid {kind} {nick} labelled {label}", kind=ENUM("kind", *VALID_KINDS), nick=QUOTED("nick"), label=QUOTED("label")))
def _(vtt: Vtt, kind: str, nick: str, label: str):
    vtt.seed(nick, valid_object_of(vtt, vtt.helper.name, kind, label=label))


@given(rx("a valid {kind} {nick} labelled with:", kind=ENUM("kind", *VALID_KINDS), nick=QUOTED("nick")))
def _(vtt: Vtt, kind: str, nick: str, docstring: str):
    vtt.seed(nick, valid_object_of(vtt, vtt.helper.name, kind, label=docstring.strip("\n")))


@given(rx("{nick} is labelled with:", nick=QUOTED("nick")))
def _(vtt: Vtt, nick: str, docstring: str):
    obj = vtt.objects.object(nick)
    props = {**obj["props"], "label": docstring.strip("\n")}
    post_by_another_member(vtt, vtt.objects.update_of(nick, {"props": props}))


@dataclass
class SeededNotes:
    """The notes a scenario seeded in bulk, in the order they were added, and the length of each one's text."""

    ids: list[str] = field(default_factory=list)
    characters: int = 0


@pytest.fixture
def seeded_notes() -> SeededNotes:
    return SeededNotes()


def note_grid_point(index: int) -> tuple[float, float]:
    """Spread on a grid, so each note can be picked on the board."""
    column, row = index % NOTE_GRID_COLUMNS, index // NOTE_GRID_COLUMNS
    return NOTE_GRID_ORIGIN[0] + column * NOTE_GRID_STRIDE[0], NOTE_GRID_ORIGIN[1] + row * NOTE_GRID_STRIDE[1]


@given(rx("{count} notes with {n} characters of text each", count=INT("count"), n=INT("n")))
def _(vtt: Vtt, seeded_notes: SeededNotes, count: int, n: int):
    for _ in range(count):
        index = len(seeded_notes.ids)
        nick = f"bulk note {index + 1}"
        x, y = note_grid_point(index)
        vtt.seed(nick, objs.note(x=x, y=y, text="x" * n))
        seeded_notes.ids.append(vtt.objects.id_of(nick))
    seeded_notes.characters = n


@given(rx("{who} added {n} notes", who=WHO(), n=INT("n")))
@when(rx("{who} adds {n} notes", who=WHO(), n=INT("n")))
def _(vtt: Vtt, who: str, n: int):
    reply = None
    for index in range(n):
        reply = vtt.post_op(who, objs.add_op(objs.note(x=index * 10, y=0)))
        expect_applied(reply)
    if reply is not None and reply.seq is not None:
        vtt.await_echo(reply.seq)


@given(rx("{who} added {count} notes with {n} characters of text each", who=WHO(), count=INT("count"), n=INT("n")))
@when(rx("{who} adds {count} notes with {n} characters of text each", who=WHO(), count=INT("count"), n=INT("n")))
def _(vtt: Vtt, who: str, count: int, n: int):
    """One `add` per note. In the op log ([PER-4e]) each counts its text plus about 324 bytes: about 245
    of payload around the text and 79 in the other fields. The per.feature counts hold while that
    overhead stays within 49 to 922 bytes; spec/vtt-testing.md has the arithmetic."""
    reply = None
    for index in range(count):
        reply = post_applied(vtt, who, objs.add_op(objs.note(x=index * 10, text="x" * n)))
    if reply is not None:
        vtt.await_echo(reply.seq)


@when(rx("{who} adds a note with {n} characters of text", who=WHO(), n=INT("n")))
def _(vtt: Vtt, who: str, n: int):
    vtt.post_op(who, objs.add_op(objs.note(text="x" * n)))


@given(rx("a note {nick} with {n} characters of text", nick=QUOTED("nick"), n=INT("n")))
def _(vtt: Vtt, nick: str, n: int):
    vtt.seed(nick, objs.note(text="x" * n))


ADDED_KINDS = {"note": objs.note, "POI": objs.poi, "rect room": objs.room}


@given(rx("{who} added a {kind} {nick} at {at}{size}", who=WHO(), kind=ENUM("kind", *ADDED_KINDS), nick=QUOTED("nick"), at=POINT(), size=OPT(" sized ", SIZE())))
def _(vtt: Vtt, who: str, kind: str, nick: str, x: float, y: float, w: float | None, h: float | None):
    added = ADDED_KINDS[kind](**object_fields(vtt, x, y, w, h))
    added["id"] = vtt.objects.id_of(nick)
    reply = post_applied(vtt, who, objs.add_op(added))
    vtt.await_echo(reply.seq)


@when(rx("{who} adds a note {nick} at {at}{size}{z}{text}", who=WHO(), nick=QUOTED("nick"), at=POINT(), size=OPT(" sized ", SIZE()), z=OPT(" with z ", INT("z")), text=NOTE_TEXT))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, w: float | None, h: float | None, z: int | None, text: str | None):
    props = {} if text is None else {"text": text}
    vtt.add_object(who, nick, objs.note(**object_fields(vtt, x, y, w, h, z), **props))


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
        "{who} adds {article} {shape} POI {nick} at {at}{size}{points}{icon}",
        who=WHO(),
        article=ENUM("article", "a", "an"),
        shape=SHAPE,
        nick=QUOTED("nick"),
        at=POINT(),
        size=OPT(" sized ", SIZE()),
        points=OPT(" with points ", VERTICES("points")),
        icon=ICON,
    )
)
def _(vtt: Vtt, who: str, shape: str, nick: str, x: float, y: float, w: float | None, h: float | None, points: str | None, icon: str | None):
    w, h = poi_size(shape, w, h)
    props = with_icon(outlined_props("poi", shape, points, Decor()), icon)
    vtt.add_object(who, nick, objs.poi(props=props, **object_fields(vtt, x, y, w, h)))


@when(rx("{who} adds a frame {nick} at {at} sized {size}{scales}", who=WHO(), nick=QUOTED("nick"), at=POINT(), size=SIZE(), scales=FRAME_SCALES))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, w: float, h: float, square_scale: str | None, hex_scale: str | None):
    vtt.add_object(who, nick, objs.frame(**frame_scales(square_scale, hex_scale), **object_fields(vtt, x, y, w, h)))


@when(rx("{who} adds a POI {nick} at {at} sized {size}{parent}{icon}", who=WHO(), nick=QUOTED("nick"), at=POINT(), size=SIZE(), parent=OPT(" with parent ", QUOTED("parent")), icon=ICON))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, w: float, h: float, parent: str | None, icon: str | None):
    props = with_icon(objs.default_props("poi"), icon)
    vtt.add_object(who, nick, objs.poi(props=props, **object_fields(vtt, x, y, w, h, parent=parent)))


@when(rx("{who} adds a poly {kind} with {n} points", who=WHO(), kind=ENUM("kind", "room", "poi"), n=INT("n")))
def _(vtt: Vtt, who: str, kind: str, n: int):
    props = {**objs.default_props(kind), "shape": "poly", "points": objs.poly_points(ring(n))}
    vtt.post_op(who, objs.add_op(objs.build_object(kind, props=props)))


@when(rx("{who} adds a{straight} line {nick}{clauses}{inside}", who=WHO(), straight=STRAIGHT_WORD, nick=QUOTED("nick"), clauses=LINE_CLAUSES, inside=OPT(" inside ", QUOTED("parent"))))
def _(vtt: Vtt, who: str, straight: str | None, nick: str, clauses: LineClauses, parent: str | None):
    vtt.add_object(who, nick, line_object(vtt, straight, clauses, parent))


@when(rx("{who} adds a line {nick} with parent {parent}", who=WHO(), nick=QUOTED("nick"), parent=QUOTED("parent")))
def _(vtt: Vtt, who: str, nick: str, parent: str):
    vtt.add_object(who, nick, objs.line(parent=vtt.objects.id_of(parent)))


@when(rx("{who} adds a line {nick} sized {size}", who=WHO(), nick=QUOTED("nick"), size=SIZE()))
def _(vtt: Vtt, who: str, nick: str, w: float, h: float):
    vtt.add_object(who, nick, objs.line(w=w, h=h))


@when(rx("{who} adds a line with {n} ends", who=WHO(), n=INT("n")))
def _(vtt: Vtt, who: str, n: int):
    vtt.post_op(who, objs.add_op(objs.line(points=[objs.free_end(index * 10, 0) for index in range(n)])))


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


@when(rx("{who} sends a meta patch with grid period {period}", who=WHO(), period=NUM("period")))
def _(vtt: Vtt, who: str, period: float):
    vtt.post_op(who, objs.meta_op(grid_period=period))


@given(rx("{who} changed the z of {nick} to {z}", who=WHO(), nick=QUOTED("nick"), z=INT("z")))
def _(vtt: Vtt, who: str, nick: str, z: int):
    reply = post_applied(vtt, who, vtt.objects.update_of(nick, {"z": z}))
    vtt.await_echo(reply.seq)


@given(rx("{who} moved {nick} to {to}", who=WHO(), nick=QUOTED("nick"), to=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    reply = post_applied(vtt, who, vtt.objects.update_of(nick, {"x": x, "y": y}))
    vtt.await_echo(reply.seq)


@given(rx("the chamber's {cell} scale is {scale}", cell=CELL, scale=QUOTED("scale")))
def _(vtt: Vtt, cell: str, scale: str):
    post_by_another_member(vtt, objs.meta_op(**{SCALE_KEYS[cell]: scale_of(scale)}))


@given(rx("{who} renamed the chamber to {name}", who=WHO(), name=QUOTED("name")))
def _(vtt: Vtt, who: str, name: str):
    reply = vtt.post_op(who, objs.meta_op(name=name))
    assert reply.status == 200 and reply.seq is not None, f"rename failed: {reply.status} {reply.text}"
    vtt.await_echo(reply.seq)


@when(rx("{who} reverts {owner} last op", who=WHO(), owner=OWNER()))
def _(vtt: Vtt, who: str, owner: str):
    (seq,) = vtt.last_applied_seqs(owner_of(who, owner))
    vtt.post_op(who, objs.revert_op(seq))


def named_id(inner: dict) -> str:
    return inner["object"]["id"] if inner["type"] == "add" else inner["id"]


def holds_change(op: dict, change: str, object_id: str) -> bool:
    """Whether `op` holds an `add` or a `delete`, as `change` says, of `object_id`."""
    return any(inner["type"] == change and named_id(inner) == object_id for inner in objs.flattened([op]))


@when(rx("{who} reverts {owner} {change} of {nick}", who=WHO(), owner=OWNER(), change=ENUM("change", "add", "delete"), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, owner: str, change: str, nick: str):
    author, object_id = owner_of(who, owner), vtt.objects.id_of(nick)
    made = [posted.seq for posted in vtt.applied_ops(author) if holds_change(posted.op, change, object_id)]
    assert made, f"{author} has applied no {change} of {nick!r}"
    vtt.post_op(who, objs.revert_op(made[-1]))


@when(rx("{who} moves {nick} to {to}", who=WHO(), nick=QUOTED("nick"), to=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    post_applied(vtt, who, vtt.objects.update_of(nick, {"x": x, "y": y}))


@when(rx("another member moves {nick} to {to}", nick=QUOTED("nick"), to=POINT()))
def _(vtt: Vtt, nick: str, x: float, y: float):
    reply = vtt.post_op(vtt.helper.name, vtt.objects.update_of(nick, {"x": x, "y": y}))
    expect_applied(reply)
    vtt.await_echo(reply.seq)


def written_box(vtt: Vtt, nick: str, w: float, h: float) -> JSON:
    """A box as a scenario writes it. A hex's shorter span is written to four decimals (`51.9615`), which [OBJ-19b]'s
    1e-9 ratio check would refuse, so a shorter span that rounds to the regular one is sent exact."""
    if vtt.objects.kind_of(nick) != "hex":
        return {"w": w, "h": h}

    ratio = math.sqrt(3) / 2
    if vtt.objects.object(nick)["props"].get("orientation") == "flat" and round(w * ratio, 4) == h:
        return {"w": w, "h": w * ratio}
    if vtt.objects.object(nick)["props"].get("orientation") == "pointy" and round(h * ratio, 4) == w:
        return {"w": h * ratio, "h": h}
    return {"w": w, "h": h}


def regular_hex_at(obj: JSON, orientation: str, x: float, y: float, size: float) -> bool:
    """Whether `obj` is a regular hex of `orientation` with its box's top-left at `(x, y)`, a client-placed point
    compared at the geometry tolerance, and a tip-to-tip span of `size` ([OBJ-19b])."""
    if obj["kind"] != "hex" or obj["props"].get("orientation") != orientation:
        return False

    tip, across = (obj["w"], obj["h"]) if orientation == "flat" else (obj["h"], obj["w"])
    return approx(obj["x"], x) and approx(obj["y"], y) and approx(tip, size, ECHO_TOLERANCE) and approx(across / tip, math.sqrt(3) / 2, ECHO_TOLERANCE)


@then(rx("{who}'s model contains a {orientation} hex at {at} with size {size}", who=WHO(), orientation=ENUM("orientation", "flat", "pointy"), at=POINT(), size=NUM("size")))
def _(vtt: Vtt, who: str, orientation: str, x: float, y: float, size: float):
    page = vtt.chamber_page(who)

    def contains() -> bool:
        return any(regular_hex_at(obj, orientation, x, y, size) for obj in page.model_objects().values())

    expect_eventually(contains, RECEIVE_SECONDS, f"{who}'s model containing a {orientation} hex at ({x}, {y}) with size {size}")


@when(rx("another member resizes {nick} to {size}", nick=QUOTED("nick"), size=SIZE()))
def _(vtt: Vtt, nick: str, w: float, h: float):
    post_by_another_member(vtt, vtt.objects.update_of(nick, written_box(vtt, nick, w, h)))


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


@when(rx("{who} opens the board", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.open_chamber_page(who)


@given(rx("a board open for {who} containing a note {nick} at {at}{size}{z}{rot}", who=WHO(), nick=QUOTED("nick"), at=POINT(), size=OPT(" sized ", SIZE()), z=OPT(" with z ", INT("z")), rot=OPT(" with rot ", NUM("rot"))))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, w: float | None, h: float | None, z: int | None, rot: float | None):
    vtt.open_chamber_page(who)
    vtt.seed(nick, objs.note(**object_fields(vtt, x, y, w, h, z, rot)))


@given(rx("{who} selected {names}", who=WHO(), names=QUOTED("names")))
@when(rx("{who} selects {names}", who=WHO(), names=QUOTED("names")))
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


@given(rx("the server will reject {who}'s next op with {code}", who=WHO(), code=QUOTED("code")))
def _(vtt: Vtt, who: str, code: str):
    vtt.chamber_page(who).reject_next_op(code)



@then("the op is applied")
def _(vtt: Vtt):
    expect_applied(vtt.reply)


@then(rx("{who} receives {nick} with z {z}", who=WHO(), nick=QUOTED("nick"), z=INT("z")))
def _(vtt: Vtt, who: str, nick: str, z: int):
    vtt.expect_observed(who, nick, lambda o: o.get("z") == z)


@then(rx("the op is rejected with status {status} and code {code}", status=INT("status"), code=QUOTED("code")))
@then(rx("the request is rejected with status {status} and code {code}", status=INT("status"), code=QUOTED("code")))
def _(vtt: Vtt, status: int, code: str):
    expect_rejected(vtt.reply, status, code)


@then(rx("the response status is {status}", status=INT("status")))
def _(vtt: Vtt, status: int):
    assert vtt.reply.status == status, f"status is {vtt.reply.status}: {vtt.reply.text}"


@then("the response issues no session cookie")
@then("the response sets no cookie")
def _(vtt: Vtt):
    assert not vtt.reply.set_cookies, f"the response sets cookies: {vtt.reply.set_cookies}"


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


def expect_new_line_parent(vtt: Vtt, who: str, parent: Callable[[], str]) -> None:
    page = vtt.chamber_page(who)
    line_id = page.new_object_id_of_kind("line")
    page.barrier()

    def parented() -> bool:
        line = page.model_object(line_id)
        return line is not None and (line.get("parent") or "") == parent()

    expect_eventually(parented, RECEIVE_SECONDS, f"the new line with parent {parent()!r} in {who}'s model")


@then(rx("the new line is a child of {parent} in {who}'s model", parent=QUOTED("parent"), who=WHO()))
def _(vtt: Vtt, parent: str, who: str):
    expect_new_line_parent(vtt, who, lambda: vtt.objects.id_of(parent))


@then(rx("the new line is a child of the new room in {who}'s model", who=WHO()))
def _(vtt: Vtt, who: str):
    expect_new_line_parent(vtt, who, lambda: vtt.chamber_page(who).new_object_id_of_kind("room"))


@then(rx("the new line has no parent in {who}'s model", who=WHO()))
def _(vtt: Vtt, who: str):
    expect_new_line_parent(vtt, who, lambda: "")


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
        assert approx(cx, x) and approx(cy, y), f"{who}'s render list has the center of {nick!r} at ({cx}, {cy}), expected ({x}, {y})"
        return True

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


@then(rx("{who} sees a notice saying {text}", who=WHO(), text=QUOTED("text")))
def _(vtt: Vtt, who: str, text: str):
    page = vtt.chamber_page(who)

    def shown() -> bool:
        return any(text.casefold() in message.casefold() for message in page.notice_messages())

    expect_eventually(shown, RECEIVE_SECONDS, f"{who} seeing a notice saying {text!r}; shown: {page.notice_messages()}")


@then(rx("{who} has no notices", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    page.barrier()
    assert page.notices() == [], f"{who} has notices: {page.notices()}"


@given(rx("{who} pressed {key}", who=WHO(), key=ENUM("key", "Enter", "Esc")))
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


@given(rx("{who}'s next upload is held", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.chamber_page(who).hold_next_upload()


@when(rx("{who} drops a {width} by {height} image at {at}", who=WHO(), width=INT("width"), height=INT("height"), at=POINT()))
@given(rx("{who} dropped a {width} by {height} image at {at}", who=WHO(), width=INT("width"), height=INT("height"), at=POINT()))
def _(vtt: Vtt, who: str, width: int, height: int, x: float, y: float):
    page = vtt.chamber_page(who)
    page.drop_image_file(images.png(width, height), "dropped.png", "image/png", (x, y))
    page.settle()


FIT_TOLERANCE = 0.01  # the client computes the fit-within-100 size, which can be fractional


@then(rx("the new image has size {size} in {who}'s model", size=SIZE(), who=WHO()))
def _(vtt: Vtt, w: float, h: float, who: str):
    page = vtt.chamber_page(who)
    image = page.new_object_id()

    def sized() -> bool:
        found = page.model_object(image) or {}
        return approx(found.get("w", float("nan")), w, FIT_TOLERANCE) and approx(found.get("h", float("nan")), h, FIT_TOLERANCE)

    expect_eventually(sized, RECEIVE_SECONDS, f"the new image at {w} by {h} in {who}'s model")


@when(rx("{who} clicks {layer} in the popover", who=WHO(), layer=ENUM("layer", "front", "back")))
def _(vtt: Vtt, who: str, layer: str):
    page = vtt.chamber_page(who)
    if layer == "front":
        page.popover_front()
    else:
        page.popover_back()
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


def freed_line_points(effect: dict) -> list[dict]:
    """A line conversion's ends after the delete, as `points` on the effect ([LINE-4b])."""
    assert "points" in effect, f"the line conversion {effect} carries no points"
    return effect["points"]


def expect_line_conversion(vtt: Vtt, who: str, target: str, nick: str) -> dict:
    """The one effect of `who`'s delete event for `target` that converts the line `nick`."""
    line_id = vtt.objects.id_of(nick)
    event = expect_op_event(vtt, who, "delete", target).data
    effects = [e for e in event.get("effects", []) if e["id"] == line_id]
    assert len(effects) == 1, f"expected one effect on {nick!r}, got {event.get('effects')}"
    return effects[0]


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
    effect = expect_line_conversion(vtt, who, target, nick)
    end = end_of({"props": {"points": freed_line_points(effect)}}, which)
    assert is_free_at(end, dx, dy, TOLERANCE), f"the effect leaves the {which} end of {nick!r} as {end}, expected Free at dx {dx} and dy {dy}"


@when(rx("{who} drags the {which} end of {nick} to {to}", who=WHO(), which=END_WORD, nick=QUOTED("nick"), to=POINT()))
def _(vtt: Vtt, who: str, which: str, nick: str, x: float, y: float):
    vtt.chamber_page(who).drag_line_end(vtt.objects.id_of(nick), which, (x, y), intermediate=DRAG_INTERMEDIATE)  # type: ignore[arg-type]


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


def batch_with_missing_room(vtt: Vtt, nick: str, at: tuple[float, float], other: str, room: str) -> dict:
    first = objs.note(x=at[0], y=at[1])
    first["id"] = vtt.objects.id_of(nick)
    orphan = objs.note(x=0, y=0, parent=vtt.objects.id_of(room))
    orphan["id"] = vtt.objects.id_of(other)
    return objs.batch_op([objs.add_op(first), objs.add_op(orphan)])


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


CURVE_TOLERANCE = 0.5


@then(rx("{who}'s render list draws {nick} as a curve through {points}", who=WHO(), nick=QUOTED("nick"), points=VERTICES("points")))
def _(vtt: Vtt, who: str, nick: str, points: str):
    """Every drawn vertex lies on the centripetal Catmull-Rom curve through the knots ([UI-17]), each bend is a drawn
    vertex, and a Free end is where the drawn path starts or stops; an Attached end's path stops at its outline."""
    page = vtt.chamber_page(who)
    object_id = vtt.objects.id_of(nick)
    knots = parse_points(points)
    curve = curves.spline(knots)

    def drawn() -> bool:
        path = page.render_path(object_id)
        line = page.model_object(object_id)
        assert line is not None, f"{nick!r} is not in {who}'s model"
        strays = [p for p in path if curves.distance_to_path(p, curve) > CURVE_TOLERANCE]
        assert not strays, f"{nick!r} is drawn off the curve through {knots} at {strays[:5]} in {who}'s render list"
        missed = [k for k in knots[1:-1] if min(curves.distance(k, p) for p in path) > CURVE_TOLERANCE]
        assert not missed, f"{nick!r} is not drawn through its bends {missed} in {who}'s render list: {path}"
        ends = line["props"]["points"]
        for end, knot, drawn_end in ((ends[0], knots[0], path[0]), (ends[-1], knots[-1], path[-1])):
            if is_free(end):
                assert curves.distance(knot, drawn_end) <= CURVE_TOLERANCE, f"{nick!r} is drawn to {drawn_end}, expected its Free end at {knot}"
        return True

    expect_eventually(drawn, RECEIVE_SECONDS, f"{nick!r} drawn as a curve through {knots} in {who}'s render list")


@when(rx("{who} adds a line {nick} with decorations {decorations}", who=WHO(), nick=QUOTED("nick"), decorations=QUOTED("decorations")))
def _(vtt: Vtt, who: str, nick: str, decorations: str):
    vtt.add_object(who, nick, objs.line(decorations=decorations_of(decorations)))


@then(rx("{who}'s snapshot has {nick} with decorations {decorations}", who=WHO(), nick=QUOTED("nick"), decorations=QUOTED("decorations")))
def _(vtt: Vtt, who: str, nick: str, decorations: str):
    found = expect_snapshot_object(vtt, who, nick).get("props", {}).get("decorations")
    expected = decorations_of(decorations)
    assert found == expected, f"{who}'s snapshot has {nick!r} with decorations {found!r}, expected {expected!r}"


@then(rx("{who}'s snapshot has {nick} with icon {icon}", who=WHO(), nick=QUOTED("nick"), icon=QUOTED("icon")))
def _(vtt: Vtt, who: str, nick: str, icon: str):
    found = expect_snapshot_object(vtt, who, nick).get("props", {}).get("icon")
    assert found == icon, f"{who}'s snapshot has {nick!r} with icon {found!r}, expected {icon!r}"


QUOTED_DECORATION = Fragment(r'"(?P<decoration>double|crossed)"')


@when(rx("{who} ticks {decoration} in the popover", who=WHO(), decoration=QUOTED_DECORATION))
@given(rx("{who} ticked {decoration} in the popover", who=WHO(), decoration=QUOTED_DECORATION))
def _(vtt: Vtt, who: str, decoration: str):
    page = vtt.chamber_page(who)
    page.set_popover_decoration(decoration, True)
    page.settle()


@when(rx("{who} unticks {decoration} in the popover", who=WHO(), decoration=QUOTED_DECORATION))
def _(vtt: Vtt, who: str, decoration: str):
    page = vtt.chamber_page(who)
    page.set_popover_decoration(decoration, False)
    page.settle()


@then("the visitor's page shows the privacy disclosure folded")
def _(vtt: Vtt):
    page = vtt.chamber_page(VISITOR)
    expect_eventually(page.privacy_label_shown, RECEIVE_SECONDS, "the visitor's page showing the privacy label")
    shown = page.privacy_guarantees()
    assert shown == [], f"the folded privacy disclosure shows {shown}"
