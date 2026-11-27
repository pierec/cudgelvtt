"""Step definitions: skull."""

import time
from collections.abc import Iterator
from typing import Any

from pytest_bdd import given, then, when

from steps import objects as objs
from steps.harness import expect_eventually
from steps.rx import ENUM, INT, QUOTED, S, WHO, rx
from steps.server_log import ABSENCE_SECONDS, STATIC_ASSET_SERVED, logged
from steps.steps_common import PRESENCE_QUIET_SECONDS, RECEIVE_SECONDS, expect_applied, expect_op_event, op_events_since_mark
from steps.vtt import Vtt

FIRST_CLIP_SCRIPT = "(() => { Math.random = () => 0; })()"
NOT_SKULL_STATUSES = {"join", "leave", "rename", "beckon"}
SKULL_STATE = ENUM("state", "on", "off")
PRESSED = ENUM("pressed", "pressed", "unpressed")
SKULL_CLIPS = {"skull-chatter.mp3", "skull-cloth.mp3", "skull-thud.mp3", "skull-coin.mp3", "skull-tinkle.mp3"}
SOUND_FIELDS = {"sound", "clip", "audio", "src", "url", "filename"}


def wanted(state: str) -> bool:
    return state == "on"


def sound_plays(vtt: Vtt, who: str) -> list[dict[str, Any]]:
    return vtt.chamber_page(who).sound_plays()


def really_played(play: dict[str, Any]) -> bool:
    name = str(play.get("src", "")).rsplit("/", 1)[-1]
    return name in SKULL_CLIPS and (bool(play.get("ended")) or (not play.get("paused") and not play.get("error")))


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


@given(rx("a skull sound is playing for {who}", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    page.toggle_skull()
    page.await_sound_started()


@given(rx("the skull picks the first clip for {who}", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    page.context.add_init_script(FIRST_CLIP_SCRIPT)
    page.reload()


@given(rx("{who} has interacted with the board", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    page.page.keyboard.press("Escape")
    page.settle()


@when("a member who has not connected toggles the skull")
def _(vtt: Vtt):
    reply = vtt.post_op(vtt.helper.name, objs.meta_op(skull=True))
    expect_applied(reply)
    vtt.await_echo(reply.seq)


@when(rx("{who}'s skull sound ends", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.chamber_page(who).await_sound_end()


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
    return [notice for notice in notices if isinstance(notice, dict) and str(notice.get("status", "")).lower() not in NOT_SKULL_STATUSES]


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


@then(rx("{who}'s skull op event carries no sound field", who=WHO()))
def _(vtt: Vtt, who: str):
    def checked() -> bool:
        events = op_events_since_mark(vtt, who, "meta")
        if not events:
            return False

        found = sorted({key for key in _keys(events[0].data) if key in SOUND_FIELDS})
        assert not found, f"{who}'s op event carries sound fields: {found}"
        return True

    expect_eventually(checked, RECEIVE_SECONDS, f"{who} receiving a skull op event without sound fields")


@then(rx("{who} has played {n} skull sound{s}", who=WHO(), n=INT("n"), s=S()))
def _(vtt: Vtt, who: str, n: int):
    vtt.chamber_page(who).barrier()

    def checked() -> bool:
        plays = sound_plays(vtt, who)
        return len(plays) == n and all(really_played(play) for play in plays)

    expect_eventually(checked, RECEIVE_SECONDS, f"{who} having played {n} skull sounds")


@then(rx("{who} has played no skull sound", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    page.barrier()
    page.page.wait_for_timeout(PRESENCE_QUIET_SECONDS * 1000)
    plays = sound_plays(vtt, who)
    assert plays == [], f"{who} played skull sounds: {plays}"


@then(rx("{who} has played no further skull sound after it ends", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    before = page.sound_mark
    assert before >= 1, f"{who} had no skull sound playing when the dropped toggle ran"
    page.await_sound_end()
    page.page.wait_for_timeout(PRESENCE_QUIET_SECONDS * 1000)
    assert len(sound_plays(vtt, who)) == before, f"{who} played a further sound after the clip ended"


def clip_requests(vtt: Vtt) -> list[dict[str, str]]:
    return logged(vtt.server.log, STATIC_ASSET_SERVED, lambda fields: fields.get("name") in SKULL_CLIPS, since=vtt.log_mark)


@then("no skull clip was requested")
def _(vtt: Vtt):
    assert vtt.chamber_pages, "no board is open"

    for page in vtt.chamber_pages.values():
        page.barrier()
    time.sleep(ABSENCE_SECONDS)
    found = clip_requests(vtt)
    assert found == [], f"the server saw skull clip requests: {found}"


@then("the skull clip was requested once")
def _(vtt: Vtt):
    assert vtt.chamber_pages, "no board is open"

    who = next(iter(vtt.chamber_pages))
    plays = sound_plays(vtt, who)
    assert plays, f"{who} played no skull clip"
    clip = str(plays[0]["src"]).rsplit("/", 1)[-1]
    assert clip in SKULL_CLIPS, f"{who} played an unknown clip {clip!r}"

    for page in vtt.chamber_pages.values():
        page.barrier()
    time.sleep(ABSENCE_SECONDS)
    found = clip_requests(vtt)
    assert len(found) == 1, f"the server saw {len(found)} skull clip requests, expected one: {found}"
    assert found[0].get("name") == clip, f"the server saw {found[0]!r}, expected the clip {clip!r}"
