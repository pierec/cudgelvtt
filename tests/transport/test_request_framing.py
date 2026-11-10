"""Request framing that once crashed odin-http or exhausted its memory (ADR 0008, 0013) leaves the server serving.

Not a scenario: the framing belongs to the transport library, so no feature file or spec ID covers it.
"""

import socket
from collections.abc import Iterator
from http.client import HTTPConnection
from pathlib import Path

import pytest

from steps.harness import HOST, ServerProcess, binary_path

READ_TIMEOUT_SECONDS = 5.0
MANY_CHUNKS = 20_000

FRAMINGS: dict[str, tuple[str, bytes]] = {
    "negative length": ("Content-Length: -1\r\n", b"hello"),
    "wrapped length": ("Content-Length: 18446744073709551615\r\n", b"hello"),
    "chunked with trailer": ("Transfer-Encoding: chunked\r\n", b"5\r\nhello\r\n0\r\nX-Note: a\r\n\r\n"),
    "many one-byte chunks": ("Transfer-Encoding: chunked\r\n", b"1\r\nx\r\n" * MANY_CHUNKS + b"0\r\n\r\n"),
    "chunk longer than its size": ("Transfer-Encoding: chunked\r\n", b"1\r\nxy\r\n0\r\n\r\n"),
}

TARGETS = {"GET /": "GET / HTTP/1.1", "OPTIONS *": "OPTIONS * HTTP/1.1"}

STREAMED_BYTES = 64 << 20
STREAM_BLOCK_BYTES = 1 << 20
MAX_RSS_BYTES = 32 << 20

# prefix, repeated unit, and whether the server must refuse the stream before it ends
STREAMS: dict[str, tuple[bytes, bytes, bool]] = {
    "endless trailers": (b"0\r\n", b"X-Note: " + b"t" * 1000 + b"\r\n", True),
    "long size lines": (b"", b"1;" + b"e" * 60_000 + b"\r\nx\r\n", True),
    "size lines under the cap": (b"", b"1;" + b"e" * 4000 + b"\r\nx\r\n", False),
}

CHAMBER_BODY = b'{"name":"x"}'


@pytest.fixture
def server(tmp_path: Path) -> Iterator[ServerProcess]:
    process = ServerProcess(binary_path(), tmp_path / "work")
    process.start()
    yield process
    process.close()


def send_raw(port: int, request: bytes) -> bytes:
    with socket.create_connection((HOST, port), timeout=READ_TIMEOUT_SECONDS) as connection:
        connection.sendall(request)
        received = b""

        while b"\r\n\r\n" not in received:
            try:
                data = connection.recv(65536)
            except (TimeoutError, ConnectionResetError):
                break
            if not data:
                break
            received += data

        return received


def landing_status(port: int) -> int:
    connection = HTTPConnection(HOST, port, timeout=READ_TIMEOUT_SECONDS)
    try:
        connection.request("GET", "/")
        return connection.getresponse().status
    finally:
        connection.close()


@pytest.mark.parametrize("target", TARGETS)
@pytest.mark.parametrize("framing", FRAMINGS)
def test_server_survives_framing(server: ServerProcess, target: str, framing: str) -> None:
    """Server keeps serving after a request with hostile framing."""
    framing_headers, body = FRAMINGS[framing]
    head = f"{TARGETS[target]}\r\nHost: {HOST}:{server.port}\r\n{framing_headers}\r\n"

    response = send_raw(server.port, head.encode() + body)

    assert response.startswith(b"HTTP/1.1 "), f"no response to {framing} on {target}: {response[:80]!r}\n{server.output}"
    assert server.running, f"server exited after {framing} on {target}:\n{server.output}"
    assert landing_status(server.port) == 200, f"server stopped answering after {framing} on {target}:\n{server.output}"


@pytest.mark.parametrize("target", TARGETS)
@pytest.mark.parametrize("stream", STREAMS)
def test_server_memory_stays_bounded(server: ServerProcess, target: str, stream: str) -> None:
    """Server memory stays bounded while a chunked body streams endless metadata."""
    prefix, unit, refused = STREAMS[stream]
    head = f"{TARGETS[target]}\r\nHost: {HOST}:{server.port}\r\nTransfer-Encoding: chunked\r\n\r\n"
    block = unit * (STREAM_BLOCK_BYTES // len(unit))

    sent = 0
    with socket.create_connection((HOST, server.port), timeout=READ_TIMEOUT_SECONDS) as connection:
        try:
            connection.sendall(head.encode() + prefix)
            while sent < STREAMED_BYTES:
                connection.sendall(block)
                sent += len(block)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            pass

    peak = peak_rss_bytes(server)

    assert peak < MAX_RSS_BYTES, f"server peaked at {peak >> 20} MiB after {sent >> 20} MiB of {stream} on {target}"
    if refused:
        assert sent < STREAMED_BYTES, f"server read all {sent >> 20} MiB of {stream} on {target} without refusing it"
    assert server.running, f"server exited after {stream} on {target}:\n{server.output}"
    assert landing_status(server.port) == 200, f"server stopped answering after {stream} on {target}:\n{server.output}"


def peak_rss_bytes(server: ServerProcess) -> int:
    assert server.proc is not None
    status = Path(f"/proc/{server.proc.pid}/status").read_text()
    kilobytes = next(line.split()[1] for line in status.splitlines() if line.startswith("VmHWM:"))
    return int(kilobytes) * 1024


@pytest.mark.parametrize("expectation", ["100-continue", "100-Continue"])
def test_expect_continue_reaches_handler(server: ServerProcess, expectation: str) -> None:
    """Server sends an interim 100, then the handler's response, to Expect: 100-continue."""
    with socket.create_connection((HOST, server.port), timeout=READ_TIMEOUT_SECONDS) as connection:
        connection.sendall(create_chamber_head(server, "HTTP/1.1", expectation))
        interim = connection.recv(65536)
        assert interim.startswith(b"HTTP/1.1 100 ") and interim.endswith(b"\r\n\r\n"), f"expected an interim 100, got {interim!r}"

        connection.sendall(CHAMBER_BODY)
        final = receive_all(connection)

    assert final.startswith(b"HTTP/1.1 201 "), f"expected the handler's 201, got {final[:80]!r}"


def test_expect_continue_skips_interim_for_http_1_0(server: ServerProcess) -> None:
    """Server answers an HTTP/1.0 Expect: 100-continue request without an interim 100."""
    with socket.create_connection((HOST, server.port), timeout=READ_TIMEOUT_SECONDS) as connection:
        connection.sendall(create_chamber_head(server, "HTTP/1.0", "100-continue") + CHAMBER_BODY)
        response = receive_all(connection)

    assert response.startswith(b"HTTP/1.1 201 "), f"expected only the handler's 201, got {response[:80]!r}"


def create_chamber_head(server: ServerProcess, version: str, expectation: str) -> bytes:
    return (
        f"POST /chambers {version}\r\nHost: {HOST}:{server.port}\r\nContent-Type: application/json\r\n"
        f"Content-Length: {len(CHAMBER_BODY)}\r\nExpect: {expectation}\r\nConnection: close\r\n\r\n"
    ).encode()


def receive_all(connection: socket.socket) -> bytes:
    received = b""
    try:
        while data := connection.recv(65536):
            received += data
    except TimeoutError:
        pass
    return received
