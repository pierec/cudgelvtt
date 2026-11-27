"""Step definitions: beckon."""

import time
from collections.abc import Iterator
from typing import Any

import pytest
from pytest_bdd import given, then, when

from steps.chamber import Chamber
from steps.harness import ECHO_TOLERANCE, approx, expect_eventually
from steps.members import StreamEvent
from steps.rx import INT, POINT, QUOTED, SIZE, WHO, Fragment, rx
from steps.steps_common import PRESENCE_QUIET_SECONDS, RECEIVE_SECONDS
from steps.vtt import Vtt

JSON = dict[str, Any]
BECKON = "beckon"
BODY = Fragment(r"(?P<body>.+)")
GEOMETRY_TOLERANCE = 0.01
HALF_PIXEL = 0.5
REFUSAL = {"error": "invalid_payload"}


@pytest.fixture
def beckon_memo() -> JSON:
    """Values a `When` or `Given` records for a later `Then` of the same scenario."""
    return {}


def point_target(x: float, y: float) -> JSON:
    return {"x": x, "y": y, "w": 0, "h": 0}


def object_target(object_id: str, x: float, y: float, w: float, h: float) -> JSON:
    return {"id": object_id, "x": x, "y": y, "w": w, "h": h}


def registry_target(vtt: Vtt, nick: str) -> JSON:
    """The world box of a seeded object that is not inside a room, as a seat would send it."""
    obj = vtt.objects.object(nick)
    assert not obj.get("parent"), f"{nick!r} is inside a room; its stored box is not a world box"
    return object_target(obj["id"], obj["x"], obj["y"], obj["w"], obj["h"])


def beckon_over_http(vtt: Vtt, who: str, target: JSON | str) -> None:
    vtt.member(who).beckon(target)


def same_target(actual: Any, expected: JSON, tolerance: float = ECHO_TOLERANCE) -> bool:
    if not isinstance(actual, dict) or set(actual) != set(expected):
        return False
    if actual.get("id") != expected.get("id"):
        return False
    return all(isinstance(actual[key], (int, float)) and approx(actual[key], expected[key], tolerance) for key in ("x", "y", "w", "h"))


def beckon_events(vtt: Vtt, who: str) -> list[StreamEvent]:
    member = vtt.member(who)
    assert member.connections, f"{who} has no event stream"
    return [event for connection in member.connections for event in connection.events_named(BECKON)]


def expect_beckon_event(vtt: Vtt, who: str) -> StreamEvent:
    return expect_eventually(lambda: (beckon_events(vtt, who) or [None])[0], RECEIVE_SECONDS, f"{who} receiving a beckon event")


def expect_beckon_from(vtt: Vtt, who: str, name: str, expected: JSON) -> None:
    data = expect_beckon_event(vtt, who).data
    sender = vtt.member(name)
    assert data.get("name") == name, f"{who}'s beckon event names {data.get('name')!r}, expected {name!r}"
    assert data.get("client_id") == sender.client_id, f"{who}'s beckon event carries client_id {data.get('client_id')!r}, expected {name}'s {sender.client_id!r}"
    assert same_target(data.get("target"), expected), f"{who}'s beckon event carries the target {data.get('target')!r}, expected {expected!r}"


def _keys(value: Any) -> Iterator[str]:
    if isinstance(value, dict):
        for key, nested in value.items():
            yield str(key).lower()
            yield from _keys(nested)
    elif isinstance(value, list):
        for nested in value:
            yield from _keys(nested)


def playful_notices(page: Chamber) -> list[JSON]:
    notices = page.presence_notices()
    assert isinstance(notices, list), f"window.__vtt.presenceNotices is not a list in {page.name}'s board: {notices!r}"
    return [notice for notice in notices if isinstance(notice, dict)]


def beckon_notices(page: Chamber, own: bool) -> list[JSON]:
    return [notice for notice in playful_notices(page) if notice.get("status") == BECKON and notice.get("own") is own]


def reading(notices: list[JSON], text: str) -> list[JSON]:
    return [notice for notice in notices if notice.get("text") == text]


def lit_ids(page: Chamber) -> set[str]:
    return {light["id"] for light in page.beckons() if isinstance(light, dict) and isinstance(light.get("id"), str)}


