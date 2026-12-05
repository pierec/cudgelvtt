"""Step definitions: sync."""

import threading
import time
from collections.abc import Callable

import httpx2
import pytest
from pytest_bdd import given, then, when

from steps import objects as objs
from steps.harness import TOLERANCE, expect_close, expect_eventually
from steps.members import Member
from steps.rx import INT, POINT, QUOTED, WHO, rx
from steps.steps_common import RECEIVE_SECONDS, SETTLE_SECONDS, expect_applied, expect_fields, expect_op_event
from steps.vtt import Vtt

LARGE_NOTE_CHARACTERS = 60_000
STALLED_RECEIVE_BUFFER = 2048
RACING_NOTES = 200
STALL_OBSERVATION_SECONDS = 5.0
DELIVERY_SECONDS = 20.0
BULK_NOTES_SECONDS = 30.0
LINES_PER_BATCH = 500
ATTACHED_LINE_FREE_END = (50.0, 50.0)


@pytest.fixture
def added_notes() -> list[str]:
    """Ids of the notes added in bulk by the scenario, in the order they were applied."""
    return []


def post_notes(member: Member, count: int, text: str = "", on_applied: Callable[[], None] | None = None, deadline_seconds: float | None = None) -> list[str]:
    ids: list[str] = []
    deadline = None if deadline_seconds is None else time.monotonic() + deadline_seconds
    for index in range(count):
        assert deadline is None or time.monotonic() < deadline, f"{member.name} posted only {len(ids)} of {count} note(s) within {deadline_seconds} seconds: the server is slowed by a stalled subscriber"
        note = objs.note(x=index, y=0, text=text)
        try:
            reply = member.post_op(objs.add_op(note))
        except httpx2.TimeoutException as error:
            raise AssertionError(f"{member.name}'s op request hung after {len(ids)} note(s): {error}") from error
        expect_applied(reply)
        ids.append(note["id"])
        if on_applied is not None:
            on_applied()
    return ids


def stall(vtt: Vtt, who: str) -> None:
    connection = vtt.member(who).stream
    connection.limit_receive_buffer(STALLED_RECEIVE_BUFFER)
    connection.pause_reading()


def add_large_notes(vtt: Vtt, who: str, count: int, added_notes: list[str]) -> None:
    added_notes += post_notes(vtt.member(who), count, "x" * LARGE_NOTE_CHARACTERS, deadline_seconds=BULK_NOTES_SECONDS)


def op_events_after_snapshot(vtt: Vtt, who: str) -> list[dict]:
    return [event.data for event in vtt.member(who).stream.events_named("op")]


def added_ids(events: list[dict]) -> list[str]:
    return [e["op"]["object"]["id"] for e in events if e["op"]["type"] == "add"]


@then("the stream has content type \"text/event-stream\"")
def _(vtt: Vtt):
    assert vtt.reply.status == 200, f"the stream answered {vtt.reply.status}"
    assert vtt.reply.content_type == "text/event-stream", f"content type is {vtt.reply.headers.get('content-type')!r}"


@then("the response is status 200 with a numeric seq")
def _(vtt: Vtt):
    expect_applied(vtt.reply)


@then(rx("{who}'s snapshot has seq {seq}", who=WHO(), seq=INT("seq")))
def _(vtt: Vtt, who: str, seq: int):
    actual = vtt.member(who).snapshot["seq"]
    assert actual == seq and isinstance(actual, int), f"{who}'s snapshot has seq {actual!r}, expected {seq}"


@when(rx("{who} reconnects with Last-Event-ID {last}", who=WHO(), last=INT("last")))
def _(vtt: Vtt, who: str, last: int):
    for connection in vtt.member(who).live_connections:
        connection.close()
    vtt.connect(who, headers={"Last-Event-ID": str(last)})


@then(rx("{who}'s snapshot has the client id from the first connection", who=WHO()))
def _(vtt: Vtt, who: str):
    member = vtt.member(who)
    assert len(member.connections) >= 2, f"{who} has not reconnected"
    first = member.first_stream.snapshot["client_id"]
    assert first, "the first snapshot carries no client id"
    assert member.stream.snapshot["client_id"] == first, "the reconnect snapshot has a different client id"


