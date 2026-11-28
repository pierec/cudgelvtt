"""Step definitions: frame, the server rules."""

from pytest_bdd import then

from steps.harness import TOLERANCE, expect_close
from steps.rx import POINT, QUOTED, WHO, rx
from steps.steps_common import expect_op_event
from steps.vtt import Vtt


@then(rx("{who}'s delete event for {target} has an effect releasing {nick} to the world at {at}", who=WHO(), target=QUOTED("target"), nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, who: str, target: str, nick: str, x: float, y: float):
    event = expect_op_event(vtt, who, "delete", target).data
    released = [effect for effect in event.get("effects", []) if effect["id"] == vtt.objects.id_of(nick)]
    assert len(released) == 1, f"{who}'s delete event for {target!r} carries no single effect on {nick!r}: {event.get('effects')}"
    patch = released[0]["patch"]
    assert set(patch) == {"parent", "x", "y"}, f"the effect on {nick!r} patches {sorted(patch)}, expected parent, x and y"
    assert patch["parent"] == "", f"the effect on {nick!r} gives it parent {patch['parent']!r}, expected the world"
    expect_close(patch["x"], x, f"{nick} x", TOLERANCE)
    expect_close(patch["y"], y, f"{nick} y", TOLERANCE)
