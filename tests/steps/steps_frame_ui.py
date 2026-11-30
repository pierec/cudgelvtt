"""Step definitions: frame, the client rules."""

from pytest_bdd import then, when

from steps.harness import ECHO_TOLERANCE, approx, expect_eventually
from steps.rx import OBJECT_WORD, POINT, QUOTED, SIZE, WHO, rx
from steps.steps_common import RECEIVE_SECONDS
from steps.steps_ui import expect_model, new_object_of_kind
from steps.vtt import JSON, Vtt

LABEL_EDGE_REACH = 2.0


def new_frame_id(vtt: Vtt, who: str) -> str:
    return new_object_of_kind(vtt.chamber_page(who), "frame")


def expect_drawn_label(vtt: Vtt, who: str, nick: str) -> JSON:
    page = vtt.chamber_page(who)
    object_id = vtt.objects.id_of(nick)
    return expect_eventually(lambda: page.render_label(object_id), RECEIVE_SECONDS, f"{nick!r} drawn with a label in {who}'s render list")


def expect_child_of_new_frame(vtt: Vtt, who: str, child_id: str, what: str) -> None:
    page = vtt.chamber_page(who)
    frame_id = new_frame_id(vtt, who)
    page.barrier()
    expect_model(page, child_id, lambda obj: obj.get("parent") == frame_id, f"{what} a child of the new frame {frame_id!r} in {who}'s model")


@then(rx("{who}'s render list labels {nick} with {label} on its top edge near its left end", who=WHO(), nick=QUOTED("nick"), label=QUOTED("label")))
def _(vtt: Vtt, who: str, nick: str, label: str):
    drawn = expect_drawn_label(vtt, who, nick)
    corners = vtt.chamber_page(who).render_corners(vtt.objects.id_of(nick))
    left, top = min(x for x, _ in corners), min(y for _, y in corners)
    width = max(x for x, _ in corners) - left
    assert drawn["text"] == label, f"{nick!r} is labelled {drawn['text']!r}, expected {label!r}"
    assert abs(drawn["y"] - top) <= LABEL_EDGE_REACH, f"{nick!r}'s label is drawn at y {drawn['y']}, not on its top edge at y {top}"
    assert left < drawn["x"] < left + width / 2, f"{nick!r}'s label is drawn at x {drawn['x']}, not in the left half of its top edge from {left} to {left + width}"


@when(rx("{who} clicks the label of {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    drawn = expect_drawn_label(vtt, who, nick)
    page = vtt.chamber_page(who)
    page.use_tool("select")
    page.click((drawn["x"], drawn["y"]))
    page.settle()


@then(rx("{who}'s render list hangs the later label lines of {nick} inside its top edge", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    drawn = expect_drawn_label(vtt, who, nick)
    lines = drawn.get("lines")
    assert isinstance(lines, list) and len(lines) > 1, f"{nick!r} lacks its multi-line label layout: {drawn!r}"
    corners = vtt.chamber_page(who).render_corners(vtt.objects.id_of(nick))
    top = min(y for _, y in corners)
    bottom = max(y for _, y in corners)
    assert approx(lines[0]["y"], top), f"{nick!r} first label line is at y {lines[0]['y']}, not the top edge {top}: {lines!r}"
    later = lines[1:]
    assert all(line["y"] > top and line["y"] < bottom for line in later), f"{nick!r} later label lines do not hang inside its box from {top} to {bottom}: {later!r}"
    assert all(a["y"] < b["y"] for a, b in zip(lines, lines[1:])), f"{nick!r} label lines are not in source order: {lines!r}"


@when(rx("{who} clicks the later label line of {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    drawn = expect_drawn_label(vtt, who, nick)
    lines = drawn.get("lines")
    if isinstance(lines, list) and lines:
        at = (float(lines[-1]["x"]), float(lines[-1]["y"]))
    else:
        at = (float(drawn["x"]), float(drawn["y"]) + 1.5 * float(drawn["size"]))
    page = vtt.chamber_page(who)
    page.use_tool("select")
    page.click(at)
    page.settle()


@then(rx("the new {kind} is a child of the new frame in {who}'s model", kind=OBJECT_WORD("kind", "room", "note"), who=WHO()))
def _(vtt: Vtt, kind: str, who: str):
    child_id = new_object_of_kind(vtt.chamber_page(who), kind)
    expect_child_of_new_frame(vtt, who, child_id, f"the new {kind}")


@then(rx("{nick} is a child of the new frame in {who}'s model", nick=QUOTED("nick"), who=WHO()))
def _(vtt: Vtt, nick: str, who: str):
    expect_child_of_new_frame(vtt, who, vtt.objects.id_of(nick), repr(nick))


@then(rx("the new frame is at {at} sized {size} in {who}'s model", at=POINT(), size=SIZE(), who=WHO()))
def _(vtt: Vtt, x: float, y: float, w: float, h: float, who: str):
    expected = {"x": x, "y": y, "w": w, "h": h}
    expect_model(
        vtt.chamber_page(who),
        new_frame_id(vtt, who),
        lambda obj: all(approx(obj[key], value, ECHO_TOLERANCE) for key, value in expected.items()),
        f"the new frame at ({x}, {y}) sized {w} by {h} in {who}'s model",
    )


@then(
    rx(
        "the new frame has weight {weight}, dash {dash}, color {color} and an empty label in {who}'s model",
        weight=QUOTED("weight"),
        dash=QUOTED("dash"),
        color=QUOTED("color"),
        who=WHO(),
    )
)
def _(vtt: Vtt, weight: str, dash: str, color: str, who: str):
    expected = {"weight": weight, "dash": dash, "color": color.lower(), "label": ""}

    def styled(obj: JSON) -> bool:
        props = obj.get("props", {})
        return {key: str(props.get(key, "")).lower() if key == "color" else props.get(key) for key in expected} == expected

    expect_model(vtt.chamber_page(who), new_frame_id(vtt, who), styled, f"the new frame with props {expected} in {who}'s model")


@then(rx("the new frame has weight {weight} in {who}'s model", weight=QUOTED("weight"), who=WHO()))
def _(vtt: Vtt, weight: str, who: str):
    expect_model(vtt.chamber_page(who), new_frame_id(vtt, who), lambda obj: obj.get("props", {}).get("weight") == weight, f"the new frame with weight {weight!r} in {who}'s model")


@then(rx("{who}'s last op sent is a batch adding a frame then updating {nick} and {other}", who=WHO(), nick=QUOTED("nick"), other=QUOTED("other")))
def _(vtt: Vtt, who: str, nick: str, other: str):
    page = vtt.chamber_page(who)
    page.settle()
    ops = page.sent_ops()
    assert ops, f"{who} sent no op"
    last = ops[-1]
    assert last["type"] == "batch", f"{who}'s last op is a {last['type']}, expected a batch: {last}"
    first, *rest = last["ops"]
    assert first["type"] == "add" and first["object"]["kind"] == "frame", f"the batch does not open with a frame add: {last['ops']}"
    frame_id = first["object"]["id"]
    updated = {op["id"] for op in rest if op["type"] == "update" and op["patch"].get("parent") == frame_id}
    expected = {vtt.objects.id_of(nick), vtt.objects.id_of(other)}
    assert len(rest) == 2 and updated == expected, f"the batch after its frame add holds {rest}, expected one update parenting each of {nick!r} and {other!r} to the frame"