@when(rx("{who} submits {n} notes while {other} connects", who=WHO(), n=INT("n"), other=WHO("other")))
def _(vtt: Vtt, added_notes: list[str], who: str, n: int, other: str):
    vtt.joined(other)
    author = vtt.member(who)
    first_applied = threading.Event()
    failures: list[BaseException] = []

    def submit() -> None:
        try:
            added_notes.extend(post_notes(author, n, on_applied=first_applied.set))
        except BaseException as error:
            failures.append(error)
            first_applied.set()

    poster = threading.Thread(target=submit, daemon=True)
    poster.start()
    first_applied.wait(RECEIVE_SECONDS)
    vtt.connect(other)
    poster.join(DELIVERY_SECONDS)

    assert not poster.is_alive(), f"{who} did not finish submitting {n} notes"
    assert not failures, f"{who} failed to submit: {failures[0]!r}"
    assert len(added_notes) == n


@then(rx("every note appears exactly once across {who}'s snapshot and later events", who=WHO()))
def _(vtt: Vtt, added_notes: list[str], who: str):
    stream = vtt.member(who).stream
    snapshot = stream.snapshot

    def delivered() -> bool:
        seen = {o["id"] for o in snapshot["objects"]} | set(added_ids(op_events_after_snapshot(vtt, who)))
        return set(added_notes) <= seen

    expect_eventually(delivered, DELIVERY_SECONDS, f"{who} receiving all {len(added_notes)} notes")
    time.sleep(SETTLE_SECONDS)

    events = op_events_after_snapshot(vtt, who)
    seen = [o["id"] for o in snapshot["objects"]] + added_ids(events)
    duplicates = sorted({i for i in seen if seen.count(i) > 1})
    assert not duplicates, f"{len(duplicates)} note(s) appear more than once"
    assert sorted(seen) == sorted(added_notes), f"{who} saw {len(seen)} object(s), expected {len(added_notes)}"

    seqs = [e["seq"] for e in events]
    assert seqs == list(range(snapshot["seq"] + 1, snapshot["seq"] + 1 + len(seqs))), "events after the snapshot are not the next seqs in order"
    assert snapshot["seq"] + len(seqs) == len(added_notes), "the snapshot and events do not cover every seq"


@then(rx("{who}'s op event has an SSE id equal to its seq", who=WHO()))
def _(vtt: Vtt, who: str):
    event = expect_op_event(vtt, who)
    assert event.id != "", "the op event has no SSE id"
    assert event.id == str(event.data["seq"]), f"SSE id {event.id!r} differs from seq {event.data['seq']!r}"


@then(rx("{who} receives seqs {first} through {last} in order", who=WHO(), first=INT("first"), last=INT("last")))
def _(vtt: Vtt, who: str, first: int, last: int):
    stream = vtt.member(who).stream
    expected = list(range(first, last + 1))
    expect_eventually(lambda: len(stream.events_named("op", since_mark=True)) >= len(expected), RECEIVE_SECONDS, f"{who} receiving {len(expected)} op events")
    time.sleep(SETTLE_SECONDS)

    events = stream.events_named("op", since_mark=True)
    assert [e.data["seq"] for e in events] == expected
    assert [e.id for e in events] == [str(seq) for seq in expected], "SSE ids differ from seqs"


@then(rx("{who}'s op event has fields {fields}", who=WHO(), fields=QUOTED("fields")))
def _(vtt: Vtt, who: str, fields: str):
    expect_fields(expect_op_event(vtt, who).data, fields, "the op event")


@then(rx("{who}'s op event has empty effects", who=WHO()))
def _(vtt: Vtt, who: str):
    data = expect_op_event(vtt, who).data
    assert data.get("effects") == [], f"effects are {data.get('effects')!r}"


