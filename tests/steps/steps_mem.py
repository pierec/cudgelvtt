"""Step definitions: mem."""

from pytest_bdd import given, then, when

from steps import images
from steps import objects as objs
from steps.members import ChamberAccess
from steps.raw_connection import RawConnection
from steps.rx import ENUM, INT, NUM, OWNER, POINT, QUOTED, WHO, owner_of, rx
from steps.metrics import CHAMBER_EVICTIONS, CHAMBER_LOADS, CHAMBER_UNLOADS, CHAMBERS_LOADED, LOADED_BYTES, expect_metric_rises, expect_metric_stays, expect_metrics_reach
from steps.steps_common import expect_applied, expect_rejected, post_applied, upload_recorded
from steps.vtt import Vtt

SECOND_CHAMBER = "Second"
SLOW_CHAMBER_BODY = b'{"name": "Slow"}'
TRICKLED_BODY_BYTES = 1000
TRICKLED_HEADER = b"X-Trickle: " + b"t" * 10000
UNPARSEABLE_REQUEST = b"NOT-A-REQUEST\r\n\r\n"
LEFTOVER_BYTES = b"x" * 10000
ANSWER_SECONDS = 5.0
SLOW_READER_RCVBUF = 4096


def chamber_named(vtt: Vtt, name: str) -> ChamberAccess:
    found = next((c for c in vtt.chambers if c.name == name), None)
    assert found is not None, f"no chamber named {name!r} was created"
    return found


def upload_png_of_size(vtt: Vtt, who: str, byte_count: int, seed: int) -> None:
    upload_recorded(vtt, who, images.png_of_size(byte_count, seed))


@when(rx("{who} adds a note with {n} characters of text", who=WHO(), n=INT("n")))
def _(vtt: Vtt, who: str, n: int):
    vtt.post_op(who, objs.add_op(objs.note(text="x" * n)))


@given(rx("{who} added a note with {n} characters of text", who=WHO(), n=INT("n")))
def _(vtt: Vtt, who: str, n: int):
    reply = post_applied(vtt, who, objs.add_op(objs.note(text="x" * n)))
    vtt.await_echo(reply.seq)


@given(rx("{who} added {count} notes with {n} characters of text each", who=WHO(), count=INT("count"), n=INT("n")))
def _(vtt: Vtt, who: str, count: int, n: int):
    reply = None
    for index in range(count):
        reply = post_applied(vtt, who, objs.add_op(objs.note(x=index * 10, text="x" * n)))
    if reply is not None:
        vtt.await_echo(reply.seq)


@given(rx("a note {nick} with {n} characters of text", nick=QUOTED("nick"), n=INT("n")))
def _(vtt: Vtt, nick: str, n: int):
    vtt.seed(nick, objs.note(text="x" * n))


@when(rx("{who} sets the text of {nick} to {n} characters", who=WHO(), nick=QUOTED("nick"), n=INT("n")))
def _(vtt: Vtt, who: str, nick: str, n: int):
    props = {**vtt.objects.object(nick)["props"], "text": "x" * n}
    vtt.post_op(who, vtt.objects.update_of(nick, {"props": props}))


@when(rx("{who} sends a batch adding {count} notes with {n} characters of text each", who=WHO(), count=INT("count"), n=INT("n")))
def _(vtt: Vtt, who: str, count: int, n: int):
    vtt.post_op(who, objs.batch_op([objs.add_op(objs.note(x=index * 10, text="x" * n)) for index in range(count)]))


