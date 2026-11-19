"""Step definitions: skull."""

from collections.abc import Iterator
from typing import Any

from pytest_bdd import given, then, when

from steps import objects as objs
from steps.harness import expect_eventually
from steps.rx import ENUM, INT, QUOTED, S, WHO, rx
from steps.steps_common import PRESENCE_QUIET_SECONDS, RECEIVE_SECONDS, expect_applied, expect_op_event, op_events_since_mark
from steps.vtt import Vtt

PRESENCE_STATUSES = {"join", "leave", "rename"}
SKULL_STATE = ENUM("state", "on", "off")
PRESSED = ENUM("pressed", "pressed", "unpressed")


def wanted(state: str) -> bool:
    return state == "on"


def set_skull(vtt: Vtt, who: str, state: str) -> None:
    desired = wanted(state)

    if who in vtt.chamber_pages:
        page = vtt.chamber_page(who)
        current = page.skull_pressed()
        assert current is not None, f"{who}'s board has no skull button"
        if current != desired:
            page.toggle_skull()
        return

    reply = vtt.post_op(who, objs.meta_op(skull=desired))
    expect_applied(reply)
    vtt.await_echo(reply.seq)


@given(rx("the skull is {state}", state=SKULL_STATE))
def _(vtt: Vtt, state: str):
    set_skull(vtt, vtt.helper.name, state)


@when(rx("{who} turns the skull {state}", who=WHO(), state=SKULL_STATE))
def _(vtt: Vtt, who: str, state: str):
    set_skull(vtt, who, state)


@when("a member who has not connected toggles the skull")
def _(vtt: Vtt):
    reply = vtt.post_op(vtt.helper.name, objs.meta_op(skull=True))
    expect_applied(reply)
    vtt.await_echo(reply.seq)


@then(rx("{who}'s snapshot has the skull {state}", who=WHO(), state=SKULL_STATE))
def _(vtt: Vtt, who: str, state: str):
    meta = vtt.member(who).snapshot.get("meta") or {}
    actual = meta.get("skull")
    assert isinstance(actual, bool) and actual is wanted(state), f"{who}'s snapshot has skull {actual!r}, expected {state}"


@then(rx("{who} receives a meta op with skull {state}", who=WHO(), state=SKULL_STATE))
def _(vtt: Vtt, who: str, state: str):
    event = expect_op_event(vtt, who, "meta")
    patch = event.data["op"].get("patch")
    assert patch == {"skull": wanted(state)}, f"{who} received a meta op with patch {patch!r}, expected only skull {state}"


def _keys(value: Any) -> Iterator[str]:
    if isinstance(value, dict):
        for key, nested in value.items():
            yield str(key).lower()
            yield from _keys(nested)
    elif isinstance(value, list):
        for nested in value:
            yield from _keys(nested)


@then(rx("{who}'s skull op event carries no notice text", who=WHO()))
def _(vtt: Vtt, who: str):
    def checked() -> bool:
        events = op_events_since_mark(vtt, who, "meta")
        if not events:
            return False

        data = events[0].data
        patch = data.get("op", {}).get("patch")
        assert patch == {"skull": True}, f"{who} received a skull op with patch {patch!r}, expected only skull true"
        forbidden = {"text", "message", "notice", "notices"}
        found = sorted({key for key in _keys(data) if key in forbidden})
        assert not found, f"{who}'s op event carries notice text fields: {found}"
        return True

    expect_eventually(checked, RECEIVE_SECONDS, f"{who} receiving a skull op event without notice text")


@then(rx("{who}'s skull button follows the roster count", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    expect_eventually(lambda: page.loc("skull").count() == 1, RECEIVE_SECONDS, f"{who}'s board showing a skull button")
    expect_eventually(page.skull_follows_roster_count, RECEIVE_SECONDS, f"{who}'s skull button following the roster count")


@then(rx("{who}'s skull button is {pressed}", who=WHO(), pressed=PRESSED))
def _(vtt: Vtt, who: str, pressed: str):
    page = vtt.chamber_page(who)
    expected = pressed == "pressed"
    expect_eventually(lambda: page.skull_pressed() is expected, RECEIVE_SECONDS, f"{who}'s skull button being {pressed}")


@then(rx("{who}'s last op sets the skull {state}", who=WHO(), state=SKULL_STATE))
def _(vtt: Vtt, who: str, state: str):
    page = vtt.chamber_page(who)
    expect_eventually(lambda: len(page.sent_ops()) >= 1, RECEIVE_SECONDS, f"{who} sending a skull op")
    op = page.sent_ops()[-1]
    assert op.get("type") == "meta" and op.get("patch") == {"skull": wanted(state)}, f"{who}'s last op is {op!r}, expected a skull {state} meta op"


def skull_notices(vtt: Vtt, who: str) -> list[dict[str, Any]]:
    notices = vtt.chamber_page(who).presence_notices()
    assert isinstance(notices, list), f"window.__vtt.presenceNotices is not a list in {who}'s board: {notices!r}"
    return [notice for notice in notices if isinstance(notice, dict) and str(notice.get("status", "")).lower() not in PRESENCE_STATUSES]


def named(entry: dict[str, Any], name: str) -> bool:
    text = entry.get("text")
    return entry.get("name") == name and isinstance(text, str) and name in text


@then(rx("{who} sees a skull notice naming {name}", who=WHO(), name=QUOTED("name")))
def _(vtt: Vtt, who: str, name: str):
    expect_eventually(lambda: any(named(entry, name) for entry in skull_notices(vtt, who)), RECEIVE_SECONDS, f"{who} seeing a skull notice naming {name!r}")


@then(rx("{who} sees {n} skull notice{s} naming {name}", who=WHO(), n=INT("n"), s=S(), name=QUOTED("name")))
def _(vtt: Vtt, who: str, n: int, name: str):
    page = vtt.chamber_page(who)

    def count() -> int:
        return sum(1 for entry in skull_notices(vtt, who) if named(entry, name))

    expect_eventually(lambda: count() >= n, RECEIVE_SECONDS, f"{who} seeing {n} skull notices naming {name!r}")
    page.barrier()
    shown = count()
    assert shown == n, f"{who} sees {shown} skull notices naming {name!r}, expected {n}"


@then(rx("{who} sees no skull notice", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    page.barrier()
    page.page.wait_for_timeout(PRESENCE_QUIET_SECONDS * 1000)
    shown = skull_notices(vtt, who)
    assert shown == [], f"{who} sees skull notices: {shown}"
