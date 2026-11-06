"""Step definitions: corr."""

from pytest_bdd import then, when

from steps import objects as objs
from steps.harness import ECHO_TOLERANCE, expect_close
from steps.rx import NUM, QUOTED, WHO, rx
from steps.steps_common import expect_op_event, expect_snapshot_object
from steps.vtt import Vtt


def corridor_last_point(corridor: dict) -> dict:
    points = corridor["props"]["points"]
    assert points, f"corridor has no points: {corridor}"
    return points[-1]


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
    point = corridor_last_point(expect_snapshot_object(vtt, who, nick))
    assert set(point) == {"room", "side", "t"}, f"the last point is not a bare reference: {point}"
    assert point["room"] == vtt.objects.id_of(room), f"the last point references {point['room']!r}, expected {room!r}"
    assert point["side"] == side, f"the last point references side {point['side']!r}, expected {side!r}"
    expect_close(point["t"], t, "t", ECHO_TOLERANCE)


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