@then(rx("{who}'s op event has empty deleted", who=WHO()))
def _(vtt: Vtt, who: str):
    data = expect_op_event(vtt, who).data
    assert data.get("deleted") == [], f"deleted ids are {data.get('deleted')!r}"


@then(rx("{who}'s stream has received at least {n} comment lines", who=WHO(), n=INT("n")))
def _(vtt: Vtt, who: str, n: int):
    stream = vtt.member(who).stream
    handshake_done = stream.events[0].received_at
    received = [text for at, text in stream.comments if at > handshake_done]
    assert len(received) >= n, f"{who}'s stream received {len(received)} comment line(s) after the snapshot, expected at least {n}"


@when(rx("{who} stops reading the stream", who=WHO()))
def _(vtt: Vtt, who: str):
    stall(vtt, who)


@when(rx("{who} adds {n} large notes", who=WHO(), n=INT("n")))
def _(vtt: Vtt, added_notes: list[str], who: str, n: int):
    add_large_notes(vtt, who, n, added_notes)


@then(rx("{who} receives all {n} notes", who=WHO(), n=INT("n")))
def _(vtt: Vtt, added_notes: list[str], who: str, n: int):
    assert len(added_notes) == n, f"{len(added_notes)} notes were added, expected {n}"
    stream = vtt.member(who).stream
    expect_eventually(lambda: len(added_ids(op_events_after_snapshot(vtt, who))) >= n, DELIVERY_SECONDS, f"{who} receiving {n} notes")
    assert added_ids(op_events_after_snapshot(vtt, who)) == added_notes, f"{who} received different notes than were added"
    assert not stream.closed, f"{who}'s stream was closed"


@given(rx("{who} was dropped for stalling", who=WHO()))
def _(vtt: Vtt, added_notes: list[str], who: str):
    stalled = vtt.member(who).stream
    stall(vtt, who)
    add_large_notes(vtt, "Alice", 400, added_notes)
    stalled.resume_reading()
    stalled.wait_until(lambda c: c.closed, STALL_OBSERVATION_SECONDS, f"the server closing {who}'s stalled stream")


@then(rx("{who}'s snapshot contains every note {author} added", who=WHO(), author=WHO("author")))
def _(vtt: Vtt, added_notes: list[str], who: str, author: str):
    assert added_notes, f"{author} has added no notes"
    snapshot = vtt.member(who).snapshot
    ids = {o["id"] for o in snapshot["objects"]}
    missing = [i for i in added_notes if i not in ids]
    assert not missing, f"{who}'s snapshot lacks {len(missing)} of {len(added_notes)} note(s)"


@given(rx("{n} lines attached to {nick}", n=INT("n"), nick=QUOTED("nick")))
def _(vtt: Vtt, n: int, nick: str):
    """Seeded in batches, so thousands of lines take a few dozen requests, each under the op body limit ([MEM-1b])."""
    target = vtt.objects.id_of(nick)
    author = vtt.helper.name
    reply = None
    for first in range(0, n, LINES_PER_BATCH):
        count = min(LINES_PER_BATCH, n - first)
        lines = [objs.line(points=[objs.attached_end(target), objs.free_end(*ATTACHED_LINE_FREE_END)]) for _ in range(count)]
        reply = vtt.post_op(author, objs.batch_op([objs.add_op(line) for line in lines]))
        expect_applied(reply)
    if reply is not None and reply.seq is not None:
        vtt.await_echo(reply.seq)


