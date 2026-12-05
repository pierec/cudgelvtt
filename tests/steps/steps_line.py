"""Step definitions: line."""

from typing import Any

import pytest
from pytest_bdd import given, then, when

from steps import curves
from steps.harness import ECHO_TOLERANCE, TOLERANCE, approx, expect_eventually
from steps.rx import NUM, POINT, QUOTED, WHO, rx
from steps.steps_common import END_WORD, DRAG_INTERMEDIATE, RECEIVE_SECONDS, expect_line_conversion, expect_snapshot_object, is_free, model_of
from steps.vtt import Vtt

RIGHT_ANGLE_TOLERANCE = 2.0
RAIL_SPREAD = 0.2


@when(rx("{who} drags the {which} end of {nick} to {to}", who=WHO(), which=END_WORD, nick=QUOTED("nick"), to=POINT()))
def _(vtt: Vtt, who: str, which: str, nick: str, x: float, y: float):
    vtt.chamber_page(who).drag_line_end(vtt.objects.id_of(nick), which, (x, y), intermediate=DRAG_INTERMEDIATE)  # type: ignore[arg-type]


@then(rx("{who}'s delete event for {target} has an effect on {nick} carrying only its ends", who=WHO(), target=QUOTED("target"), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, target: str, nick: str):
    effect = expect_line_conversion(vtt, who, target, nick)
    assert set(effect) == {"id", "points"}, f"the effect on {nick!r} carries {sorted(effect)}, expected only id and points"
    points = effect["points"]
    ends = isinstance(points, list) and len(points) == 2 and all(is_free(end) or set(end) == {"object"} for end in points)
    assert ends, f"the effect gives {nick!r} the ends {points!r}, expected two ends, each Free or Attached"


@then(rx("{who}'s snapshot has {nick} with a bend at dx {dx} and dy {dy}", who=WHO(), nick=QUOTED("nick"), dx=NUM("dx"), dy=NUM("dy")))
def _(vtt: Vtt, who: str, nick: str, dx: float, dy: float):
    bends = expect_snapshot_object(vtt, who, nick).get("props", {}).get("bends")
    assert isinstance(bends, list) and len(bends) == 1, f"{who}'s snapshot has {nick!r} with bends {bends!r}, expected one bend"
    bend = bends[0]
    assert {"dx", "dy"} <= set(bend) and approx(bend["dx"], dx, ECHO_TOLERANCE) and approx(bend["dy"], dy, ECHO_TOLERANCE), f"{who}'s snapshot has the bend of {nick!r} at {bend}, expected dx {dx} and dy {dy}"


@then(rx("{nick} is labelled {label} in {who}'s model", nick=QUOTED("nick"), label=QUOTED("label"), who=WHO()))
def _(vtt: Vtt, nick: str, label: str, who: str):
    vtt.chamber_page(who).barrier()
    expect_eventually(lambda: model_of(vtt, who, nick).get("props", {}).get("label") == label, RECEIVE_SECONDS, f"{nick!r} labelled {label!r} in {who}'s model")


@then(rx("{who} receives {nick} at {at} inside {parent}", who=WHO(), nick=QUOTED("nick"), at=POINT(), parent=QUOTED("parent")))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, parent: str):
    room = vtt.objects.id_of(parent)
    vtt.expect_observed(who, nick, lambda o: o.get("parent") == room and approx(o["x"], x, ECHO_TOLERANCE) and approx(o["y"], y, ECHO_TOLERANCE))


def _points(vertices: list[dict]) -> list[curves.Point]:
    return [(float(vertex["x"]), float(vertex["y"])) for vertex in vertices]


def drawn_line(vtt: Vtt, who: str, nick: str) -> dict[str, Any]:
    """The render-list entry of `nick`, a line with a drawn `path`."""
    entry = vtt.chamber_page(who).render_entry(vtt.objects.id_of(nick))
    assert entry.get("kind") == "line" and "path" in entry, f"{nick!r} is not a drawn line in {who}'s render list: {entry}"
    return entry


