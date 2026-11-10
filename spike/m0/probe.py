#!/usr/bin/env python3
"""Measure the M0 gate against a spike server: SSE latency, stalled clients, drops.

Starts its own server unless --url points at one, for example behind Caddy. With --threaded the
server is the threaded-transport spike, which speaks the product's `ops` and `events` routes.
"""

import argparse
import asyncio
import contextlib
import itertools
import json
import socket
import sqlite3
import statistics
import subprocess
import tempfile
import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit

STREAMS = 5
GATE_MS = 100.0
BLOCKED_SETTLE_SECONDS = 0.3
SMALL_EVENTS = 300
FLOOD_EVENTS = 200
FLOOD_PAYLOAD = 64 * 1024
OP_FLOOD_PAYLOAD = 60_000
NOTE_ID = "probe-note"
LARGE_SNAPSHOT_NOTES = 300
LOCK_HOLD_SECONDS = 0.6

op_numbers = itertools.count(1)
kept_connections: dict[tuple[str, int, str], tuple[asyncio.StreamReader, asyncio.StreamWriter]] = {}
keep_alive = False


@dataclass
class Target:
    host: str
    port: int
    chamber: str = ""
    cookie: str = ""

    @property
    def events_path(self) -> str:
        return f"/c/{self.chamber}/events" if self.chamber else "/events"

    @property
    def flood_payload(self) -> int:
        return OP_FLOOD_PAYLOAD if self.chamber else FLOOD_PAYLOAD

    def head(self, method: str, path: str) -> str:
        cookie = f"Cookie: {self.cookie}\r\n" if self.cookie else ""
        return f"{method} {path} HTTP/1.1\r\nHost: {self.host}\r\n{cookie}"


@dataclass
class Stream:
    reader: asyncio.StreamReader
    writer: asyncio.StreamWriter
    arrivals: dict[int, float] = field(default_factory=dict)
    task: asyncio.Task[None] | None = None


async def read_kept_body(reader: asyncio.StreamReader) -> bytes:
    length, chunked = 0, False

    while (line := (await reader.readline()).strip().lower()):
        if line.startswith(b"content-length:"):
            length = int(line.split(b":")[1])
        if line.startswith(b"transfer-encoding:") and b"chunked" in line:
            chunked = True

    if not chunked:
        return await reader.readexactly(length)

    body = b""
    while (size := int((await reader.readline()).strip() or b"0", 16)) > 0:
        body += await reader.readexactly(size)
        await reader.readline()
    await reader.readline()

    return body


async def request_kept(target: Target, method: str, path: str, body: bytes) -> str:
    """Sends on one connection that stays open, as a browser does."""
    key = (target.host, target.port, target.chamber)
    if key not in kept_connections:
        kept_connections[key] = await asyncio.open_connection(target.host, target.port)

    reader, writer = kept_connections[key]
    writer.write(f"{target.head(method, path)}Content-Length: {len(body)}\r\n\r\n".encode() + body)
    await writer.drain()
    await reader.readline()

    return (await read_kept_body(reader)).decode()


async def request(target: Target, method: str, path: str, body: bytes = b"") -> str:
    if keep_alive and method == "POST":
        return await request_kept(target, method, path, body)

    reader, writer = await asyncio.open_connection(target.host, target.port)
    head = f"{target.head(method, path)}Connection: close\r\nContent-Length: {len(body)}\r\n\r\n"
    writer.write(head.encode() + body)
    await writer.drain()

    response = await reader.read()
    writer.close()

    return response.split(b"\r\n\r\n", 1)[1].decode()


async def post_op(target: Target, op: dict[str, object]) -> int:
    body = await request(target, "POST", f"/c/{target.chamber}/ops", json.dumps({"op_id": f"probe-{next(op_numbers)}", **op}).encode())
    reply = json.loads(body[body.index("{") : body.rindex("}") + 1])

    return int(reply["seq"])


def note_props(payload: bytes) -> dict[str, object]:
    return {"text": payload.decode(), "color": "yellow", "size": 12}


async def add_note(target: Target, note_id: str, payload: bytes = b"") -> int:
    note = {"id": note_id, "kind": "note", "parent": "", "x": 0, "y": 0, "w": 100, "h": 50, "rot": 0, "props": note_props(payload)}
    return await post_op(target, {"type": "add", "object": note})


async def publish(target: Target, payload: bytes) -> int:
    if not target.chamber:
        return int(await request(target, "POST", "/publish", payload))

    return await post_op(target, {"type": "update", "id": NOTE_ID, "patch": {"props": note_props(payload)}})


