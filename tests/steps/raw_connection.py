"""A connection whose bytes a scenario paces itself, for the request and response time limits ([MEM-5] to [MEM-5f])."""

import select
import socket
import threading
import time
from urllib.parse import urlsplit

from steps.harness import HOST
from steps.members import Reply

POLL_SECONDS = 0.02
READ_CHUNK = 65536
READ_TICK_SECONDS = 0.1
PROBE_GAP_SECONDS = 0.05
HEAD_END = b"\r\n\r\n"


class RawConnection:
    """One TCP connection to the server: a background thread reads whatever the server sends, at most
    `read_rate` bytes a second when that is given, and notes when the server ends the connection.

    The server has closed the connection once it takes no more bytes. A finished read alone does not show
    that: a server that only shuts its sending side keeps reading, so the end is confirmed by a send that fails.
    """

    def __init__(self, base_url: str, rcvbuf: int | None = None, read_rate: float | None = None) -> None:
        parts = urlsplit(base_url)
        self.host = f"{parts.hostname}:{parts.port}"
        self.received = bytearray()
        self.answered_at: float | None = None
        self.read_ended = False
        self.reset = False
        self.send_failed_at: float | None = None
        self._read_rate = read_rate
        self._changed = threading.Condition()
        self._stop = threading.Event()
        self._sock = socket.socket()
        try:
            if rcvbuf is not None:
                self._sock.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, rcvbuf)
            self._sock.connect((parts.hostname or HOST, parts.port or 80))
        except OSError:
            self._sock.close()
            raise
        self.opened_at = time.monotonic()
        threading.Thread(target=self._read, daemon=True).start()

    def _read_size(self) -> int:
        if self._read_rate is None:
            return READ_CHUNK
        return max(1, int(self._read_rate * READ_TICK_SECONDS))

    def _read(self) -> None:
        try:
            while not self._stop.is_set():
                ready, _, _ = select.select([self._sock], [], [], POLL_SECONDS)
                if not ready:
                    continue
                chunk = self._sock.recv(self._read_size())
                if not chunk:
                    break
                with self._changed:
                    if self.answered_at is None:
                        self.answered_at = time.monotonic()
                    self.received += chunk
                    self._changed.notify_all()
                if self._read_rate is not None:
                    time.sleep(READ_TICK_SECONDS)
        except ConnectionResetError:
            with self._changed:
                self.reset = True
        except OSError:
            pass
        finally:
            with self._changed:
                self.read_ended = True
                self._changed.notify_all()

    def send(self, data: bytes) -> bool:
        """Send `data`; false once the server takes no more bytes."""
        try:
            self._sock.sendall(data)
            return True
        except OSError:
            with self._changed:
                if self.send_failed_at is None:
                    self.send_failed_at = time.monotonic()
                self._changed.notify_all()
            return False

    def send_in_pieces(self, data: bytes, pieces: int, gap: float) -> None:
        size = -(-len(data) // pieces)
        for start in range(0, len(data), size):
            if start:
                time.sleep(gap)
            assert self.send(data[start : start + size]), f"the server stopped taking bytes {start} bytes into {len(data)}"

    def trickle(self, data: bytes, interval: float) -> None:
        """Send `data` one byte every `interval` seconds on a background thread, until it runs out or the server takes no more."""

        def run() -> None:
            for byte in data:
                if self._stop.is_set() or not self.send(bytes([byte])):
                    return
                time.sleep(interval)

        threading.Thread(target=run, daemon=True).start()

    def _takes_no_more(self) -> bool:
        if self.send_failed_at is not None or self.reset:
            return True
        return self.read_ended and self._probe_fails()

    def _probe_fails(self) -> bool:
        """Against a closed socket the first probe draws a reset, so the second one fails."""
        if not self.send(b"\r\n"):
            return True
        time.sleep(PROBE_GAP_SECONDS)
        return not self.send(b"\r\n")

    def wait_closed(self, deadline: float) -> bool:
        """Whether the server closed the connection by `deadline`, a `time.monotonic()` instant."""
        while True:
            if self._takes_no_more():
                return True
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return False
            with self._changed:
                self._changed.wait(min(remaining, POLL_SECONDS))

    def _head(self) -> tuple[int, dict[str, str], int] | None:
        end = self.received.find(HEAD_END)
        if end < 0:
            return None
        lines = bytes(self.received[:end]).decode("latin-1").split("\r\n")
        fields = {name.strip().lower(): value.strip() for name, _, value in (line.partition(":") for line in lines[1:])}
        return int(lines[0].split()[1]), fields, end + len(HEAD_END)

    @property
    def status(self) -> int | None:
        head = self._head()
        return None if head is None else head[0]

    @property
    def body(self) -> bytes:
        head = self._head()
        return b"" if head is None else bytes(self.received[head[2] :])

    @property
    def content_length(self) -> int | None:
        head = self._head()
        if head is None or "content-length" not in head[1]:
            return None
        return int(head[1]["content-length"])

    def wait_answer(self, seconds: float) -> None:
        """Wait for the response head."""
        deadline = time.monotonic() + seconds
        with self._changed:
            while self._head() is None:
                remaining = deadline - time.monotonic()
                assert remaining > 0, f"no response head within {seconds} seconds; received {bytes(self.received[:200])!r}"
                self._changed.wait(min(remaining, POLL_SECONDS))

    def wait_response(self, seconds: float) -> Reply:
        """Wait for a whole response that states its length, and return it."""
        deadline = time.monotonic() + seconds
        with self._changed:
            while True:
                head = self._head()
                if head is not None and len(self.received) - head[2] >= int(head[1].get("content-length", "0")):
                    status, headers, body_start = head
                    return Reply(status, headers, bytes(self.received[body_start:]))
                remaining = deadline - time.monotonic()
                assert remaining > 0, f"no whole response within {seconds} seconds; received {bytes(self.received[:200])!r}"
                self._changed.wait(min(remaining, POLL_SECONDS))

    def close(self) -> None:
        self._stop.set()
        try:
            self._sock.close()
        except OSError:
            pass
