"""Request framing that once crashed odin-http or exhausted its memory (ADR 0008, 0013) leaves the server serving.

Not a scenario: the framing belongs to the transport library, so no feature file or spec ID covers it.
"""

import select
import socket
from collections.abc import Iterator
from io import BufferedReader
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


def chunked_request(server: ServerProcess, body: bytes, extra_headers: str = "", target: str = "/chambers") -> bytes:
    head = (
        f"POST {target} HTTP/1.1\r\nHost: {HOST}:{server.port}\r\nContent-Type: application/json\r\n"
        f"Transfer-Encoding: chunked\r\n{extra_headers}\r\n"
    )
    return head.encode() + body


def read_response(reader: BufferedReader) -> bytes:
    """One response with a Content-Length, leaving whatever follows it unread."""
    head = b""
    while not head.endswith(b"\r\n\r\n"):
        line = reader.readline()
        assert line, f"connection closed before a full head: {head!r}"
        head += line

    length = next(int(line.split(b":")[1]) for line in head.lower().split(b"\r\n") if line.startswith(b"content-length:"))

    return head + reader.read(length)


TWO_CHUNKS = b'7\r\n{"name"\r\n5\r\n:"x"}\r\n0\r\n\r\n'


def test_chunked_body_creates_a_chamber(server: ServerProcess) -> None:
    """Server reads a JSON body sent in two chunks."""
    response = send_raw(server.port, chunked_request(server, TWO_CHUNKS, "Connection: close\r\n"))

    assert response.startswith(b"HTTP/1.1 201 "), f"expected 201, got {response[:80]!r}"


def test_chunked_body_with_a_trailer_is_accepted(server: ServerProcess) -> None:
    """Server discards the trailer after a chunked body."""
    body = b'c\r\n{"name":"x"}\r\n0\r\nX-Note: a\r\n\r\n'

    response = send_raw(server.port, chunked_request(server, body, "Connection: close\r\n"))

    assert response.startswith(b"HTTP/1.1 201 "), f"expected 201, got {response[:80]!r}"


def test_expect_continue_reaches_a_chunked_body(server: ServerProcess) -> None:
    """Server sends an interim 100 before it reads a chunked body."""
    with socket.create_connection((HOST, server.port), timeout=READ_TIMEOUT_SECONDS) as connection:
        head, _, _ = chunked_request(server, b"", "Expect: 100-continue\r\nConnection: close\r\n").partition(b"\r\n\r\n")
        connection.sendall(head + b"\r\n\r\n")
        interim = connection.recv(65536)
        assert interim.startswith(b"HTTP/1.1 100 ") and interim.endswith(b"\r\n\r\n"), f"expected an interim 100, got {interim!r}"

        connection.sendall(TWO_CHUNKS)
        final = receive_all(connection)

    assert final.startswith(b"HTTP/1.1 201 "), f"expected the handler's 201, got {final[:80]!r}"


def test_chunked_body_over_the_json_limit_is_too_large(server: ServerProcess) -> None:
    """Server refuses a chunked JSON body over 64 KiB with 413."""
    chunk = b"x" * 1024
    body = (f"{len(chunk):x}\r\n".encode() + chunk + b"\r\n") * 65 + b"0\r\n\r\n"

    response = send_raw(server.port, chunked_request(server, body))

    assert response.startswith(b"HTTP/1.1 413 "), f"expected 413, got {response[:80]!r}"


@pytest.mark.parametrize(
    "body",
    [b"zz\r\n{}\r\n0\r\n\r\n", b"2\r\n{}xx\r\n0\r\n\r\n", b"\r\n{}\r\n0\r\n\r\n", b"2\r\n{}\r\n0\r\nbad trailer\n\r\n"],
    ids=["not hex", "chunk longer than its size", "empty size", "bare newline"],
)
def test_malformed_chunking_is_a_bad_request(server: ServerProcess, body: bytes) -> None:
    """Server answers 400 and closes after broken chunk framing."""
    with socket.create_connection((HOST, server.port), timeout=READ_TIMEOUT_SECONDS) as connection:
        connection.sendall(chunked_request(server, body))
        response = receive_all(connection)

    assert response.startswith(b"HTTP/1.1 400 "), f"expected 400, got {response[:80]!r}"
    assert b"invalid_payload" in response
    assert b"connection: close" in response.lower()


def test_connection_serves_another_request_after_a_chunked_one(server: ServerProcess) -> None:
    """Server keeps the connection after a chunked body, even with the next request already sent."""
    follow_up = f"GET / HTTP/1.1\r\nHost: {HOST}:{server.port}\r\n\r\n".encode()

    with socket.create_connection((HOST, server.port), timeout=READ_TIMEOUT_SECONDS) as connection:
        connection.sendall(chunked_request(server, TWO_CHUNKS) + follow_up)
        with connection.makefile("rb") as reader:
            first = read_response(reader)
            second = read_response(reader)
            connection.sendall(follow_up)
            third = read_response(reader)

    assert first.startswith(b"HTTP/1.1 201 ")
    assert second.startswith(b"HTTP/1.1 200 ")
    assert third.startswith(b"HTTP/1.1 200 ")


