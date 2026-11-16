"""Step definitions: mem."""

from pytest_bdd import given, then, when

from steps import images
from steps import objects as objs
from steps.members import ChamberAccess
from steps.rx import INT, NUM, QUOTED, WHO, rx
from steps.metrics import CHAMBER_EVICTIONS, CHAMBER_LOADS, CHAMBER_UNLOADS, CHAMBERS_LOADED, expect_metric_rises, expect_metric_stays
from steps.steps_common import upload_recorded
from steps.vtt import Vtt

SECOND_CHAMBER = "Second"


def chamber_named(vtt: Vtt, name: str) -> ChamberAccess:
    found = next((c for c in vtt.chambers if c.name == name), None)
    assert found is not None, f"no chamber named {name!r} was created"
    return found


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


@then(rx("the chamber is unloaded within {seconds} seconds", seconds=NUM("seconds")))
def _(vtt: Vtt, seconds: float):
    expect_metric_rises(vtt.server, vtt.metrics_mark, CHAMBER_UNLOADS, seconds)


@then("the chamber is not unloaded")
def _(vtt: Vtt):
    expect_metric_stays(vtt.server, vtt.metrics_mark, CHAMBER_UNLOADS, CHAMBERS_LOADED, 1)


@then(rx("the chamber is loaded within {seconds} seconds", seconds=NUM("seconds")))
def _(vtt: Vtt, seconds: float):
    expect_metric_rises(vtt.server, vtt.metrics_mark, CHAMBER_LOADS, seconds)


@then(rx("chamber {name} is evicted within {seconds} seconds", name=QUOTED("name"), seconds=NUM("seconds")))
def _(vtt: Vtt, name: str, seconds: float):
    chamber_named(vtt, name)
    expect_metric_rises(vtt.server, vtt.metrics_mark, CHAMBER_EVICTIONS, seconds)


@then(rx("chamber {name} is not evicted", name=QUOTED("name")))
def _(vtt: Vtt, name: str):
    chamber_named(vtt, name)
    expect_metric_stays(vtt.server, vtt.metrics_mark, CHAMBER_EVICTIONS, CHAMBERS_LOADED, len(vtt.chambers))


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