@when(rx("{who} tries to delete {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    vtt.post_op(who, objs.delete_op(vtt.objects.id_of(nick)))


def batch_event_ops(vtt: Vtt, who: str) -> list[dict]:
    """The ops of the first batch event `who` received since the scenario's `When`."""
    data = expect_op_event(vtt, who).data
    op = data["op"]
    assert op["type"] == "batch", f"{who}'s op event is not a batch: {op}"
    return op["ops"]


@when(rx("{who} sends a batch deleting {nick} and {other}", who=WHO(), nick=QUOTED("nick"), other=QUOTED("other")))
def _(vtt: Vtt, who: str, nick: str, other: str):
    vtt.post_op(who, objs.batch_op([objs.delete_op(vtt.objects.id_of(nick)), objs.delete_op(vtt.objects.id_of(other))]))


@when(rx("{who} sends a batch adding notes {nick} and {other} without a z", who=WHO(), nick=QUOTED("nick"), other=QUOTED("other")))
def _(vtt: Vtt, who: str, nick: str, other: str):
    adds = []
    for index, name in enumerate((nick, other)):
        note = objs.note(x=index * 50, y=0, omit=("z",))
        note["id"] = vtt.objects.id_of(name)
        adds.append(objs.add_op(note))
    vtt.post_op(who, objs.batch_op(adds))


@then(rx("{who}'s op event holds the adds of {nick} and {other}", who=WHO(), nick=QUOTED("nick"), other=QUOTED("other")))
def _(vtt: Vtt, who: str, nick: str, other: str):
    ops = batch_event_ops(vtt, who)
    added = [(op["type"], op.get("object", {}).get("id")) for op in ops]
    expected = [("add", vtt.objects.id_of(nick)), ("add", vtt.objects.id_of(other))]
    assert added == expected, f"{who}'s batch event holds {added}, expected the adds of {nick!r} then {other!r}"


@then(rx("{who}'s op event holds only an update of {nick}", who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, nick: str):
    ops = batch_event_ops(vtt, who)
    held = [(op["type"], op.get("id")) for op in ops]
    assert held == [("update", vtt.objects.id_of(nick))], f"{who}'s batch event holds {held}, expected only an update of {nick!r}"


@then(rx("the delete of {target} in {who}'s op event unparents {nick} to {at}", target=QUOTED("target"), who=WHO(), nick=QUOTED("nick"), at=POINT()))
def _(vtt: Vtt, target: str, who: str, nick: str, x: float, y: float):
    ops = batch_event_ops(vtt, who)
    target_id = vtt.objects.id_of(target)
    delete = next((op for op in ops if op["type"] == "delete" and op["id"] == target_id), None)
    assert delete is not None, f"{who}'s batch event holds no delete of {target!r}: {ops}"
    effects = [effect for effect in delete.get("effects", []) if effect["id"] == vtt.objects.id_of(nick)]
    assert len(effects) == 1, f"the delete of {target!r} carries no single effect on {nick!r}: {delete}"
    patch = effects[0]["patch"]
    assert patch.get("parent") == "", f"the effect on {nick!r} does not unparent it: {patch}"
    expect_close(patch["x"], x, f"{nick} x", TOLERANCE)
    expect_close(patch["y"], y, f"{nick} y", TOLERANCE)


@then(rx("the delete of {target} in {who}'s op event deletes {nick}", target=QUOTED("target"), who=WHO(), nick=QUOTED("nick")))
def _(vtt: Vtt, target: str, who: str, nick: str):
    ops = batch_event_ops(vtt, who)
    target_id = vtt.objects.id_of(target)
    delete = next((op for op in ops if op["type"] == "delete" and op["id"] == target_id), None)
    assert delete is not None, f"{who}'s batch event holds no delete of {target!r}: {ops}"
    deleted = delete.get("deleted", [])
    assert vtt.objects.id_of(nick) in deleted, f"the delete of {target!r} carries deleted ids {deleted!r}, expected {nick!r}"


@then(rx("{who}'s op event gives {nick} z {z} and {other} z {other_z}", who=WHO(), nick=QUOTED("nick"), z=INT("z"), other=QUOTED("other"), other_z=INT("other_z")))
def _(vtt: Vtt, who: str, nick: str, z: int, other: str, other_z: int):
    ops = batch_event_ops(vtt, who)
    given = {op["object"]["id"]: op["object"].get("z") for op in ops if op["type"] == "add"}
    expected = {vtt.objects.id_of(nick): z, vtt.objects.id_of(other): other_z}
    assert given == expected, f"{who}'s batch event assigns z {given}, expected {expected}"
