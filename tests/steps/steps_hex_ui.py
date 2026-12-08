"""Member actions and geometric assertions for hexes."""

from pytest_bdd import given, then, when

from steps.chamber import Point
from steps.harness import approx, expect_close, expect_eventually
from steps.rx import ENUM, INT, NUM, OPT, POINT, QUOTED, WHO, rx
from steps.steps_common import RECEIVE_SECONDS, expect_applied
from steps.vtt import Vtt


@given(rx("{who} set the hex tool to {orientation}", who=WHO(), orientation=ENUM("orientation", "flat-top", "pointy-top")))
def _(vtt: Vtt, who: str, orientation: str) -> None:
    page = vtt.chamber_page(who)
    page.pick_popover_option("orientation", orientation)
    page.settle()


@when(rx("{who} stamps {nick} at {at}{shift}", who=WHO(), nick=QUOTED("nick"), at=POINT(), shift=OPT(" holding ", ENUM("shift", "Shift"))))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, shift: str | None) -> None:
    page = vtt.chamber_page(who)
    before = {op["object"]["id"] for op in page.sent_object_ops(since_mark=False) if op["type"] == "add"}
    page.click_with_tool("hex", (x, y), shift=bool(shift))

    def new_hex_id() -> str | None:
        return next((op["object"]["id"] for op in page.sent_object_ops(since_mark=False)
                     if op["type"] == "add" and op["object"]["kind"] == "hex" and op["object"]["id"] not in before), None)

    object_id = expect_eventually(new_hex_id, RECEIVE_SECONDS, f"{who} stamping a new hex")
    vtt.objects.adopt(nick, object_id)


@then(rx("{who}'s hex options show {orientation} at size {size} with fill {fill}", who=WHO(), orientation=QUOTED("orientation"), size=QUOTED("size"), fill=QUOTED("fill")))
def _(vtt: Vtt, who: str, orientation: str, size: str, fill: str) -> None:
    page = vtt.chamber_page(who)
    assert page.popover_option_label("orientation") == orientation
    assert page.popover_value("size") == size
    assert page.popover_value("color") == fill


def same_point(a: Point, b: Point) -> bool:
    return approx(a[0], b[0]) and approx(a[1], b[1])


@then(rx("{who}'s {first} and {second} share exactly one full hex edge", who=WHO(), first=QUOTED("first"), second=QUOTED("second")))
def _(vtt: Vtt, who: str, first: str, second: str) -> None:
    page = vtt.chamber_page(who)
    one = page.render_outline(vtt.objects.id_of(first))
    two = page.render_outline(vtt.objects.id_of(second))
    assert one and len(one) == 6 and two and len(two) == 6, f"expected two six-vertex outlines, got {one} and {two}"
    pairs = list(zip(one, one[1:] + one[:1]))
    other = list(zip(two, two[1:] + two[:1]))
    shared = [(a, b) for a, b in pairs if any(same_point(a, d) and same_point(b, c) for c, d in other)]
    assert len(shared) == 1, f"expected one full shared edge, got {shared} from {one} and {two}"


@then(rx("{who} sees the {orientation} hex guide of size {size}", who=WHO(), orientation=ENUM("orientation", "flat", "pointy"), size=NUM("size")))
def _(vtt: Vtt, who: str, orientation: str, size: float) -> None:
    page = vtt.chamber_page(who)
    expected = {"kind": "hex", "orientation": orientation, "size": size}
    expect_eventually(lambda: (guide := page.grid()) is not None and guide.get("kind") == "hex"
                      and guide.get("orientation") == orientation and isinstance(guide.get("size"), (int, float))
                      and approx(guide["size"], size), RECEIVE_SECONDS, f"{who}'s guide becoming {expected}")


@then(rx("{who} sees the square guide of period {period}", who=WHO(), period=NUM("period")))
def _(vtt: Vtt, who: str, period: float) -> None:
    page = vtt.chamber_page(who)
    expected = {"kind": "square", "period": period}
    expect_eventually(lambda: page.grid() == expected, RECEIVE_SECONDS, f"{who}'s guide becoming {expected}")


@when(rx("{who} holds {nick} at a drag offset of {offset} without releasing", who=WHO(), nick=QUOTED("nick"), offset=POINT("dx", "dy")))
def _(vtt: Vtt, who: str, nick: str, dx: float, dy: float) -> None:
    page = vtt.chamber_page(who)
    object_id = vtt.objects.id_of(nick)
    x, y = page.render_center(object_id)
    page.drag_object(object_id, center_to=(x + dx, y + dy), intermediate=4, hold=True)


@then(rx("{who}'s drawn path of {nick} ends at {at}", who=WHO(), nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float) -> None:
    page = vtt.chamber_page(who)
    path = page.render_path(vtt.objects.id_of(nick))
    assert path and same_point(path[-1], (x, y)), f"{nick!r} ends at {path[-1:]}, expected ({x}, {y})"


@when(rx("{who} reparents {nick} to the world at the same world anchor through their board", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str) -> None:
    page = vtt.chamber_page(who)
    object_id = vtt.objects.id_of(nick)
    object_ = page.model_object(object_id)
    assert object_ is not None, f"{nick!r} is not in {who}'s model before the reparent"
    x, y = page.world_anchor(object_)
    reply = page.post_op(vtt.objects.update_of(nick, {"parent": "", "x": x, "y": y}))
    expect_applied(reply)
    assert reply.seq is not None
    vtt.chamber_page("Alice").await_seq(reply.seq)


@then(rx("{who} has received the world reparent of {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str) -> None:
    object_ = vtt.chamber_page(who).model_object(vtt.objects.id_of(nick))
    assert object_ is not None, f"{nick!r} is not in {who}'s model after the reparent"
    assert object_.get("parent") == "", f"{who}'s model still parents {nick!r} under {object_.get('parent')!r}"


@then(rx("{who}'s drawn box for {nick} runs from {start} to {end}", who=WHO(), nick=QUOTED("nick"), start=POINT("x1", "y1"), end=POINT("x2", "y2")))
def _(vtt: Vtt, who: str, nick: str, x1: float, y1: float, x2: float, y2: float) -> None:
    corners = vtt.chamber_page(who).render_corners(vtt.objects.id_of(nick))
    assert same_point(corners[0], (x1, y1)) and same_point(corners[2], (x2, y2)), f"unexpected box corners: {corners}"


@then(rx("{who}'s board draws {first} beneath {second}", who=WHO(), first=QUOTED("first"), second=QUOTED("second")))
def _(vtt: Vtt, who: str, first: str, second: str) -> None:
    order = [entry["id"] for entry in vtt.chamber_page(who).render_list()]
    low, high = vtt.objects.id_of(first), vtt.objects.id_of(second)
    assert low in order and high in order and order.index(low) < order.index(high), f"{first!r} is not drawn beneath {second!r}"


@given(rx("{who} uses snapping {state}", who=WHO(), state=ENUM("state", "on", "off")))
def _(vtt: Vtt, who: str, state: str) -> None:
    vtt.chamber_page(who).set_snapping(state == "on")


@then(rx("{who} has fresh copies of {names}", who=WHO(), names=QUOTED("names")))
def _(vtt: Vtt, who: str, names: str) -> None:
    page = vtt.chamber_page(who)
    objects = page.model_objects()
    originals = {vtt.objects.id_of(nick) for nick in names.split(", ")}
    copies = {vtt.objects.id_of(f"the new {objects[oid]['kind']}") for oid in originals}
    assert len(copies) == len(originals) and originals.isdisjoint(copies) and copies <= objects.keys(), f"expected new ids for all copied objects: {copies}"