@when(rx("{who} sends a batch adding a note with {n} characters of text, then deleting {nick}", who=WHO(), n=INT("n"), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, n: int, nick: str):
    vtt.post_op(who, objs.batch_op([objs.add_op(objs.note(text="x" * n)), objs.delete_op(vtt.objects.id_of(nick))]))


@when(rx("{who} adds a room with a {n}-character label", who=WHO(), n=INT("n")))
def _(vtt: Vtt, who: str, n: int):
    vtt.post_op(who, objs.add_op(objs.room(label="x" * n)))


@when("the server restarts configured with:")
def _(vtt: Vtt, datatable: list[list[str]]):
    assert vtt.server.stop() is not None, f"graceful shutdown hung and needed SIGKILL:\n{vtt.server.output}"
    for key, value in datatable:
        vtt.server.configure(key, value)
    vtt.server.start()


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


def open_raw(vtt: Vtt, rcvbuf: int | None = None, read_rate: float | None = None) -> RawConnection:
    vtt.server.ensure_started()
    connection = RawConnection(vtt.server.base, rcvbuf, read_rate)
    vtt.raw_connections.append(connection)
    return connection


def raw_connection(vtt: Vtt) -> RawConnection:
    assert vtt.raw_connections, "no connection has been opened by hand"
    return vtt.raw_connections[-1]


def request_head(connection: RawConnection, method: str, path: str, headers: dict[str, str] | None = None) -> bytes:
    fields = {"Host": connection.host} | (headers or {})
    return f"{method} {path} HTTP/1.1\r\n".encode() + b"".join(f"{name}: {value}\r\n".encode() for name, value in fields.items()) + b"\r\n"


def chamber_creation_head(connection: RawConnection, body_length: int) -> bytes:
    return request_head(connection, "POST", "/chambers", {"Content-Type": "application/json", "Content-Length": str(body_length)})


@when("a visitor opens a connection and sends nothing")
def _(vtt: Vtt):
    open_raw(vtt)


@when("a visitor sends a chamber creation that stops halfway through its body")
def _(vtt: Vtt):
    connection = open_raw(vtt)
    half = len(SLOW_CHAMBER_BODY) // 2
    assert connection.send(chamber_creation_head(connection, len(SLOW_CHAMBER_BODY)) + SLOW_CHAMBER_BODY[:half])


@when(rx("a visitor requests the landing page in {pieces} pieces, {gap} seconds apart", pieces=INT("pieces"), gap=NUM("gap")))
def _(vtt: Vtt, pieces: int, gap: float):
    connection = open_raw(vtt)
    connection.send_in_pieces(request_head(connection, "GET", "/"), pieces, gap)
    vtt.note_reply(connection.wait_response(ANSWER_SECONDS))


@when(rx("a visitor trickles a request head, one byte every {interval} seconds", interval=NUM("interval")))
def _(vtt: Vtt, interval: float):
    connection = open_raw(vtt)
    connection.trickle(f"GET / HTTP/1.1\r\nHost: {connection.host}\r\n".encode() + TRICKLED_HEADER, interval)


@when(rx("a visitor trickles a chamber creation body, one byte every {interval} seconds", interval=NUM("interval")))
def _(vtt: Vtt, interval: float):
    connection = open_raw(vtt)
    assert connection.send(chamber_creation_head(connection, TRICKLED_BODY_BYTES))
    connection.trickle(b"x" * TRICKLED_BODY_BYTES, interval)


@when(rx("{who} uploads a {n}-byte PNG in {pieces} pieces, {gap} seconds apart", who=WHO(), n=INT("n"), pieces=INT("pieces"), gap=NUM("gap")))
def _(vtt: Vtt, who: str, n: int, pieces: int, gap: float):
    """The head goes at once; the body follows in `pieces` pieces."""
    member = vtt.member(who)
    assert member.chamber is not None, f"{who} has not joined a chamber"
    path = f"{member.chamber.path}/img"
    content = images.png_of_size(n)
    connection = open_raw(vtt)
    headers = {"Cookie": member.cookies.header(path), "Content-Type": "image/png", "Content-Length": str(len(content))}
    assert connection.send(request_head(connection, "POST", path, headers))
    connection.send_in_pieces(content, pieces, gap)
    vtt.note_reply(connection.wait_response(ANSWER_SECONDS))


@given("a visitor's unparseable request was refused")
def _(vtt: Vtt):
    connection = open_raw(vtt)
    assert connection.send(UNPARSEABLE_REQUEST)
    connection.wait_answer(ANSWER_SECONDS)
    assert connection.status == 400, f"the unparseable request was answered with {connection.status}, not 400"


@when(rx("the visitor keeps sending, one byte every {interval} seconds", interval=NUM("interval")))
def _(vtt: Vtt, interval: float):
    raw_connection(vtt).trickle(LEFTOVER_BYTES, interval)


@when(rx("{who} downloads that upload at {rate} KB a second", who=WHO(), rate=NUM("rate")))
def _(vtt: Vtt, who: str, rate: float):
    """Read through a small receive buffer, so the server cannot hand the whole image to the kernel at once."""
    member = vtt.member(who)
    assert member.chamber is not None, f"{who} has not joined a chamber"
    assert vtt.last_upload is not None, "no upload has been made"
    path = f"{member.chamber.path}/img/{vtt.last_upload['reply'].json['file']}"
    connection = open_raw(vtt, rcvbuf=SLOW_READER_RCVBUF, read_rate=rate * 1000)
    assert connection.send(request_head(connection, "GET", path, {"Cookie": member.cookies.header(path)}))


@then(rx("the server closes the connection without a response within {seconds} seconds", seconds=NUM("seconds")))
def _(vtt: Vtt, seconds: float):
    connection = raw_connection(vtt)
    assert connection.wait_closed(connection.opened_at + seconds), f"the connection still takes bytes {seconds} seconds after it opened"
    assert not connection.received, f"the server answered before closing: {bytes(connection.received[:200])!r}"


@then(rx("the server closes the connection within {seconds} seconds of its answer", seconds=NUM("seconds")))
def _(vtt: Vtt, seconds: float):
    connection = raw_connection(vtt)
    assert connection.answered_at is not None, "the server never answered"
    assert connection.wait_closed(connection.answered_at + seconds), f"the connection still takes bytes {seconds} seconds after the answer"


@then(rx("the server cuts off the download within {seconds} seconds, before the whole image arrives", seconds=NUM("seconds")))
def _(vtt: Vtt, seconds: float):
    connection = raw_connection(vtt)
    closed = connection.wait_closed(connection.opened_at + seconds)
    length = connection.content_length
    assert connection.status == 200, f"the download was answered with {connection.status}"
    assert length is not None, "the download states no length"
    assert closed, f"the download is still open {seconds} seconds after it began, {len(connection.body)} of {length} bytes read"
    assert len(connection.body) < length, f"the whole image arrived ({length} bytes) before the connection closed"


def named_id(inner: dict) -> str:
    return inner["object"]["id"] if inner["type"] == "add" else inner["id"]


def holds(op: dict, change: str, object_id: str) -> bool:
    """Whether `op` holds an `add` or a `delete`, as `change` says, of `object_id`."""
    return any(inner["type"] == change and named_id(inner) == object_id for inner in objs.flattened([op]))


@given(rx("{who} sent a batch deleting {nick} and adding a note {other} at {at}", who=WHO(), nick=QUOTED("nick"), other=QUOTED("other"), at=POINT()))
def _(vtt: Vtt, who: str, nick: str, other: str, x: float, y: float):
    added = objs.note(x=x, y=y)
    added["id"] = vtt.objects.id_of(other)
    reply = post_applied(vtt, who, objs.batch_op([objs.delete_op(vtt.objects.id_of(nick)), objs.add_op(added)]))
    vtt.await_echo(reply.seq)


@when(rx("{who} reverts {owner} {change} of {nick}", who=WHO(), owner=OWNER(), change=ENUM("change", "add", "delete"), nick=QUOTED("nick")))
def _(vtt: Vtt, who: str, owner: str, change: str, nick: str):
    author, object_id = owner_of(who, owner), vtt.objects.id_of(nick)
    made = [posted.seq for posted in vtt.applied_ops(author) if holds(posted.op, change, object_id)]
    assert made, f"{author} has applied no {change} of {nick!r}"
    vtt.post_op(who, objs.revert_op(made[-1]))


@then(rx("the revert is {verdict}", verdict=ENUM("verdict", "applied", "refused as expired")))
def _(vtt: Vtt, verdict: str):
    if verdict == "applied":
        expect_applied(vtt.reply)
    else:
        expect_rejected(vtt.reply, 409, "revert_expired")


@then(rx("the estimated loaded bytes are at least {n}", n=INT("n")))
def _(vtt: Vtt, n: int):
    expect_metrics_reach(vtt.server, lambda metrics: metrics.value(LOADED_BYTES) >= n, f"{LOADED_BYTES} reaching {n}")