def rail_distance(entry: dict[str, Any], nick: str) -> float:
    """The world distance of the rails from the path, after checking there are two, one wholly on each side, each
    vertex at one distance from the path within RAIL_SPREAD of it ([LINE-8])."""
    rails = entry.get("rails")
    assert isinstance(rails, list) and len(rails) == 2, f"{nick!r} is drawn with rails {rails!r}, expected two"
    path = _points(entry["path"])
    measured = [[curves.side_of_path(vertex, path) for vertex in _points(rail)] for rail in rails]
    sides = [{side for _, side in rail} for rail in measured]
    assert all(len(found) == 1 and 0 not in found for found in sides) and sides[0] != sides[1], f"{nick!r} has rails on sides {sides}, expected one wholly on each side of its path"
    gaps = [gap for rail in measured for gap, _ in rail]
    mean = sum(gaps) / len(gaps)
    assert mean > TOLERANCE and all(abs(gap - mean) <= RAIL_SPREAD * mean for gap in gaps), f"{nick!r} has rails from {min(gaps)} to {max(gaps)} world units from its path, expected one distance"
    return mean


@then(rx("{who}'s render list draws {nick} as two rails, one on each side of its path", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    expect_eventually(lambda: rail_distance(drawn_line(vtt, who, nick), nick) > 0, RECEIVE_SECONDS, f"{nick!r} drawn as two rails in {who}'s render list")


@then(rx("{who}'s render list draws {nick} without rails or ticks", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    vtt.chamber_page(who).barrier()
    entry = drawn_line(vtt, who, nick)
    assert not entry.get("rails") and not entry.get("ticks"), f"{nick!r} is drawn with rails {entry.get('rails')!r} and ticks {entry.get('ticks')!r}, expected neither"


@pytest.fixture
def noted_rails() -> dict[str, Any]:
    return {}


@given(rx("{who} noted the on-screen distance of the rails of {nick} from its path", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, noted_rails: dict[str, Any], who: str, nick: str):
    page = vtt.chamber_page(who)
    world = expect_eventually(lambda: rail_distance(drawn_line(vtt, who, nick), nick), RECEIVE_SECONDS, f"{nick!r} drawn as two rails in {who}'s render list")
    noted_rails.update(who=who, zoom=page.view()["zoom"], screen=world * page.pixels_per_unit())


@then(rx("the rails of {nick} lie the noted on-screen distance from its path", nick=QUOTED("nick")))
def _(vtt: Vtt, noted_rails: dict[str, Any], nick: str):
    who = str(noted_rails["who"])
    page = vtt.chamber_page(who)

    def kept() -> bool:
        zoom = page.view()["zoom"]
        assert not approx(zoom, noted_rails["zoom"], 1e-6), f"{who}'s zoom is still {zoom}"
        screen = rail_distance(drawn_line(vtt, who, nick), nick) * page.pixels_per_unit()
        assert approx(screen, noted_rails["screen"], 0.05), f"the rails of {nick!r} lie {screen} screen pixels from its path at zoom {zoom}, expected {noted_rails['screen']}"
        return True

    expect_eventually(kept, RECEIVE_SECONDS, f"the rails of {nick!r} keeping their on-screen distance")


def tick_crossings(entry: dict[str, Any], nick: str) -> list[float]:
    """Where along the path each tick crosses it, after checking there are two, each crossing at right angles ([LINE-9])."""
    ticks = entry.get("ticks")
    assert isinstance(ticks, list) and len(ticks) == 2, f"{nick!r} is drawn with ticks {ticks!r}, expected two"
    path = _points(entry["path"])
    found: list[float] = []
    for tick in ticks:
        start, end = _points(tick)
        crossed = curves.crossing(start, end, path)
        assert crossed is not None, f"the tick {tick} of {nick!r} does not cross its drawn path"
        at, angle = crossed
        assert abs(angle - 90.0) <= RIGHT_ANGLE_TOLERANCE, f"the tick {tick} of {nick!r} crosses its path at {angle:.1f} degrees, expected a right angle"
        found.append(at)
    return found


@then(rx("{who}'s render list crosses {nick} with two ticks at right angles to its path", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    expect_eventually(lambda: len(tick_crossings(drawn_line(vtt, who, nick), nick)) == 2, RECEIVE_SECONDS, f"{nick!r} crossed by two ticks in {who}'s render list")


@then(rx("each tick of {nick} crosses its path nearer an end than its middle", nick=QUOTED("nick")))
def _(vtt: Vtt, nick: str):
    who = next(iter(vtt.chamber_pages))

    def placed() -> bool:
        entry = drawn_line(vtt, who, nick)
        first, last = tick_crossings(entry, nick)
        total = curves.length(_points(entry["path"]))
        assert first < total / 4, f"the first tick of {nick!r} crosses its path {first} along {total}, expected nearer its first end than its middle"
        assert last > 3 * total / 4, f"the last tick of {nick!r} crosses its path {last} along {total}, expected nearer its last end than its middle"
        return True

    expect_eventually(placed, RECEIVE_SECONDS, f"the ticks of {nick!r} near its ends")