async def stats(target: Target) -> dict[str, int]:
    text = await request(target, "GET", "/stats")
    return {key: int(value) for key, value in (pair.split("=") for pair in text.split())}


async def read_stream(stream: Stream) -> None:
    while True:
        line = await stream.reader.readline()
        if not line:
            return

        if line.startswith(b"id: "):
            stream.arrivals[int(line[4:])] = time.perf_counter()


async def open_stream(target: Target) -> Stream:
    reader, writer = await asyncio.open_connection(target.host, target.port, limit=1 << 22)
    writer.write(f"{target.head('GET', target.events_path)}\r\n".encode())
    await writer.drain()

    while (await reader.readline()).strip():
        pass

    while True:
        line = await reader.readline()
        if not line:
            raise ConnectionError("the stream ended before its snapshot")
        if line.startswith(b"event: snapshot"):
            break

    await reader.readline()

    stream = Stream(reader, writer)
    stream.task = asyncio.create_task(read_stream(stream))

    return stream


def open_stalled_client(target: Target) -> socket.socket:
    client = socket.socket()
    client.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 4096)
    client.connect((target.host, target.port))
    client.sendall(f"{target.head('GET', target.events_path)}\r\n".encode())

    return client


async def publish_series(target: Target, streams: list[Stream], count: int, size: int, gap: float) -> list[float]:
    latencies: list[float] = []
    payload = b"x" * size

    for _ in range(count):
        started = time.perf_counter()
        seq = await publish(target, payload)

        deadline = started + 5.0
        while not all(seq in stream.arrivals for stream in streams):
            if time.perf_counter() > deadline:
                raise TimeoutError(f"event {seq} missed the 5 s deadline")
            await asyncio.sleep(0.0002)

        latencies += [(stream.arrivals[seq] - started) * 1000 for stream in streams]
        await asyncio.sleep(gap)

    return latencies


def report(name: str, latencies: list[float]) -> bool:
    ordered = sorted(latencies)
    p50 = statistics.median(ordered)
    p99 = ordered[int(len(ordered) * 0.99)]
    worst = ordered[-1]
    passed = worst < GATE_MS

    over = sum(1 for latency in ordered if latency >= GATE_MS)
    print(f"{name}: n={len(ordered)} p50={p50:.2f}ms p99={p99:.2f}ms max={worst:.2f}ms over_gate={over} gate={'PASS' if passed else 'FAIL'}")
    return passed


async def wait_for(target: Target, name: str, predicate: Callable[[dict[str, int]], bool], timeout: float) -> dict[str, int]:
    deadline = time.perf_counter() + timeout

    while time.perf_counter() < deadline:
        current = await stats(target)
        if predicate(current):
            print(f"{name}: {current}")
            return current
        await asyncio.sleep(0.05)

    raise TimeoutError(f"{name}: not met within {timeout} s: {await stats(target)}")


async def send_is_blocked(target: Target) -> bool:
    if (await stats(target))["queued"] == 0:
        return False

    await asyncio.sleep(BLOCKED_SETTLE_SECONDS)
    return (await stats(target))["queued"] > 0


