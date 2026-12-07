"""Hexes on the wire: valid boxes, parenting and effects."""

from math import sqrt

from pytest_bdd import given, then, when

from steps import objects as objs
from steps.harness import ECHO_TOLERANCE, expect_close, expect_eventually
from steps.rx import ENUM, INT, NUM, OPT, POINT, QUOTED, WHO, rx
from steps.steps_common import DECOR, RECEIVE_SECONDS, Decor, expect_op_event, expect_snapshot_object
from steps.vtt import JSON, Vtt

ORIENTATION = ENUM("orientation", "flat", "pointy")
PARENT = OPT(" inside ", QUOTED("parent"))
HEX_SPEC = "a {orientation} hex {nick} at {at} with size {size}{z}{parent}{decor}"
BOX_SHORT_RATIO = sqrt(3) / 2


def hex_object(orientation: str, x: float, y: float, size: float, **fields: object) -> JSON:
    short = size * BOX_SHORT_RATIO
    w, h = (size, short) if orientation == "flat" else (short, size)
    return {
        "kind": "hex", "parent": "", "rot": 0, "x": x, "y": y, "w": w, "h": h, "z": 7,
        "props": {"orientation": orientation, "label": "", "color": "#d9d2c3"}, **fields,
    }


HEX_FIELDS = dict(orientation=ORIENTATION, nick=QUOTED("nick"), at=POINT(), size=NUM("size"), z=OPT(" and z ", INT("z")), parent=PARENT, decor=DECOR)


def described_hex(vtt: Vtt, orientation: str, x: float, y: float, size: float, z: int | None, parent: str | None, decor: Decor) -> JSON:
    obj = hex_object(orientation, x, y, size, parent=vtt.objects.id_of(parent) if parent else "")
    if z is not None:
        obj["z"] = z
    obj["props"].update(decor.props())
    return obj


@given(rx(HEX_SPEC, **HEX_FIELDS))
def _(vtt: Vtt, nick: str, orientation: str, x: float, y: float, size: float, z: int | None, parent: str | None, decor: Decor) -> None:
    vtt.seed(nick, described_hex(vtt, orientation, x, y, size, z, parent, decor))


@when(rx("{who} adds " + HEX_SPEC, who=WHO(), **HEX_FIELDS))
def _(vtt: Vtt, who: str, nick: str, orientation: str, x: float, y: float, size: float, z: int | None, parent: str | None, decor: Decor) -> None:
    vtt.add_object(who, nick, described_hex(vtt, orientation, x, y, size, z, parent, decor))


def expect_object_as_sent(found: JSON, expected: JSON, what: str) -> None:
    for key, value in expected.items():
        assert key in found, f"{what} lacks {key}: {found}"
        if key in ("x", "y", "w", "h"):
            expect_close(found[key], value, f"{what} {key}", ECHO_TOLERANCE)
        else:
            assert found[key] == value, f"{what} has {key}={found[key]!r}, expected {value!r}"


@then(rx("{who} receives {nick} as added", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str) -> None:
    expected = vtt.objects.object(nick)

    def found_add() -> JSON | None:
        for event in vtt.member(who).stream.events_named("op", since_mark=True):
            op = event.data["op"]
            if op["type"] == "add" and op["object"]["id"] == expected["id"]:
                return op["object"]
        return None

    found = expect_eventually(found_add, RECEIVE_SECONDS, f"{who} receiving the add of {nick!r}")
    expect_object_as_sent(found, expected, f"{nick!r} in {who}'s add event")


@then(rx("{who}'s snapshot preserves {nick} as last edited", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str) -> None:
    expect_object_as_sent(expect_snapshot_object(vtt, who, nick), vtt.objects.object(nick), f"{nick!r} in {who}'s snapshot")


MALFORMED = ENUM("change", "add with a non-regular box", "add with nonzero rotation", "add without an orientation", "add with unknown orientation", "update to a non-regular box")


@when(rx("{who} sends a hex {change} for {nick}", who=WHO(), change=MALFORMED, nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, change: str, nick: str) -> None:
    obj = hex_object("flat", 100, 100, 40)
    if change == "update to a non-regular box":
        vtt.seed(nick, obj)
        vtt.post_op(who, vtt.objects.update_of(nick, {"w": 31}))
        return
    if change == "add with a non-regular box":
        obj["w"] = 31
    elif change == "add with nonzero rotation":
        obj["rot"] = 30
    elif change == "add without an orientation":
        del obj["props"]["orientation"]
    else:
        obj["props"]["orientation"] = "sideways"
    vtt.add_object(who, nick, obj)


@then(rx("{who}'s snapshot shows no change from the refused hex op", who=WHO()))
def _(vtt: Vtt, who: str) -> None:
    snapshot = vtt.member(who).snapshot
    assert snapshot["seq"] == vtt.latest_seq(), f"the refused edit advanced the snapshot: {snapshot}"
    for nick, expected in vtt.objects.known.items():
        expect_object_as_sent(expect_snapshot_object(vtt, who, nick), expected, f"{nick!r} after the refusal")


def peer_container(kind: str, x: float, y: float, size: float, parent: str = "") -> JSON:
    if kind == "room":
        return objs.room(x=x, y=y, w=size, h=size, parent=parent)
    return hex_object("flat", x, y, size, parent=parent)


PEER_KIND = ENUM("kind", "room", "hex")


@given(rx("a {kind} {nick} at {at} with size {size} for a parent test", kind=PEER_KIND, nick=QUOTED("nick"), at=POINT(), size=NUM("size")))
def _(vtt: Vtt, kind: str, nick: str, x: float, y: float, size: float) -> None:
    vtt.seed(nick, peer_container(kind, x, y, size))


@when(rx("{who} {action} a {kind} {nick} under {parent} for a parent test", who=WHO(), action=ENUM("action", "adds", "reparents"), kind=PEER_KIND, nick=QUOTED("nick"), parent=QUOTED("parent")))
def _(vtt: Vtt, who: str, action: str, kind: str, nick: str, parent: str) -> None:
    parent_id = vtt.objects.id_of(parent)
    if action == "reparents":
        vtt.seed(nick, peer_container(kind, 100, 100, 40))
        vtt.post_op(who, vtt.objects.update_of(nick, {"parent": parent_id, "x": 10, "y": 10}))
    else:
        vtt.add_object(who, nick, peer_container(kind, 10, 10, 40, parent_id))


@then(rx("{who}'s delete event for {target} lists only {first} and {second} as deleted children", who=WHO(), target=QUOTED("target"), first=QUOTED("first"), second=QUOTED("second")))
def _(vtt: Vtt, who: str, target: str, first: str, second: str) -> None:
    deleted = expect_op_event(vtt, who, "delete", target).data["deleted"]
    assert sorted(deleted) == sorted([vtt.objects.id_of(first), vtt.objects.id_of(second)]), f"unexpected deleted children: {deleted}"
