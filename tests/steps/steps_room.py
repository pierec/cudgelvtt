"""Step definitions: room."""

from pytest_bdd import given, then, when

from steps import objects as objs
from steps.harness import ECHO_TOLERANCE, expect_close
from steps.rx import ENUM, INT, NUM, POINT, QUOTED, WHO, rx
from steps.steps_common import doors_from, expect_op_event, expect_position, expect_snapshot_object, post_applied, seed_corridor
from steps.vtt import Vtt

ROOM_CORRIDOR = "Corridor"
SHAPE = ENUM("shape", "rect", "ellipse", "triangle", "hex")


def effect_on(event: dict, object_id: str, nick: str) -> dict:
    effects = [e for e in event.get("effects", []) if e["id"] == object_id]
    assert len(effects) == 1, f"expected one effect on {nick!r}, got {event.get('effects')}"
    return effects[0]["patch"]


def corridor_end_world(vtt: Vtt, who: str, room: str) -> tuple[float, float]:
    patch = effect_on(expect_op_event(vtt, who, "delete", room).data, vtt.objects.id_of(ROOM_CORRIDOR), ROOM_CORRIDOR)
    end = patch["props"]["points"][-1]
    assert "dx" in end and "dy" in end, f"the converted endpoint is not Free: {end}"
    ax, ay = vtt.corridor_anchor
    return ax + end["dx"], ay + end["dy"]


@given(rx("a corridor anchor at {at}", at=POINT()))
def _(vtt: Vtt, x: float, y: float):
    vtt.corridor_anchor = (x, y)


@given(rx("a corridor attached to side {side} of {room} at t {t}", side=QUOTED("side"), room=QUOTED("room"), t=NUM("t")))
def _(vtt: Vtt, side: str, room: str, t: float):
    seed_corridor(vtt, ROOM_CORRIDOR, room, side, t, None)


@when(rx("{who} adds a note {nick} at {at} with parent {parent}", who=WHO(), nick=QUOTED("nick"), at=POINT(), parent=QUOTED("parent")))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, parent: str):
    vtt.add_object(who, nick, objs.note(x=x, y=y, parent=vtt.objects.id_of(parent)))


@when(rx("{who} adds a {shape} room {nick} with parent {parent}", who=WHO(), shape=SHAPE, nick=QUOTED("nick"), parent=QUOTED("parent")))
def _(vtt: Vtt, who: str, shape: str, nick: str, parent: str):
    props = {**objs.default_props("room"), "shape": shape}
    vtt.add_object(who, nick, objs.room(props=props, parent=vtt.objects.id_of(parent)))


@when(
    rx(
        "{who} patches {nick} with parent {parent} and {coordinates}",
        who=WHO(),
        nick=QUOTED("nick"),
        parent=QUOTED("parent"),
        coordinates=ENUM("coordinates", "only x", "only y", "neither"),
    )
)
def _(vtt: Vtt, who: str, nick: str, parent: str, coordinates: str):
    patch: dict = {"parent": vtt.objects.id_of(parent)}
    if coordinates == "only x":
        patch["x"] = 3
    elif coordinates == "only y":
        patch["y"] = 4
    vtt.post_op(who, objs.update_op(vtt.objects.id_of(nick), patch))


@when(rx("{who} patches {nick} with parent {parent} at {at}", who=WHO(), nick=QUOTED("nick"), parent=QUOTED("parent"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, parent: str, x: float, y: float):
    post_applied(vtt, who, objs.update_op(vtt.objects.id_of(nick), {"parent": vtt.objects.id_of(parent), "x": x, "y": y}))


@when(rx("{who} changes the shape of {nick} to {shape}", who=WHO(), nick=QUOTED("nick"), shape=QUOTED("shape")))
def _(vtt: Vtt, who: str, nick: str, shape: str):
    props = {**vtt.objects.object(nick)["props"], "shape": shape}
    vtt.post_op(who, objs.update_op(vtt.objects.id_of(nick), {"props": props}))


@when(rx("{who} replaces the doors of {nick} with:", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str, datatable: list[list[str]]):
    props = {**vtt.objects.object(nick)["props"], "doors": doors_from(datatable)}
    vtt.post_op(who, objs.update_op(vtt.objects.id_of(nick), {"props": props}))


@then(rx("{who} receives an update of {nick} with parent {parent} at {at}", who=WHO(), nick=QUOTED("nick"), parent=QUOTED("parent"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, parent: str, x: float, y: float):
    patch = expect_op_event(vtt, who, "update", nick).data["op"]["patch"]
    assert patch.get("parent") == vtt.objects.id_of(parent), f"update patch parent is {patch.get('parent')!r}, expected {parent!r}"
    expect_close(patch["x"], x, "patch x", ECHO_TOLERANCE)
    expect_close(patch["y"], y, "patch y", ECHO_TOLERANCE)


@then(rx("{who}'s snapshot has {nick} at {at} with no parent", who=WHO(), nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float):
    found = expect_snapshot_object(vtt, who, nick)
    assert found["parent"] == "", f"{nick!r} still has parent {found['parent']!r}"
    expect_position(found, x, y, nick, tolerance=0.01)


@then(rx("{who}'s delete event for {room} has an effect on {nick} with parent {parent} at {at}", who=WHO(), room=QUOTED("room"), nick=QUOTED("nick"), parent=QUOTED("parent"), at=POINT()))
def _(vtt: Vtt, who: str, room: str, nick: str, parent: str, x: float, y: float):
    patch = effect_on(expect_op_event(vtt, who, "delete", room).data, vtt.objects.id_of(nick), nick)
    expected_parent = vtt.objects.id_of(parent) if parent else ""
    assert patch.get("parent") == expected_parent, f"effect parent is {patch.get('parent')!r}, expected {parent!r}"
    expect_close(patch["x"], x, "effect x")
    expect_close(patch["y"], y, "effect y")


@then(rx("{who} receives {nick} with {n} doors", who=WHO(), nick=QUOTED("nick"), n=INT("n")))
def _(vtt: Vtt, who: str, nick: str, n: int):
    vtt.expect_observed(who, nick, lambda o: len(o["props"]["doors"]) == n)


@then(rx("{who} receives {nick} with 1 door numbered {n}", who=WHO(), nick=QUOTED("nick"), n=INT("n")))
def _(vtt: Vtt, who: str, nick: str, n: int):
    vtt.expect_observed(who, nick, lambda o: [d["n"] for d in o["props"]["doors"]] == [n])


@then(rx("{who}'s delete event places the endpoint at world {at}", who=WHO(), at=POINT()))
def _(vtt: Vtt, who: str, x: float, y: float):
    world_x, world_y = corridor_end_world(vtt, who, "R")
    expect_close(world_x, x, "endpoint world x")
    expect_close(world_y, y, "endpoint world y")