async def probe(target: Target, local: bool, small_events: int, flood: bool = False) -> bool:
    if target.chamber:
        await add_note(target, NOTE_ID)

    streams = [await open_stream(target) for _ in range(STREAMS)]
    passed = report("5 streams, small events", await publish_series(target, streams, small_events, 80, 0.003))

    if flood:
        stalled = open_stalled_client(target)
        await asyncio.sleep(BLOCKED_SETTLE_SECONDS)
        series = await publish_series(target, streams, FLOOD_EVENTS * FLOOD_PAYLOAD // target.flood_payload, target.flood_payload, 0.0)
        report(f"flood with stalled client (informational, {target.flood_payload} byte events)", series)
        stalled.close()

    if not local:
        return passed

    overflowed = open_stalled_client(target)
    await wait_for(target, "stalled client attached", lambda s: s["subscribers"] == 6, 2.0)
    flood = await publish_series(target, streams, FLOOD_EVENTS * FLOOD_PAYLOAD // target.flood_payload, target.flood_payload, 0.0)
    report(f"flood with stalled client (informational, {target.flood_payload} byte events)", flood)
    await wait_for(target, "stalled client dropped on overflow", lambda s: s["dropped_overflow"] == 1 and s["subscribers"] == 5, 2.0)
    overflowed.close()

    small_after = await publish_series(target, streams, 50, 80, 0.003)
    passed = report("small events after the drop", small_after) and passed

    timed_out = open_stalled_client(target)
    await wait_for(target, "second stalled client attached", lambda s: s["subscribers"] == 6, 2.0)

    while not await send_is_blocked(target):
        await publish_series(target, streams, 1, target.flood_payload, 0.0)
    print(f"send is blocked, publishing stops: {await stats(target)}")

    small_during = await publish_series(target, streams, 50, 80, 0.003)
    passed = report("small events while a send is blocked", small_during) and passed
    await wait_for(target, "stalled client dropped on send timeout", lambda s: s["dropped_timeout"] == 1 and s["subscribers"] == 5, 8.0)
    timed_out.close()

    streams[0].writer.close()
    await wait_for(target, "closed stream detected", lambda s: s["subscribers"] == 4, 2.0)

    replacement = await open_stream(target)
    await wait_for(target, "reconnect accepted", lambda s: s["subscribers"] == 5, 2.0)
    final = await publish_series(target, [*streams[1:], replacement], 50, 80, 0.003)
    passed = report("small events after a reconnect", final) and passed
    print(f"final stats: {await stats(target)}")

    return passed


def free_port() -> int:
    with socket.socket() as probe_socket:
        probe_socket.bind(("127.0.0.1", 0))
        return int(probe_socket.getsockname()[1])


def wait_for_port(port: int) -> None:
    deadline = time.perf_counter() + 5.0

    while time.perf_counter() < deadline:
        with socket.socket() as candidate:
            if candidate.connect_ex(("127.0.0.1", port)) == 0:
                return
        time.sleep(0.02)

    raise TimeoutError(f"server did not listen on {port}")


@contextlib.contextmanager
def running_server(binary: Path, database: str, mode: str, flush_ms: int) -> Iterator[tuple[Target, subprocess.Popen[bytes]]]:
    port = free_port()
    server = subprocess.Popen([str(binary), str(port), database, mode, str(flush_ms)])

    try:
        wait_for_port(port)
        yield Target("127.0.0.1", port), server
    finally:
        server.kill()
        server.wait(timeout=5)


@contextlib.contextmanager
def running_threaded_server(binary: Path, directory: str, chambers: int, flush_seconds: float, idle_unload_seconds: float = 900.0) -> Iterator[tuple[list[Target], subprocess.Popen[str]]]:
    port = free_port()
    arguments = [str(binary), str(port), directory, str(chambers), str(flush_seconds), "5", "20", str(idle_unload_seconds)]
    server = subprocess.Popen(arguments, stdout=subprocess.PIPE, text=True)
    assert server.stdout is not None

    try:
        targets: list[Target] = []
        for line in server.stdout:
            words = line.split()
            if words[:1] == ["chamber"]:
                targets.append(Target("127.0.0.1", port, words[1], words[2]))
            if words[:1] == ["listening"]:
                break

        yield targets, server
    finally:
        server.kill()
        server.wait(timeout=5)


async def publish_until_killed(target: Target, server: subprocess.Popen[bytes], kill_after: int) -> int:
    acknowledged = 0

    for _ in range(kill_after):
        acknowledged = int(await request(target, "POST", "/publish", b"x" * 80))

    server.kill()
    server.wait(timeout=5)

    return acknowledged


async def publish_ops_until_killed(target: Target, server: subprocess.Popen[str], kill_after: int) -> int:
    await add_note(target, NOTE_ID)
    acknowledged = 1

    for _ in range(kill_after):
        acknowledged = await publish(target, b"x" * 80)

    server.kill()
    server.wait(timeout=5)

    return acknowledged


def check_threaded_crash_prefix(binary: Path, directory: str, attempts: int) -> bool:
    passed = True

    for attempt in range(attempts):
        data = f"{directory}/crash-{attempt}"
        with running_threaded_server(binary, data, 1, 0.1) as (targets, server):
            acknowledged = asyncio.run(publish_ops_until_killed(targets[0], server, 500 + attempt * 137))

        connection = sqlite3.connect(f"{data}/chambers/{targets[0].chamber}/chamber.db")
        count, lowest, highest = connection.execute("SELECT COUNT(*), MIN(seq), MAX(seq) FROM ops").fetchone()
        connection.close()

        contiguous = count == 0 or (lowest == 1 and highest == count)
        passed = passed and contiguous and count <= acknowledged
        print(f"crash {attempt}: acknowledged={acknowledged} stored={count} lost={acknowledged - count} contiguous={contiguous}")

    return passed


async def flood_with_stalled_client(target: Target, finished: asyncio.Event) -> None:
    stalled = open_stalled_client(target)

    while not finished.is_set():
        await publish(target, b"x" * target.flood_payload)

    stalled.close()


async def join_repeatedly(target: Target, finished: asyncio.Event) -> None:
    joins = 0

    while not finished.is_set():
        reader, writer = await asyncio.open_connection(target.host, target.port, limit=1 << 26)
        writer.write(f"{target.head('GET', target.events_path)}\r\n".encode())
        await writer.drain()

        while not (await reader.readline()).startswith(b"data: "):
            pass

        writer.close()
        joins += 1

    print(f"  joined {joins} times")


def hold_database_lock(path: str, finished: asyncio.Event) -> Callable[[], None]:
    def hold() -> None:
        while not finished.is_set():
            connection = sqlite3.connect(path, isolation_level=None)
            connection.execute("BEGIN EXCLUSIVE")
            time.sleep(LOCK_HOLD_SECONDS)
            connection.execute("COMMIT")
            connection.close()
            time.sleep(0.05)

    return hold


async def load_repeatedly(target: Target, finished: asyncio.Event) -> None:
    statuses: dict[str, int] = {}
    slowest = 0.0

    while not finished.is_set():
        started = time.perf_counter()
        reader, writer = await asyncio.open_connection(target.host, target.port)
        writer.write(f"{target.head('GET', target.events_path)}\r\n".encode())
        await writer.drain()
        status = (await reader.readline()).decode().split(" ", 2)[1]
        writer.close()

        slowest = max(slowest, time.perf_counter() - started)
        statuses[status] = statuses.get(status, 0) + 1
        await asyncio.sleep(0.3)

    print(f"  loads answered {statuses}, slowest {slowest * 1000:.0f}ms")


async def series_beside(name: str, quiet: Target, streams: list[Stream], busy: Callable[[asyncio.Event], object], events: int) -> bool:
    finished = asyncio.Event()
    work = busy(finished)
    task = asyncio.ensure_future(work) if asyncio.iscoroutine(work) else asyncio.get_running_loop().run_in_executor(None, work)

    await asyncio.sleep(0.2)
    latencies = await publish_series(quiet, streams, events, 80, 0.003)
    finished.set()
    await task

    return report(name, latencies)


async def observe_isolation(quiet: Target, busy: Target, busy_database: str, events: int) -> bool:
    """Latency in one chamber while another chamber is made slow in each known way."""
    await add_note(quiet, NOTE_ID)
    await add_note(busy, NOTE_ID)
    streams = [await open_stream(quiet) for _ in range(STREAMS)]

    passed = report("quiet chamber alone", await publish_series(quiet, streams, events, 80, 0.003))
    passed = await series_beside("beside a flood with a stalled client", quiet, streams, lambda finished: flood_with_stalled_client(busy, finished), events) and passed

    for number in range(LARGE_SNAPSHOT_NOTES):
        await add_note(busy, f"large-{number}", b"x" * OP_FLOOD_PAYLOAD)
    passed = await series_beside(f"beside joins of a {LARGE_SNAPSHOT_NOTES * OP_FLOOD_PAYLOAD >> 20} MiB snapshot", quiet, streams, lambda finished: join_repeatedly(busy, finished), events) and passed

    if not busy_database:
        return passed

    while (await stats(quiet))["chambers_loaded"] > 1:
        await asyncio.sleep(0.1)

    def lock_and_load(finished: asyncio.Event) -> object:
        asyncio.get_running_loop().run_in_executor(None, hold_database_lock(busy_database, finished))
        return load_repeatedly(busy, finished)

    passed = await series_beside("beside loads against a locked database", quiet, streams, lock_and_load, events) and passed

    return passed


def check_crash_prefix(binary: Path, directory: str, attempts: int) -> bool:
    passed = True

    for attempt in range(attempts):
        database = f"{directory}/crash-{attempt}.db"
        with running_server(binary, database, "writebehind", 100) as (target, server):
            acknowledged = asyncio.run(publish_until_killed(target, server, 500 + attempt * 137))

        connection = sqlite3.connect(database)
        count, lowest, highest = connection.execute("SELECT COUNT(*), MIN(seq), MAX(seq) FROM ops").fetchone()
        connection.close()

        contiguous = count == 0 or (lowest == 1 and highest == count)
        passed = passed and contiguous and count <= acknowledged
        print(f"crash {attempt}: acknowledged={acknowledged} stored={count} lost={acknowledged - count} contiguous={contiguous}")

    return passed


async def last_stream_flushes(target: Target) -> bool:
    stream = await open_stream(target)
    await publish_series(target, [stream], 10, 80, 0.0)

    before = await stats(target)
    if before["flushed_seq"] != 0:
        print(f"flushed before the stream closed: {before}")
        return False

    stream.writer.close()
    await wait_for(target, "last stream closing flushed everything", lambda s: s["flushed_seq"] == 10, 2.0)

    return True


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", help="an already running server; only the latency series runs")
    parser.add_argument("--full", action="store_true", help="with --url, also run the stall and drop checks; needs a fresh server")
    parser.add_argument("--binary", default="out/spike-m0", type=Path)
    parser.add_argument("--small-events", default=SMALL_EVENTS, type=int)
    parser.add_argument("--checkpoint", default="background", choices=("inline", "background", "writebehind"))
    parser.add_argument("--durability", action="store_true", help="check write-behind crash and last-stream behavior instead")
    parser.add_argument("--threaded", action="store_true", help="probe the threaded-transport spike (out/spike-threaded)")
    parser.add_argument("--isolation", action="store_true", help="with --threaded, measure one chamber while another is made slow")
    parser.add_argument("--chamber", default="", help="with --url and --threaded, the chamber to use")
    parser.add_argument("--cookie", default="", help="with --url and --threaded, that chamber's session cookie")
    parser.add_argument("--busy-chamber", default="", help="with --url, a second chamber to make slow while the first is measured")
    parser.add_argument("--busy-cookie", default="", help="the second chamber's session cookie")
    parser.add_argument("--flood", action="store_true", help="with --url, also run the flood series, without the drop checks")
    parser.add_argument("--serve", action="store_true", help="with --threaded, start the server, print its chamber and wait")
    parser.add_argument("--keep-alive", action="store_true", help="publish over one connection instead of one per event")
    arguments = parser.parse_args()

    global keep_alive
    keep_alive = arguments.keep_alive

    if arguments.url:
        parts = urlsplit(arguments.url)
        target = Target(str(parts.hostname), int(parts.port or 80), arguments.chamber, arguments.cookie)

        if arguments.busy_chamber:
            busy = Target(target.host, target.port, arguments.busy_chamber, arguments.busy_cookie)
            return 0 if asyncio.run(observe_isolation(target, busy, "", arguments.small_events)) else 1

        return 0 if asyncio.run(probe(target, arguments.full, arguments.small_events, arguments.flood)) else 1

    if arguments.threaded:
        binary = Path("out/spike-threaded")

        with tempfile.TemporaryDirectory() as directory:
            if arguments.durability:
                passed = check_threaded_crash_prefix(binary, directory, 5)
                print(f"durability: {'PASS' if passed else 'FAIL'}")
                return 0 if passed else 1

            if arguments.isolation:
                with running_threaded_server(binary, directory, 2, 0.1, idle_unload_seconds=1.0) as (targets, _):
                    database = f"{directory}/chambers/{targets[1].chamber}/chamber.db"
                    return 0 if asyncio.run(observe_isolation(targets[0], targets[1], database, arguments.small_events)) else 1

            with running_threaded_server(binary, directory, 1, 0.1) as (targets, server):
                if arguments.serve:
                    print(f"--url http://127.0.0.1:{targets[0].port} --chamber {targets[0].chamber} --cookie '{targets[0].cookie}'", flush=True)
                    server.wait()
                    return 0

                return 0 if asyncio.run(probe(targets[0], True, arguments.small_events)) else 1

    with tempfile.TemporaryDirectory() as directory:
        if arguments.durability:
            passed = check_crash_prefix(arguments.binary, directory, 5)
            with running_server(arguments.binary, f"{directory}/last.db", "writebehind", 60_000) as (target, _):
                passed = asyncio.run(last_stream_flushes(target)) and passed
            print(f"durability: {'PASS' if passed else 'FAIL'}")
            return 0 if passed else 1

        with running_server(arguments.binary, f"{directory}/spike.db", arguments.checkpoint, 100) as (target, _):
            return 0 if asyncio.run(probe(target, True, arguments.small_events)) else 1


if __name__ == "__main__":
    raise SystemExit(main())
