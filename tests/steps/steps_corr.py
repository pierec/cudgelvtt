"""Step definitions: corr."""

from pytest_bdd import given, then, when

from steps import objects as objs
from steps.harness import ECHO_TOLERANCE, TOLERANCE, expect_close
from steps.rx import INT, NUM, OPT, POINT, QUOTED, WHO, rx
from steps.steps_common import expect_op_event, expect_snapshot_object, post_applied
from steps.vtt import Vtt


def corridor_last_point(corridor: dict) -> dict:
    points = corridor["props"]["points"]
    assert points, f"corridor has no points: {corridor}"
    return points[-1]


def expect_wall_reference(vtt: Vtt, point: dict, room: str, side: str, t: float, tolerance: float) -> None:
    assert set(point) == {"room", "side", "t"}, f"the last point is not a bare wall reference: {point}"
    assert point["room"] == vtt.objects.id_of(room), f"the last point references {point['room']!r}, expected {room!r}"
    assert point["side"] == side, f"the last point references side {point['side']!r}, expected {side!r}"
    expect_close(point["t"], t, "t", tolerance)


def without_door(vtt: Vtt, room: str, n: int) -> dict:
    props = vtt.objects.object(room)["props"]
    doors = [door for door in props["doors"] if door["n"] != n]
    assert len(doors) < len(props["doors"]), f"{room!r} has no door {n}"
    return objs.update_op(vtt.objects.id_of(room), {"props": {**props, "doors": doors}})


def expect_free(point: dict, dx: float, dy: float) -> None:
    assert "room" not in point and "dx" in point and "dy" in point, f"the last point is not Free: {point}"
    expect_close(point["dx"], dx, "dx")
    expect_close(point["dy"], dy, "dy")


@when(rx("{who} adds a corridor {nick} with parent {parent}", who=WHO(), nick=QUOTED("nick"), parent=QUOTED("parent")))
def _(vtt: Vtt, who: str, nick: str, parent: str):
    vtt.add_object(who, nick, objs.corridor(parent=vtt.objects.id_of(parent)))


@when(rx("{who} adds a corridor {nick} with an attached middle point", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    hall = vtt.objects.id_of("Hall")
    points = [objs.free_point(0, 0), objs.attached_point(hall, "N", 0.5), objs.free_point(50, 0)]
    vtt.add_object(who, nick, objs.corridor(points=points))


@then(rx("{who}'s snapshot has {nick} with its last point referencing {room} side {side} at t {t}", who=WHO(), nick=QUOTED("nick"), room=QUOTED("room"), side=QUOTED("side"), t=NUM("t")))
def _(vtt: Vtt, who: str, nick: str, room: str, side: str, t: float):
    expect_wall_reference(vtt, corridor_last_point(expect_snapshot_object(vtt, who, nick)), room, side, t, ECHO_TOLERANCE)


@then(rx("{who}'s snapshot has {nick} with a Free last point at dx {dx} and dy {dy}", who=WHO(), nick=QUOTED("nick"), dx=NUM("dx"), dy=NUM("dy")))
def _(vtt: Vtt, who: str, nick: str, dx: float, dy: float):
    expect_free(corridor_last_point(expect_snapshot_object(vtt, who, nick)), dx, dy)


@then(rx("{who}'s delete event for {room} has an effect on {nick} whose last point is Free at dx {dx} and dy {dy}", who=WHO(), room=QUOTED("room"), nick=QUOTED("nick"), dx=NUM("dx"), dy=NUM("dy")))
def _(vtt: Vtt, who: str, room: str, nick: str, dx: float, dy: float):
    corridor_id = vtt.objects.id_of(nick)

    event = expect_op_event(vtt, who, "delete", room).data
    effects = [e for e in event.get("effects", []) if e["id"] == corridor_id]
    assert len(effects) == 1, f"expected one effect on {nick!r}, got {event.get('effects')}"
    expect_free(corridor_last_point({"props": effects[0]["patch"]["props"]}), dx, dy)


@given(rx("a corridor {nick}{anchor} attached to door {n} of {room}", nick=QUOTED("nick"), anchor=OPT(" anchored at ", POINT("ax", "ay")), n=INT("n"), room=QUOTED("room")))
def _(vtt: Vtt, nick: str, ax: float | None, ay: float | None, n: int, room: str):
    x, y = vtt.corridor_anchor if ax is None else (ax, ay)
    points = [objs.free_point(0, 0), objs.door_attachment(vtt.objects.id_of(room), n)]
    vtt.seed(nick, objs.corridor(x=x, y=y, points=points))


@when(rx("{who} removes door {n} of {room}", who=WHO(), n=INT("n"), room=QUOTED("room")))
def _(vtt: Vtt, who: str, n: int, room: str):
    post_applied(vtt, who, without_door(vtt, room, n))


@then(rx("{who}'s update event for {room} has an effect on {nick} whose last point references {wall_room} side {side} at t {t}", who=WHO(), room=QUOTED("room"), nick=QUOTED("nick"), wall_room=QUOTED("wall_room"), side=QUOTED("side"), t=NUM("t")))
def _(vtt: Vtt, who: str, room: str, nick: str, wall_room: str, side: str, t: float):
    corridor_id = vtt.objects.id_of(nick)

    event = expect_op_event(vtt, who, "update", room).data
    effects = [e for e in event.get("effects", []) if e["id"] == corridor_id]
    assert len(effects) == 1, f"expected one effect on {nick!r}, got {event.get('effects')}"
    expect_wall_reference(vtt, corridor_last_point({"props": effects[0]["patch"]["props"]}), wall_room, side, t, TOLERANCE)
