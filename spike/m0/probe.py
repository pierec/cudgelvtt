#!/usr/bin/env python3
"""Measure the M0 gate against the spike server: SSE latency, stalled clients, drops.

Starts its own server unless --url points at one, for example behind Caddy.
"""

import argparse
import asyncio
import socket
import statistics
import subprocess
import tempfile
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit

STREAMS = 5
GATE_MS = 100.0
SMALL_EVENTS = 300
FLOOD_EVENTS = 200
FLOOD_PAYLOAD = 64 * 1024


@dataclass
class Target:
    host: str
    port: int


@dataclass
class Stream:
    reader: asyncio.StreamReader
    writer: asyncio.StreamWriter
    arrivals: dict[int, float] = field(default_factory=dict)
    task: asyncio.Task[None] | None = None


async def request(target: Target, method: str, path: str, body: bytes = b"") -> str:
    reader, writer = await asyncio.open_connection(target.host, target.port)
    head = f"{method} {path} HTTP/1.1\r\nHost: {target.host}\r\nConnection: close\r\nContent-Length: {len(body)}\r\n\r\n"
    writer.write(head.encode() + body)
    await writer.drain()

    response = await reader.read()
    writer.close()

    return response.split(b"\r\n\r\n", 1)[1].decode()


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
    writer.write(f"GET /events HTTP/1.1\r\nHost: {target.host}\r\n\r\n".encode())
    await writer.drain()

    while (await reader.readline()).strip():
        pass

    assert (await reader.readline()).startswith(b"event: snapshot")
    await reader.readline()
    await reader.readline()

    stream = Stream(reader, writer)
    stream.task = asyncio.create_task(read_stream(stream))

    return stream


def open_stalled_client(target: Target) -> socket.socket:
    client = socket.socket()
    client.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 4096)
    client.connect((target.host, target.port))
    client.sendall(f"GET /events HTTP/1.1\r\nHost: {target.host}\r\n\r\n".encode())

    return client


async def publish_series(target: Target, streams: list[Stream], count: int, size: int, gap: float) -> list[float]:
    latencies: list[float] = []
    payload = b"x" * size

    for _ in range(count):
        started = time.perf_counter()
        seq = int(await request(target, "POST", "/publish", payload))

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


async def probe(target: Target, local: bool, small_events: int) -> bool:
    streams = [await open_stream(target) for _ in range(STREAMS)]
    passed = report("5 streams, small events", await publish_series(target, streams, small_events, 80, 0.003))

    if not local:
        return passed

    overflowed = open_stalled_client(target)
    await wait_for(target, "stalled client attached", lambda s: s["subscribers"] == 6, 2.0)
    flood = await publish_series(target, streams, FLOOD_EVENTS, FLOOD_PAYLOAD, 0.0)
    report("flood with stalled client (informational, 64 KiB events)", flood)
    await wait_for(target, "stalled client dropped on overflow", lambda s: s["dropped_overflow"] == 1 and s["subscribers"] == 5, 2.0)
    overflowed.close()

    small_after = await publish_series(target, streams, 50, 80, 0.003)
    passed = report("small events after the drop", small_after) and passed

    timed_out = open_stalled_client(target)
    await wait_for(target, "second stalled client attached", lambda s: s["subscribers"] == 6, 2.0)

    while (await stats(target))["queued"] == 0:
        await publish_series(target, streams, 1, FLOOD_PAYLOAD, 0.0)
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


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", help="an already running server; only the latency series runs")
    parser.add_argument("--binary", default="out/spike-m0", type=Path)
    parser.add_argument("--small-events", default=SMALL_EVENTS, type=int)
    parser.add_argument("--checkpoint", default="background", choices=("inline", "background"))
    arguments = parser.parse_args()

    if arguments.url:
        parts = urlsplit(arguments.url)
        return 0 if asyncio.run(probe(Target(str(parts.hostname), int(parts.port or 80)), False, arguments.small_events)) else 1

    port = free_port()
    with tempfile.TemporaryDirectory() as directory:
        server = subprocess.Popen([str(arguments.binary), str(port), f"{directory}/spike.db", arguments.checkpoint])
        try:
            wait_for_port(port)
            return 0 if asyncio.run(probe(Target("127.0.0.1", port), True, arguments.small_events)) else 1
        finally:
            server.terminate()
            print(f"server exit code: {server.wait(timeout=5)}")


if __name__ == "__main__":
    raise SystemExit(main())
