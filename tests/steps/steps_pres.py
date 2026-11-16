"""Step definitions: pres."""

import time

from pytest_bdd import given, then, when

from steps.harness import expect_eventually
from steps.rx import INT, NUM, QUOTED, WHO, rx
from steps.server_log import ABSENCE_SECONDS, LOG_WAIT_SECONDS, current_display_name, logfmt_value, logged, member_identity, wait_for_logged, with_fields
from steps.steps_common import RECEIVE_SECONDS
from steps.vtt import Vtt


def peer_names(vtt: Vtt, who: str) -> list[str]:
    peers = vtt.member(who).snapshot["peers"]
    assert all(isinstance(p, dict) and "name" in p for p in peers), f"peers are not named entries: {peers}"
    return [p["name"] for p in peers]


def presence_matches(event: dict, expected: dict[str, str]) -> bool:
    return all(field_matches(event.get(key), key, value) for key, value in expected.items())


def field_matches(actual: object, key: str, expected: str) -> bool:
    if key == "count":
        return isinstance(actual, int) and not isinstance(actual, bool) and actual == int(expected)
    return actual == expected


@then(rx("{who}'s snapshot lists {name} as a peer", who=WHO(), name=QUOTED("name")))
def _(vtt: Vtt, who: str, name: str):
    member = vtt.member(who)
    peers = member.snapshot["peers"]
    own = [p for p in peers if p.get("name") == name and p.get("client_id") == member.client_id]
    assert own, f"{who}'s snapshot lists no peer {name!r} with client id {member.client_id!r}: {peers}"


@then(rx("{who}'s snapshot lists only {name} as a peer", who=WHO(), name=QUOTED("name")))
def _(vtt: Vtt, who: str, name: str):
    assert peer_names(vtt, who) == [name], f"{who}'s snapshot lists {peer_names(vtt, who)}"


@then(rx("{who}'s snapshot lists {n} peers", who=WHO(), n=INT("n")))
def _(vtt: Vtt, who: str, n: int):
    assert len(peer_names(vtt, who)) == n, f"{who}'s snapshot lists {peer_names(vtt, who)}"


@then(rx("{who}'s snapshot lists {name} once", who=WHO(), name=QUOTED("name")))
def _(vtt: Vtt, who: str, name: str):
    listed = peer_names(vtt, who)
    assert listed.count(name) == 1, f"{who}'s snapshot lists {name!r} {listed.count(name)} time(s): {listed}"


@given(rx("{who} opens a second connection", who=WHO()))
@when(rx("{who} opens a second connection", who=WHO()))
def _(vtt: Vtt, who: str):
    member = vtt.member(who)
    assert member.live_connections, f"{who} has no first connection"
    vtt.connect(who)
    assert len(member.live_connections) >= 2


@when(rx("{who} closes the second connection", who=WHO()))
def _(vtt: Vtt, who: str):
    member = vtt.member(who)
    assert len(member.live_connections) >= 2, f"{who} has no second connection"
    member.disconnect(member.stream)


@then(rx("{who} receives a presence event with:", who=WHO()))
def _(vtt: Vtt, who: str, datatable: list[list[str]]):
    expected = {key: value for key, value in datatable}
    member = vtt.member(who)

    def matched() -> bool:
        return any(presence_matches(e, expected) for e in member.presence_events(since_mark=True))

    expect_eventually(matched, RECEIVE_SECONDS, f"{who} receiving a presence event with {expected}")

    name = expected.get("name")
    if name in vtt.members:
        event = next(e for e in member.presence_events(since_mark=True) if presence_matches(e, expected))
        assert event.get("client_id") == vtt.member(name).client_id, f"presence names {name} with another client id: {event}"


@then(rx("{who} receives no presence event within {seconds} second", who=WHO(), seconds=NUM("seconds")))
def _(vtt: Vtt, who: str, seconds: float):
    member = vtt.member(who)
    assert member.live_connections, f"{who}'s stream is not open, so silence proves nothing"
    time.sleep(seconds)
    received = member.presence_events(since_mark=True)
    assert not received, f"{who} received presence event(s): {received}"
    assert member.live_connections, f"{who}'s stream closed while waiting"


@then(rx("{who}'s roster shows {names}", who=WHO(), names=QUOTED("names")))
def _(vtt: Vtt, who: str, names: str):
    page = vtt.chamber_page(who)
    expected = sorted(names.split(", "))
    expect_eventually(lambda: sorted(page.roster()) == expected, RECEIVE_SECONDS, f"{who}'s roster showing {names}")


@then(rx("{who}'s roster count is {n}", who=WHO(), n=INT("n")))
def _(vtt: Vtt, who: str, n: int):
    page = vtt.chamber_page(who)
    expect_eventually(lambda: page.roster_count() == n, RECEIVE_SECONDS, f"{who}'s top bar showing the button \"{n} connected\"")


@then(rx("{who}'s roster is closed", who=WHO()))
def _(vtt: Vtt, who: str):
    page = vtt.chamber_page(who)
    page.barrier()
    assert page.roster_count() is not None, f"{who}'s top bar has no \"N connected\" button"
    assert not page.roster_open(), f"{who}'s roster is open"


@given(rx("{who} opened the roster", who=WHO()))
@when(rx("{who} opens the roster", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.chamber_page(who).open_roster()


@when(rx("{who} clicks the roster count", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.chamber_page(who).click_roster_count()


@when(rx("a board opens for {who} in the same chamber", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.open_chamber_page(who)


@then(rx("the server log records {event} for {who} exactly once", event=QUOTED("event"), who=WHO()))
def _(vtt: Vtt, event: str, who: str):
    member = vtt.member(who)
    log = vtt.server.log
    matches = with_fields({**member_identity(member), "name": logfmt_value(current_display_name(member))})

    assert wait_for_logged(log, event, matches) is not None, f"no logfmt {event!r} line for {who} within {LOG_WAIT_SECONDS} seconds:\n{log.text()}"
    time.sleep(ABSENCE_SECONDS)

    found = logged(log, event, matches)
    assert len(found) == 1, f"{len(found)} {event!r} lines for {who}, expected 1: {found}"