@pytest.mark.parametrize("coding", ["gzip", "gzip, chunked", "identity"])
def test_other_transfer_codings_are_not_implemented(server: ServerProcess, coding: str) -> None:
    """Server answers 501 to a transfer coding other than chunked."""
    head = f"POST /chambers HTTP/1.1\r\nHost: {HOST}:{server.port}\r\nTransfer-Encoding: {coding}\r\n\r\n"

    response = send_raw(server.port, head.encode() + TWO_CHUNKS)

    assert response.startswith(b"HTTP/1.1 501 "), f"expected 501, got {response[:80]!r}"


def test_transfer_encoding_with_content_length_is_a_bad_request(server: ServerProcess) -> None:
    """Server refuses a request that names both a length and chunking."""
    response = send_raw(server.port, chunked_request(server, TWO_CHUNKS, f"Content-Length: {len(TWO_CHUNKS)}\r\n"))

    assert response.startswith(b"HTTP/1.1 400 "), f"expected 400, got {response[:80]!r}"
    assert b"connection: close" in response.lower()


def answered_count(response: bytes) -> int:
    return response.count(b"HTTP/1.1 ")


def exchange(server: ServerProcess, request: bytes) -> bytes:
    with socket.create_connection((HOST, server.port), timeout=READ_TIMEOUT_SECONDS) as connection:
        connection.sendall(request)
        return receive_all(connection)


def pipelined_get(server: ServerProcess) -> bytes:
    return f"GET /smuggled HTTP/1.1\r\nHost: {HOST}:{server.port}\r\n\r\n".encode()


@pytest.mark.parametrize(
    "header",
    ["Content-Length : {length}", "Content-Length\t: {length}", "Transfer-Encoding : chunked", " Transfer-Encoding: chunked"],
)
def test_whitespace_in_a_header_name_is_a_bad_request(server: ServerProcess, header: str) -> None:
    """Server refuses a framing header whose name is not a token, so nothing pipelined behind it runs."""
    head = f"POST /chambers HTTP/1.1\r\nHost: {HOST}:{server.port}\r\n{header.format(length=len(pipelined_get(server)))}\r\n\r\n"

    response = exchange(server, head.encode() + pipelined_get(server))

    assert response.startswith(b"HTTP/1.1 400 "), f"expected 400, got {response[:80]!r}"
    assert b"connection: close" in response.lower()
    assert answered_count(response) == 1, f"a pipelined request was answered: {response!r}"


@pytest.mark.parametrize(
    "body",
    [b"zz\r\n", b"1\r\nxy\r\n"],
    ids=["not hex", "chunk longer than its size"],
)
def test_nothing_pipelined_after_malformed_chunking_is_answered(server: ServerProcess, body: bytes) -> None:
    """Server closes after broken chunk framing without answering what follows."""
    response = exchange(server, chunked_request(server, body) + pipelined_get(server))

    assert response.startswith(b"HTTP/1.1 400 "), f"expected 400, got {response[:80]!r}"
    assert b"connection: close" in response.lower()
    assert answered_count(response) == 1, f"a pipelined request was answered: {response!r}"


def test_nothing_pipelined_after_an_oversized_chunked_body_is_answered(server: ServerProcess) -> None:
    """Server closes after refusing a chunked body over the limit without answering what follows."""
    chunk = b"x" * 1024
    body = (f"{len(chunk):x}\r\n".encode() + chunk + b"\r\n") * 65 + b"0\r\n\r\n"

    response = exchange(server, chunked_request(server, body) + pipelined_get(server))

    assert response.startswith(b"HTTP/1.1 413 "), f"expected 413, got {response[:80]!r}"
    assert b"connection: close" in response.lower()
    assert answered_count(response) == 1, f"a pipelined request was answered: {response!r}"


def test_chunked_on_http_1_0_is_a_bad_request(server: ServerProcess) -> None:
    """Server refuses chunked framing on an HTTP/1.0 request."""
    request = chunked_request(server, TWO_CHUNKS).replace(b"HTTP/1.1", b"HTTP/1.0", 1)

    response = exchange(server, request)

    assert response.startswith(b"HTTP/1.1 400 "), f"expected 400, got {response[:80]!r}"


def test_repeated_transfer_encoding_is_a_bad_request(server: ServerProcess) -> None:
    """Server refuses two Transfer-Encoding headers."""
    response = exchange(server, chunked_request(server, TWO_CHUNKS, "Transfer-Encoding: chunked\r\n"))

    assert response.startswith(b"HTTP/1.1 400 "), f"expected 400, got {response[:80]!r}"
    assert b"connection: close" in response.lower()


