"""Step definitions: room."""

from pytest_bdd import then, when

from steps import objects as objs
from steps.harness import ECHO_TOLERANCE, expect_close
from steps.rx import ENUM, POINT, QUOTED, WHO, rx
from steps.steps_common import SHAPE, expect_op_event, expect_position, expect_snapshot_object
from steps.vtt import Vtt


def effect_on(event: dict, object_id: str, nick: str) -> dict:
    effects = [e for e in event.get("effects", []) if e["id"] == object_id]
    assert len(effects) == 1, f"expected one effect on {nick!r}, got {event.get('effects')}"
    return effects[0]["patch"]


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
    vtt.post_op(who, vtt.objects.update_of(nick, patch))


@when(rx("{who} patches {nick} with parent {parent} at {at}", who=WHO(), nick=QUOTED("nick"), parent=QUOTED("parent"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, parent: str, x: float, y: float):
    vtt.post_op(who, vtt.objects.update_of(nick, {"parent": vtt.objects.id_of(parent), "x": x, "y": y}))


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


@then(rx("{who}'s delete event for {room} has {nick} in deleted", who=WHO(), room=QUOTED("room"), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, room: str, nick: str):
    deleted = expect_op_event(vtt, who, "delete", room).data.get("deleted", [])
    assert vtt.objects.id_of(nick) in deleted, f"{nick!r} is not in {who}'s delete event's deleted ids: {deleted}"
