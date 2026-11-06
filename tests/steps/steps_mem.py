"""Step definitions: mem."""

from pytest_bdd import given, then, when

from steps import images
from steps import objects as objs
from steps.harness import line_with
from steps.members import ChamberAccess
from steps.rx import INT, NUM, QUOTED, WHO, rx
from steps.steps_common import upload_recorded
from steps.vtt import Vtt

LOG_WAIT_SECONDS = 5.0
ABSENCE_SECONDS = 1.0
SECOND_CHAMBER = "Second"


def chamber_named(vtt: Vtt, name: str) -> ChamberAccess:
    found = next((c for c in vtt.chambers if c.name == name), None)
    assert found is not None, f"no chamber named {name!r} was created"
    return found


def log_line_for(vtt: Vtt, event: str, chamber: ChamberAccess, seconds: float, since: int) -> str | None:
    return vtt.server.log.wait_for(line_with(event, f"id={chamber.id}"), seconds, since=since)


def expect_logged(vtt: Vtt, event: str, chamber: ChamberAccess, seconds: float, since: int) -> None:
    line = log_line_for(vtt, event, chamber, seconds, since)
    assert line is not None, f"no {event!r} line for chamber {chamber.id} within {seconds} seconds:\n{vtt.server.output}"


def expect_not_logged(vtt: Vtt, event: str, chamber: ChamberAccess, since: int) -> None:
    line = log_line_for(vtt, event, chamber, ABSENCE_SECONDS, since)
    assert line is None, f"unexpected log line: {line}"


def upload_png_of_size(vtt: Vtt, who: str, byte_count: int, seed: int) -> None:
    upload_recorded(vtt, who, images.png_of_size(byte_count, seed))


@when(rx("{who} adds a note with {n} characters of text", who=WHO(), n=INT("n")))
def _(vtt: Vtt, who: str, n: int):
    vtt.post_op(who, objs.add_op(objs.note(text="x" * n)))


@when(rx("{who} uploads a {n}-byte PNG", who=WHO(), n=INT("n")))
def _(vtt: Vtt, who: str, n: int):
    upload_png_of_size(vtt, who, n, 0)


@when(rx("{who} uploads a different {n}-byte PNG", who=WHO(), n=INT("n")))
def _(vtt: Vtt, who: str, n: int):
    upload_png_of_size(vtt, who, n, 1)


@given(rx("{who} uploaded a {n}-byte PNG", who=WHO(), n=INT("n")))
def _(vtt: Vtt, who: str, n: int):
    upload_png_of_size(vtt, who, n, 0)
    assert vtt.reply.status == 201, f"upload failed: {vtt.reply.status} {vtt.reply.text}"


@given(rx("{who} disconnected", who=WHO()))
def _(vtt: Vtt, who: str):
    vtt.member(who).disconnect()


@given(rx("the server log recorded {event} for the chamber", event=QUOTED("event")))
def _(vtt: Vtt, event: str):
    expect_logged(vtt, event, vtt.current_chamber, LOG_WAIT_SECONDS, 0)


@then(rx("the server log records {event} for the chamber within {seconds} seconds", event=QUOTED("event"), seconds=NUM("seconds")))
def _(vtt: Vtt, event: str, seconds: float):
    expect_logged(vtt, event, vtt.current_chamber, seconds, vtt.log_mark)


@then(rx("the server log records {event} for chamber {name} within {seconds} seconds", event=QUOTED("event"), name=QUOTED("name"), seconds=NUM("seconds")))
def _(vtt: Vtt, event: str, name: str, seconds: float):
    expect_logged(vtt, event, chamber_named(vtt, name), seconds, 0)


@then(rx("the server log has no {event} for the chamber", event=QUOTED("event")))
def _(vtt: Vtt, event: str):
    expect_not_logged(vtt, event, vtt.current_chamber, vtt.log_mark)


@then(rx("the server log has no {event} for chamber {name}", event=QUOTED("event"), name=QUOTED("name")))
def _(vtt: Vtt, event: str, name: str):
    expect_not_logged(vtt, event, chamber_named(vtt, name), 0)


@given(rx("a chamber {name} that has been used and left idle", name=QUOTED("name")))
def _(vtt: Vtt, name: str):
    reply = vtt.create_chamber(name)
    assert reply.status == 201, f"chamber creation failed: {reply.status} {reply.text}"
    vtt.connected("Alice")
    added = vtt.post_op("Alice", objs.add_op(objs.note(x=1, y=2)))
    assert added.status == 200, f"op failed: {added.status} {added.text}"
    vtt.member("Alice").disconnect()


@given(rx("a chamber {name} with Bob connected", name=QUOTED("name")))
def _(vtt: Vtt, name: str):
    reply = vtt.create_chamber(name)
    assert reply.status == 201, f"chamber creation failed: {reply.status} {reply.text}"
    vtt.connected("Bob")


@when("Alice joins and connects to a new chamber")
def _(vtt: Vtt):
    reply = vtt.create_chamber(SECOND_CHAMBER)
    assert reply.status == 201, f"chamber creation failed: {reply.status} {reply.text}"
    vtt.connected("Alice")
