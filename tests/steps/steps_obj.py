"""Step definitions: obj."""

from collections.abc import Callable

from pytest_bdd import given, then, when

from steps import objects as objs
from steps.harness import ECHO_TOLERANCE, approx, expect_eventually
from steps.rx import ENUM, NUM, OPT, POINT, QUOTED, SIZE, VERTICES, WHO, parse_points, rx
from steps.steps_common import VALID_KINDS, batch_with_missing_room, decorations_of, expect_applied, expect_fields, expect_rejected, label_offset_of, op_events_since_mark, points_match, valid_object_of
from steps.vtt import JSON, PostedOp, Vtt

RECEIVE_SECONDS = 5.0
KIND = ENUM("kind", *VALID_KINDS)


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


@then(rx("{who}'s snapshot meta has fields {fields}", who=WHO(), fields=QUOTED("fields")))
def _(vtt: Vtt, who: str, fields: str):
    expect_fields(vtt.member(who).snapshot["meta"], fields, f"{who}'s snapshot meta")


@when(rx("{who} adds a note {nick} at {at} without parent or rot", who=WHO(), nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    vtt.add_object(who, nick, objs.note(x=x, y=y, omit=("parent", "rot")))


@then(rx("{who} receives {nick} with parent {parent} at rot {rot}", who=WHO(), nick=QUOTED("nick"), parent=QUOTED("parent"), rot=NUM("rot")))
def _(vtt: Vtt, who: str, nick: str, parent: str, rot: float):
    vtt.expect_observed(who, nick, lambda o: o.get("parent") == parent and approx(o.get("rot", float("nan")), rot, ECHO_TOLERANCE))


@when(rx("{who} adds a note {nick} at {at} without a z", who=WHO(), nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    vtt.add_object(who, nick, objs.note(x=x, y=y, omit=("z",)))


@given(
    rx(
        "{who} sent a rejected batch adding a note {nick} at {at} and a note {other} inside the missing room {room}",
        who=WHO(),
        nick=QUOTED("nick"),
        at=POINT(),
        other=QUOTED("other"),
        room=QUOTED("room"),
    )
)
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, other: str, room: str):
    expect_rejected(vtt.post_op(who, batch_with_missing_room(vtt, nick, (x, y), other, room)), 422, "parent_not_container")


@when(rx("{who} adds a {kind} {nick} with rot {rot}", who=WHO(), kind=KIND, nick=QUOTED("nick"), rot=NUM("rot")))
def _(vtt: Vtt, who: str, kind: str, nick: str, rot: float):
    vtt.add_object(who, nick, valid_object_of(vtt, who, kind, rot=rot))


@then(rx("{who} receives {nick} with rot {rot}", who=WHO(), nick=QUOTED("nick"), rot=NUM("rot")))
def _(vtt: Vtt, who: str, nick: str, rot: float):
    vtt.expect_observed(who, nick, lambda o: approx(o.get("rot", float("nan")), rot, ECHO_TOLERANCE))


@when(
    rx(
        "{who} adds a valid {kind} {nick}{offset}{parent}",
        who=WHO(),
        kind=KIND,
        nick=QUOTED("nick"),
        offset=OPT(" with label offset ", POINT("dx", "dy")),
        parent=OPT(" with parent ", QUOTED("parent")),
    )
)
def _(vtt: Vtt, who: str, kind: str, nick: str, dx: float | None, dy: float | None, parent: str | None):
    fields: dict = {} if dx is None else {"label_at": objs.label_at(dx, dy)}
    if parent is not None:
        fields["parent"] = vtt.objects.id_of(parent)
    vtt.add_object(who, nick, valid_object_of(vtt, who, kind, **fields))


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


@then(rx("{who} receives an update of {nick} to {size}", who=WHO(), nick=QUOTED("nick"), size=SIZE()))
def _(vtt: Vtt, who: str, nick: str, w: float, h: float):
    def resized() -> bool:
        patches = [e.data["op"]["patch"] for e in op_events_since_mark(vtt, who, "update", nick)]
        return any("w" in p and "h" in p and approx(p["w"], w, ECHO_TOLERANCE) and approx(p["h"], h, ECHO_TOLERANCE) for p in patches)

    expect_eventually(resized, RECEIVE_SECONDS, f"{who} receiving an update of {nick!r} to {w} by {h}")


def add_object_through_browser_session(vtt: Vtt, who: str, nick: str, obj: JSON) -> None:
    obj["id"] = vtt.objects.id_of(nick)
    op = objs.add_op(obj)
    reply = vtt.chamber_page(who).post_op(op)
    vtt.note_reply(reply)
    vtt.op_replies.append(reply)
    vtt.posted_ops.append(PostedOp(who, op, reply))
    expect_applied(reply)
    vtt.objects.note_op(op)


@when(rx("{who} adds an image {nick} at {at} sized {size} referencing that upload", who=WHO(), nick=QUOTED("nick"), at=POINT(), size=SIZE()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, w: float, h: float):
    assert vtt.last_upload is not None, "no upload has been made"
    uploaded = vtt.last_upload["reply"].json
    image = objs.image(file=uploaded["file"], natural_w=uploaded["natural_w"], natural_h=uploaded["natural_h"], x=x, y=y, w=w, h=h)
    member = vtt.members.get(who)
    if who in vtt.chamber_pages and (member is None or member.chamber != vtt.current_chamber):
        add_object_through_browser_session(vtt, who, nick, image)
        return
    author = who if vtt.member(who).chamber is not None else vtt.helper.name
    vtt.add_object(author, nick, image)


@when(rx("{who} adds an image {nick} referencing that upload", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    assert vtt.last_upload is not None, "no upload has been made"
    uploaded = vtt.last_upload["reply"].json
    vtt.add_object(who, nick, objs.image(file=uploaded["file"], natural_w=uploaded["natural_w"], natural_h=uploaded["natural_h"]))


@when(rx("{who} adds an image {nick} referencing that upload without a label", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    assert vtt.last_upload is not None, "no upload has been made"
    uploaded = vtt.last_upload["reply"].json
    image = objs.image(file=uploaded["file"], natural_w=uploaded["natural_w"], natural_h=uploaded["natural_h"])
    image["props"].pop("label", None)
    vtt.add_object(who, nick, image)


@when(rx("{who} adds a note {nick} without wrap", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    note = objs.note()
    note["props"].pop("wrap")
    vtt.add_object(who, nick, note)


@then(rx("{who} receives {nick} with label offset {offset}", who=WHO(), nick=QUOTED("nick"), offset=POINT("dx", "dy")))
def _(vtt: Vtt, who: str, nick: str, dx: float, dy: float):
    def offset_by(obj: JSON) -> bool:
        found = label_offset_of(obj)
        return found is not None and approx(found["dx"], dx, ECHO_TOLERANCE) and approx(found["dy"], dy, ECHO_TOLERANCE)

    vtt.expect_observed(who, nick, offset_by)


@then(rx("{nick} has points {points}", nick=QUOTED("nick"), points=VERTICES("points")))
def _(vtt: Vtt, nick: str, points: str):
    expected = parse_points(points)
    expect_every_member_sees(vtt, nick, lambda obj: points_match(obj.get("props", {}).get("points"), expected, ECHO_TOLERANCE))


@when(rx("{who} adds a line {nick} with weight {weight} and dash {dash}", who=WHO(), nick=QUOTED("nick"), weight=QUOTED("weight"), dash=QUOTED("dash")))
def _(vtt: Vtt, who: str, nick: str, weight: str, dash: str):
    vtt.add_object(who, nick, objs.line(weight=weight, dash=dash))


@then(rx("{who} receives {nick} with weight {weight} and dash {dash}", who=WHO(), nick=QUOTED("nick"), weight=QUOTED("weight"), dash=QUOTED("dash")))
def _(vtt: Vtt, who: str, nick: str, weight: str, dash: str):
    vtt.expect_observed(who, nick, lambda line: line.get("props", {}).get("weight") == weight and line.get("props", {}).get("dash") == dash)


def bends_match(line: JSON, expected: list[tuple[float, float]]) -> bool:
    """Whether a line's bends lie at the world `expected` points, in order."""
    bends = line.get("props", {}).get("bends")
    return (
        isinstance(bends, list)
        and len(bends) == len(expected)
        and all(approx(line["x"] + b["dx"], x, ECHO_TOLERANCE) and approx(line["y"] + b["dy"], y, ECHO_TOLERANCE) for b, (x, y) in zip(bends, expected))
    )


@then(rx("{who} receives {nick} with bends at {points}", who=WHO(), nick=QUOTED("nick"), points=VERTICES("points")))
def _(vtt: Vtt, who: str, nick: str, points: str):
    expected = parse_points(points)
    vtt.expect_observed(who, nick, lambda line: bends_match(line, expected))


@then(rx("{who} receives {nick} without bends", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    found = vtt.expect_observed(who, nick, lambda line: isinstance(line.get("props"), dict))
    assert "bends" not in found["props"], f"{nick} carries bends {found['props']['bends']!r}, expected none sent"


@when(rx("{who} adds a line {nick} with an empty decorations list", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    vtt.add_object(who, nick, objs.line(decorations=[]))


@then(rx("{who} receives {nick} with decorations {decorations}", who=WHO(), nick=QUOTED("nick"), decorations=QUOTED("decorations")))
def _(vtt: Vtt, who: str, nick: str, decorations: str):
    expected = decorations_of(decorations)
    vtt.expect_observed(who, nick, lambda line: line.get("props", {}).get("decorations") == expected)


@then(rx("{who} receives {nick} with icon {icon}", who=WHO(), nick=QUOTED("nick"), icon=QUOTED("icon")))
def _(vtt: Vtt, who: str, nick: str, icon: str):
    vtt.expect_observed(who, nick, lambda poi: poi.get("props", {}).get("icon") == icon)