def test_overflowing_chunk_size_is_too_large(server: ServerProcess) -> None:
    """Server answers 413 to a chunk size no integer holds."""
    response = exchange(server, chunked_request(server, b"fffffffffffffffff\r\n"))

    assert response.startswith(b"HTTP/1.1 413 "), f"expected 413, got {response[:80]!r}"
    assert b"connection: close" in response.lower()


def test_expect_continue_is_skipped_when_the_chunked_body_came_with_the_head(server: ServerProcess) -> None:
    """Server sends no interim 100 when the chunked body has already arrived."""
    response = exchange(server, chunked_request(server, TWO_CHUNKS, "Expect: 100-continue\r\nConnection: close\r\n"))

    assert response.startswith(b"HTTP/1.1 201 "), f"expected only the handler's 201, got {response[:80]!r}"
    assert b"100 Continue" not in response


def test_unread_chunked_body_closes_before_a_pipelined_request(server: ServerProcess) -> None:
    """Server answers a route that ignores a chunked body, then closes without running what follows."""
    head = f"GET / HTTP/1.1\r\nHost: {HOST}:{server.port}\r\nTransfer-Encoding: chunked\r\n\r\n"

    response = exchange(server, head.encode() + b"0\r\n\r\n" + pipelined_get(server))

    assert response.startswith(b"HTTP/1.1 200 "), f"expected 200, got {response[:80]!r}"
    assert b"connection: close" in response.lower()
    assert answered_count(response) == 1, f"a pipelined request was answered: {response!r}"


# prefix, repeated unit, and the status the server must give once it has seen enough
DECODED_STREAMS: dict[str, tuple[bytes, bytes, int]] = {
    "endless trailers": (b"0\r\n", b"X-Note: " + b"t" * 1000 + b"\r\n", 400),
    "long size lines": (b"", b"1;" + b"e" * 60_000 + b"\r\nx\r\n", 400),
    "endless small chunks": (b"", b"1\r\nx\r\n", 413),
}


@pytest.mark.parametrize("stream", DECODED_STREAMS)
def test_decoded_body_memory_stays_bounded(server: ServerProcess, stream: str) -> None:
    """Server refuses a chunked JSON body that never ends, in bounded memory."""
    prefix, unit, expected = DECODED_STREAMS[stream]
    block = unit * (STREAM_BLOCK_BYTES // len(unit))
    response = b""
    sent = 0

    with socket.create_connection((HOST, server.port), timeout=READ_TIMEOUT_SECONDS) as connection:
        try:
            connection.sendall(chunked_request(server, prefix))
            while sent < STREAMED_BYTES and not response:
                connection.sendall(block)
                sent += len(block)
                if select.select([connection], [], [], 0)[0]:
                    response = connection.recv(65536)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            if not response:
                response = last_chance_response(connection)

    peak = peak_rss_bytes(server)

    assert response.startswith(f"HTTP/1.1 {expected} ".encode()), f"expected {expected} for {stream}, got {response[:80]!r} after {sent >> 20} MiB"
    assert peak < MAX_RSS_BYTES, f"server peaked at {peak >> 20} MiB after {sent >> 20} MiB of {stream}"
    assert sent < STREAMED_BYTES, f"server read all {sent >> 20} MiB of {stream} without refusing it"
    assert landing_status(server.port) == 200, f"server stopped answering after {stream}:\n{server.output}"


def last_chance_response(connection: socket.socket) -> bytes:
    try:
        return connection.recv(65536)
    except OSError:
        return b""


@pytest.mark.parametrize("separator", ["\n", "\r"])
@pytest.mark.parametrize("framing", ["Content-Length: {length}", "Transfer-Encoding: chunked"])
def test_bare_line_break_in_a_header_value_is_a_bad_request(server: ServerProcess, separator: str, framing: str) -> None:
    """Server refuses a header value that hides a framing header behind a bare CR or LF."""
    follow_up = pipelined_get(server)
    hidden = framing.format(length=len(follow_up))
    head = f"POST /chambers HTTP/1.1\r\nHost: {HOST}:{server.port}\r\nContent-Type: application/json\r\nX-A: b{separator}{hidden}\r\n\r\n"

    response = exchange(server, head.encode() + follow_up)

    assert response.startswith(b"HTTP/1.1 400 "), f"expected 400, got {response[:80]!r}"
    assert b"connection: close" in response.lower()
    assert answered_count(response) == 1, f"a pipelined request was answered: {response!r}"


def test_look_alike_transfer_coding_is_not_implemented(server: ServerProcess) -> None:
    """Server does not take a Kelvin sign for the k of chunked."""
    head = f"POST /chambers HTTP/1.1\r\nHost: {HOST}:{server.port}\r\nTransfer-Encoding: chun\u212aed\r\n\r\n"

    response = exchange(server, head.encode() + TWO_CHUNKS + pipelined_get(server))

    assert response.startswith(b"HTTP/1.1 501 "), f"expected 501, got {response[:80]!r}"
    assert b"connection: close" in response.lower()
    assert answered_count(response) == 1, f"a pipelined request was answered: {response!r}"
