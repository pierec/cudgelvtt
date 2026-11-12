#!/usr/bin/env -S uv run
"""M2 physical gate: kill -9 a server mid-session, restart it, and check what survived.

Each run posts notes as fast as one member can while another stream is subscribed,
kills the server with SIGKILL, restarts it on the same data directory, and checks
that the op log is a consistent seq prefix starting at 1, the objects projection
and the restarted snapshot agree with it, and the lost ops span at most about
one `flush_interval_seconds`.
"""

import argparse
import http.client
import http.cookiejar
import json
import os
import signal
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Iterator

ROOT = Path(__file__).resolve().parents[1]
BINARY = ROOT / "out" / "cudgelvtt"
sys.path.insert(0, str(ROOT / "tests"))

from steps import objects as objs  # noqa: E402

FLUSH_SLACK_SECONDS = 0.25
START_TIMEOUT_SECONDS = 10.0


@dataclass
class Server:
    proc: subprocess.Popen[bytes]
    port: int

    def url(self, path: str) -> str:
        return f"http://127.0.0.1:{self.port}{path}"


@dataclass
class Chamber:
    id: str
    obol: str


@dataclass
class Outcome:
    acked: int
    stored: int
    contiguous: bool
    objects: int
    snapshot_seq: int
    lost: int
    lost_span: float

    def passed(self, flush: float) -> bool:
        consistent = self.contiguous and self.objects == self.stored and self.snapshot_seq == self.stored
        return consistent and self.stored <= self.acked and self.lost_span <= flush + FLUSH_SLACK_SECONDS


class Ports:
    """A fresh port per start: rebinding a just-killed port can be slow (ADR 0002)."""

    def __init__(self, first: int) -> None:
        self.next = first

    def take(self) -> int:
        self.next += 1
        return self.next - 1


@contextmanager
def server(workdir: Path, port: int, flush: float) -> Iterator[Server]:
    env = {
        **os.environ,
        "VTT_LISTEN_HOST": "127.0.0.1",
        "VTT_LISTEN_PORT": str(port),
        "VTT_DATA_DIR": str(workdir / "data"),
        "VTT_FLUSH_INTERVAL_SECONDS": str(flush),
    }
    with open(workdir / "server.log", "ab") as log:
        proc = subprocess.Popen([str(BINARY)], cwd=workdir, env=env, stdout=log, stderr=subprocess.STDOUT)

    try:
        running = Server(proc, port)
        wait_until_serving(running, workdir)
        yield running
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()


def wait_until_serving(running: Server, workdir: Path) -> None:
    deadline = time.monotonic() + START_TIMEOUT_SECONDS
    while time.monotonic() < deadline:
        if running.proc.poll() is not None:
            raise RuntimeError(f"server exited with {running.proc.returncode}; see {workdir / 'server.log'}")
        try:
            connection = http.client.HTTPConnection("127.0.0.1", running.port, timeout=1)
            connection.request("GET", "/")
            connection.getresponse().read()
            return
        except OSError:
            time.sleep(0.05)
    raise RuntimeError(f"server did not start on port {running.port}")


def member() -> tuple[urllib.request.OpenerDirector, http.cookiejar.CookieJar]:
    jar = http.cookiejar.CookieJar()
    return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar)), jar