def lit_spot(page: Chamber, x: float, y: float, tolerance: float) -> bool:
    return any(
        isinstance(light, dict) and light.get("id") is None and approx(light.get("x", 0), x, tolerance) and approx(light.get("y", 0), y, tolerance) and light.get("w") == 0 and light.get("h") == 0
        for light in page.beckons()
    )


def quiet(page: Chamber) -> None:
    page.barrier()
    page.page.wait_for_timeout(PRESENCE_QUIET_SECONDS * 1000)


@when(rx("{who} beckons to the point {at}", who=WHO(), at=POINT()))
def _(vtt: Vtt, who: str, x: float, y: float):
    if who in vtt.chamber_pages:
        vtt.chamber_page(who).click_with_tool(BECKON, (x, y))
        return
    beckon_over_http(vtt, who, point_target(x, y))


@when(rx("{who} beckons to {nick} at {at} sized {size}", who=WHO(), nick=QUOTED("nick"), at=POINT(), size=SIZE()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, w: float, h: float):
    beckon_over_http(vtt, who, object_target(vtt.objects.id_of(nick), x, y, w, h))


@when(rx("{who} beckons to {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    if who in vtt.chamber_pages:
        vtt.chamber_page(who).click_object_with_tool(BECKON, vtt.objects.id_of(nick))
        return
    beckon_over_http(vtt, who, registry_target(vtt, nick))


@when(rx("{who} sends the signal body {body}", who=WHO(), body=BODY))
def _(vtt: Vtt, who: str, body: str):
    vtt.member(who).signal(body)


@when(rx("{who} sends the beckon target {body}", who=WHO(), body=BODY))
def _(vtt: Vtt, who: str, body: str):
    beckon_over_http(vtt, who, body)


@given(rx("{who}'s beckons are answered after {ms} ms", who=WHO(), ms=INT("ms")))
def _(vtt: Vtt, who: str, ms: int):
    vtt.chamber_page(who).delay_beckon_responses(ms)


@given(rx("the server will refuse {who}'s next beckon", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.chamber_page(who).answer_next_beckon(400, REFUSAL)


@given(rx("{who} noted the view", who=WHO()))
def _(vtt: Vtt, who: str, beckon_memo: JSON):
    page = vtt.chamber_page(who)
    page.barrier()
    beckon_memo["view"] = page.view()


@when(rx("{who} clicks the beckon notice reading {text}", who=WHO(), text=QUOTED("text")))
def _(vtt: Vtt, who: str, text: str, beckon_memo: JSON):
    page = vtt.chamber_page(who)
    expect_eventually(lambda: reading(beckon_notices(page, own=False), text), RECEIVE_SECONDS, f"{who} seeing a beckon notice reading {text!r}")
    beckon_memo["zoom"] = page.view()["zoom"]
    page.beckon_notice_button(text).first.click()


@then("the beckon is accepted")
def _(vtt: Vtt):
    reply = vtt.reply
    assert reply.status == 200, f"the beckon was answered {reply.status}: {reply.text}"
    assert reply.json == {}, f"the beckon was answered with {reply.json!r}, expected {{}}"


@then(rx("{who} receives a beckon from {name} to the point {at}", who=WHO(), name=QUOTED("name"), at=POINT()))
def _(vtt: Vtt, who: str, name: str, x: float, y: float):
    expect_beckon_from(vtt, who, name, point_target(x, y))


@then(rx("{who} receives a beckon from {name} to {nick} at {at} sized {size}", who=WHO(), name=QUOTED("name"), nick=QUOTED("nick"), at=POINT(), size=SIZE()))
def _(vtt: Vtt, who: str, name: str, nick: str, x: float, y: float, w: float, h: float):
    expect_beckon_from(vtt, who, name, object_target(vtt.objects.id_of(nick), x, y, w, h))


@then(rx("{who} receives no beckon", who=WHO()))
def _(vtt: Vtt, who: str):
    assert vtt.member(who).live_connections, f"{who} has no live event stream to observe"
    time.sleep(PRESENCE_QUIET_SECONDS)
    found = [event.raw for event in beckon_events(vtt, who)]
    assert found == [], f"{who} received beckon events: {found}"


@then(rx("{who}'s beckon event carries exactly the fields {fields}", who=WHO(), fields=QUOTED("fields")))
def _(vtt: Vtt, who: str, fields: str):
    data = expect_beckon_event(vtt, who).data
    expected = {field.strip() for field in fields.split(",")}
    assert set(data) == expected, f"{who}'s beckon event carries the fields {sorted(data)}, expected {sorted(expected)}"


@then(rx("{who}'s beckon event carries no event id", who=WHO()))
def _(vtt: Vtt, who: str):
    event = expect_beckon_event(vtt, who)
    assert event.id == "", f"{who}'s beckon event carries the SSE id {event.id!r}"
    assert "seq" not in event.data, f"{who}'s beckon event carries a seq: {event.data!r}"


@then(rx("{who}'s snapshot mentions no beckon", who=WHO()))
def _(vtt: Vtt, who: str):
    snapshot = vtt.member(who).snapshot
    found = sorted({key for key in _keys(snapshot) if BECKON in key or key == "target"})
    assert not found, f"{who}'s snapshot carries beckon fields: {found}"


@then(rx("{who}'s board lights {nick} and {other}", who=WHO(), nick=QUOTED("nick"), other=QUOTED("other")))
def _(vtt: Vtt, who: str, nick: str, other: str):
    page = vtt.chamber_page(who)
    wanted = {vtt.objects.id_of(nick), vtt.objects.id_of(other)}
    expect_eventually(lambda: wanted <= lit_ids(page), RECEIVE_SECONDS, f"{who}'s board lighting {nick!r} and {other!r}; lit: {page.beckons()}")


@then(rx("{who}'s board lights {nick} before the beckon is answered", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = vtt.chamber_page(who)
    object_id = vtt.objects.id_of(nick)
    expect_eventually(lambda: object_id in lit_ids(page), RECEIVE_SECONDS, f"{who}'s board lighting {nick!r}; lit: {page.beckons()}")
    sent = page.beckon_requests()
    assert sent, f"{who} sent no beckon"
    assert sent[-1]["end"] is None, f"{who}'s beckon was answered before {nick!r} was lit"


@then(rx("{who}'s board lights {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    page = vtt.chamber_page(who)
    object_id = vtt.objects.id_of(nick)
    expect_eventually(lambda: object_id in lit_ids(page), RECEIVE_SECONDS, f"{who}'s board lighting {nick!r}; lit: {page.beckons()}")


@then(rx("{who}'s board lights a spot at {at}", who=WHO(), at=POINT()))
def _(vtt: Vtt, who: str, x: float, y: float):
    page = vtt.chamber_page(who)
    tolerance = HALF_PIXEL / page.pixels_per_unit()
    expect_eventually(lambda: lit_spot(page, x, y, tolerance), RECEIVE_SECONDS, f"{who}'s board lighting a spot at ({x}, {y}); lit: {page.beckons()}")


@then(rx("{who}'s board lights nothing", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    page.barrier()
    lights = page.beckons()
    assert lights == [], f"{who}'s board still lights {lights}"


@then(rx("{who} sees a beckon notice reading {text}", who=WHO(), text=QUOTED("text")))
def _(vtt: Vtt, who: str, text: str):
    page = vtt.chamber_page(who)
    expect_eventually(lambda: reading(beckon_notices(page, own=False), text), RECEIVE_SECONDS, f"{who} seeing a beckon notice reading {text!r}; shown: {playful_notices(page)}")
    expect_eventually(lambda: page.beckon_notice_button(text).count() >= 1, RECEIVE_SECONDS, f"{who}'s beckon notice reading {text!r} showing as a button")


@then(rx("{who} sees no beckon notice reading {text}", who=WHO(), text=QUOTED("text")))
def _(vtt: Vtt, who: str, text: str):
    page = vtt.chamber_page(who)
    expect_eventually(lambda: not reading(beckon_notices(page, own=False), text), RECEIVE_SECONDS, f"{who}'s beckon notice reading {text!r} going; shown: {playful_notices(page)}")
    assert page.beckon_notice_button(text).count() == 0, f"{who}'s board still shows a beckon notice button reading {text!r}"


@then(rx("{who} sees a beckon confirmation reading {text}", who=WHO(), text=QUOTED("text")))
def _(vtt: Vtt, who: str, text: str):
    page = vtt.chamber_page(who)
    expect_eventually(lambda: reading(beckon_notices(page, own=True), text), RECEIVE_SECONDS, f"{who} seeing a beckon confirmation reading {text!r}; shown: {playful_notices(page)}")


@then(rx("{who}'s beckon confirmation cannot be activated", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    confirmations = expect_eventually(lambda: beckon_notices(page, own=True), RECEIVE_SECONDS, f"{who} seeing a beckon confirmation")
    text = str(confirmations[0].get("text"))
    shown = page.loc("presence_notices").get_by_text(text, exact=True)
    expect_eventually(lambda: shown.count() >= 1, RECEIVE_SECONDS, f"{who}'s notice list showing {text!r}")
    buttons = page.beckon_notice_button(text).count()
    assert buttons == 0, f"{who}'s beckon confirmation {text!r} is shown as {buttons} button(s)"


@then(rx("{who} sees no beckon confirmation", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    expect_eventually(lambda: page.beckon_requests() and page.beckon_requests()[-1]["end"] is not None, RECEIVE_SECONDS, f"{who}'s beckon being answered")
    quiet(page)
    shown = beckon_notices(page, own=True)
    assert shown == [], f"{who} sees beckon confirmations: {shown}"


@then(rx("{who} sees no notice saying {text}", who=WHO(), text=QUOTED("text")))
def _(vtt: Vtt, who: str, text: str):
    page = vtt.chamber_page(who)
    quiet(page)
    found = [message for message in page.notice_messages() if text.casefold() in message.casefold()]
    assert found == [], f"{who} sees notices saying {text!r}: {found}"


@then(rx("{who} sent a beckon to {nick} at {at} sized {size}", who=WHO(), nick=QUOTED("nick"), at=POINT(), size=SIZE()))
def _(vtt: Vtt, who: str, nick: str, x: float, y: float, w: float, h: float):
    page = vtt.chamber_page(who)
    expected = object_target(vtt.objects.id_of(nick), x, y, w, h)
    sent = expect_eventually(lambda: page.beckon_requests(), RECEIVE_SECONDS, f"{who} sending a beckon")
    body = sent[-1]["body"]
    assert isinstance(body, dict) and set(body) == {"type", "target"}, f"{who} sent the beckon envelope {body!r}, expected exactly type and target"
    assert same_target(body["target"], expected, GEOMETRY_TOLERANCE), f"{who} sent the beckon {body!r}, expected the target {expected!r}"


@then(rx("{who} sent a beckon during the gesture", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    expect_eventually(lambda: page.beckon_requests(), RECEIVE_SECONDS, f"{who} sending a beckon")


@then(rx("{who} sent no beckon during the gesture", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    quiet(page)
    sent = [request["body"] for request in page.beckon_requests()]
    assert sent == [], f"{who} sent beckons: {sent}"


@then(rx("{who}'s view is the noted view", who=WHO()))
def _(vtt: Vtt, who: str, beckon_memo: JSON):
    page = vtt.chamber_page(who)
    assert "view" in beckon_memo, "no view was noted"
    page.barrier()
    view = page.view()
    assert view == beckon_memo["view"], f"{who}'s view is {view}, noted {beckon_memo['view']}"


@then(rx("{who}'s view centres on {at} at the same zoom", who=WHO(), at=POINT()))
def _(vtt: Vtt, who: str, x: float, y: float, beckon_memo: JSON):
    page = vtt.chamber_page(who)
    assert "zoom" in beckon_memo, "no beckon notice was clicked"
    tolerance = HALF_PIXEL / page.pixels_per_unit()

    def centred() -> bool:
        cx, cy = page.view_center()
        return approx(cx, x, tolerance) and approx(cy, y, tolerance)

    expect_eventually(centred, RECEIVE_SECONDS, f"{who}'s view centring on ({x}, {y}); centre is {page.view_center()}")
    zoom = page.view()["zoom"]
    assert zoom == beckon_memo["zoom"], f"{who}'s zoom is {zoom!r}, was {beckon_memo['zoom']!r}"


@then(rx("{who}'s playful notices are a join notice then a beckon notice", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    expect_eventually(lambda: len(playful_notices(page)) >= 2, RECEIVE_SECONDS, f"{who} seeing two playful notices; shown: {playful_notices(page)}")
    statuses = [notice.get("status") for notice in playful_notices(page)]
    assert statuses == ["join", BECKON], f"{who}'s playful notices have the statuses {statuses}, expected a join notice then a beckon notice"
