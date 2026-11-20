"""Step definitions: line."""

from pytest_bdd import then, when

from steps.harness import ECHO_TOLERANCE, TOLERANCE, approx
from steps.rx import NUM, POINT, QUOTED, WHO, rx
from steps.steps_common import END_WORD, DRAG_INTERMEDIATE, expect_op_event
from steps.vtt import Vtt


@when(rx("{who} drags the {which} end of {nick} to {to}", who=WHO(), which=END_WORD, nick=QUOTED("nick"), to=POINT()))
def _(vtt: Vtt, who: str, which: str, nick: str, x: float, y: float):
    vtt.chamber_page(who).drag_line_end(vtt.objects.id_of(nick), which, (x, y), intermediate=DRAG_INTERMEDIATE)  # type: ignore[arg-type]


@then(rx("{who}'s delete event for {target} has an effect on {nick} whose bends are at dx {dx} and dy {dy}", who=WHO(), target=QUOTED("target"), nick=QUOTED("nick"), dx=NUM("dx"), dy=NUM("dy")))
def _(vtt: Vtt, who: str, target: str, nick: str, dx: float, dy: float):
    line_id = vtt.objects.id_of(nick)
    event = expect_op_event(vtt, who, "delete", target).data
    effects = [e for e in event.get("effects", []) if e["id"] == line_id]
    assert len(effects) == 1, f"expected one effect on {nick!r}, got {event.get('effects')}"
    bends = effects[0]["patch"]["props"].get("bends")
    assert isinstance(bends, list) and len(bends) == 1, f"the effect leaves {nick!r} with bends {bends!r}, expected one bend"
    assert {"dx", "dy"} <= set(bends[0]) and approx(bends[0]["dx"], dx, TOLERANCE) and approx(bends[0]["dy"], dy, TOLERANCE), f"the effect leaves the bend of {nick!r} at {bends[0]}, expected dx {dx} and dy {dy}"


@then(rx("{who} receives {nick} at {at} inside {parent}", who=WHO(), nick=QUOTED("nick"), at=POINT(), parent=QUOTED("parent")))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, parent: str):
    room = vtt.objects.id_of(parent)
    vtt.expect_observed(who, nick, lambda o: o.get("parent") == room and approx(o["x"], x, ECHO_TOLERANCE) and approx(o["y"], y, ECHO_TOLERANCE))