def post(client: urllib.request.OpenerDirector, url: str, body: dict) -> dict:
    request = urllib.request.Request(url, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
    with client.open(request, timeout=5) as response:
        return json.loads(response.read())


def subscribe(running: Server, chamber: Chamber, jar: http.cookiejar.CookieJar) -> None:
    cookie = "; ".join(f"{c.name}={c.value}" for c in jar)
    connection = http.client.HTTPConnection("127.0.0.1", running.port, timeout=30)
    try:
        connection.request("GET", f"/c/{chamber.id}/events", headers={"Cookie": cookie})
        response = connection.getresponse()
        while response.read(4096):
            pass
    except OSError:
        pass


def join(running: Server, client: urllib.request.OpenerDirector, chamber: Chamber, name: str) -> None:
    post(client, running.url("/join"), {"obol": chamber.obol})
    post(client, running.url(f"/c/{chamber.id}/name"), {"name": name})


def snapshot_seq(running: Server, chamber: Chamber) -> int:
    client, _ = member()
    join(running, client, chamber, "Bob")
    with client.open(running.url(f"/c/{chamber.id}/events"), timeout=5) as response:
        for raw in response:
            line = raw.decode().strip()
            if line.startswith("data:"):
                return json.loads(line.removeprefix("data:"))["seq"]
    raise RuntimeError("the restarted server sent no snapshot")


def post_until_killed(running: Server, chamber: Chamber, client: urllib.request.OpenerDirector, seconds: float) -> tuple[list[tuple[float, int]], float]:
    acked: list[tuple[float, int]] = []
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        reply = post(client, running.url(f"/c/{chamber.id}/ops"), objs.add_op(objs.note(x=1, y=2)))
        acked.append((time.monotonic(), reply["seq"]))

    killed_at = time.monotonic()
    running.proc.send_signal(signal.SIGKILL)
    running.proc.wait()
    return acked, killed_at


def stored_state(workdir: Path, chamber: Chamber) -> tuple[list[int], int]:
    database = workdir / "data" / "chambers" / chamber.id / "chamber.db"
    if not database.exists():
        raise RuntimeError(f"{database} is missing")

    connection = sqlite3.connect(database)
    try:
        seqs = [row[0] for row in connection.execute("SELECT seq FROM ops ORDER BY seq")]
        objects = connection.execute("SELECT count(*) FROM objects").fetchone()[0]
    finally:
        connection.close()
    return seqs, objects


def run(ports: Ports, scratch: Path, flush: float, seconds: float) -> Outcome:
    workdir = Path(tempfile.mkdtemp(prefix="crash-gate-", dir=scratch))
    client, jar = member()

    with server(workdir, ports.take(), flush) as running:
        created = post(client, running.url("/chambers"), {"name": "Crash"})
        chamber = Chamber(created["id"], created["obol"])
        join(running, client, chamber, "Alice")
        threading.Thread(target=subscribe, args=(running, chamber, jar), daemon=True).start()
        acked, killed_at = post_until_killed(running, chamber, client, seconds)

    with server(workdir, ports.take(), flush) as running:
        seqs, objects = stored_state(workdir, chamber)
        restarted_seq = snapshot_seq(running, chamber)

    lost = [(at, seq) for at, seq in acked if seq > len(seqs)]
    return Outcome(
        acked=acked[-1][1],
        stored=len(seqs),
        contiguous=seqs == list(range(1, len(seqs) + 1)),
        objects=objects,
        snapshot_seq=restarted_seq,
        lost=len(lost),
        lost_span=killed_at - lost[0][0] if lost else 0.0,
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--flush", type=float, nargs="+", default=[0.1, 1.0], help="flush_interval_seconds values to try")
    parser.add_argument("--seconds", type=float, nargs="+", default=[1.5, 3.2], help="how long to post before the kill")
    parser.add_argument("--port", type=int, default=18940, help="first port to use; each start takes the next one")
    args = parser.parse_args()

    if not BINARY.exists():
        parser.error(f"{BINARY} is missing; run make build")

    ports = Ports(args.port)
    results: list[bool] = []
    with tempfile.TemporaryDirectory(prefix="crash-gate-") as scratch:
        for flush in args.flush:
            for seconds in args.seconds:
                outcome = run(ports, Path(scratch), flush, seconds)
                passed = outcome.passed(flush)
                results.append(passed)
                print(
                    f"flush={flush}s, kill after {seconds}s: acked {outcome.acked}, stored seqs 1..{outcome.stored} "
                    f"(contiguous={outcome.contiguous}, objects={outcome.objects}, snapshot seq={outcome.snapshot_seq}), "
                    f"lost {outcome.lost} spanning {outcome.lost_span * 1000:.0f} ms -> {'PASS' if passed else 'FAIL'}"
                )

    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
