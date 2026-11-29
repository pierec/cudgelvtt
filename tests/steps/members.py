"""Members: named people with their own cookies, ops, uploads and event streams."""

import json
import select
import socket
import struct
import threading
import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from http.cookiejar import DefaultCookiePolicy
from typing import Any
from urllib.parse import urlsplit

import httpx2

from steps.cookies import CookieStore
from steps.harness import HOST, eventually
from steps.sse import SSEComment, SSEEvent, parse_sse_lines

JSON = dict[str, Any]
READ_CHUNK = 65536
POLL_SECONDS = 0.05


@dataclass(frozen=True)
class ChamberAccess:
    id: str
    obol: str
    url: str
    name: str | None = None

    @property
    def path(self) -> str:
        return f"/c/{self.id}"

    @property
    def secret(self) -> str:
        """The part of the obol after the chamber id ([CHAM-3])."""
        chamber_id, hyphen, secret = self.obol.partition("-")
        assert chamber_id == self.id and hyphen, f"obol {self.obol!r} does not begin with chamber id {self.id}"
        return secret


@dataclass
class Reply:
    """What a request answered with, whether it was a plain response or a refused event stream."""

    status: int
    headers: dict[str, str]
    body: bytes
    set_cookies: list[str] = field(default_factory=list)

    @classmethod
    def from_response(cls, response: httpx2.Response) -> "Reply":
        return cls(
            response.status_code,
            {k.lower(): v for k, v in response.headers.items()},
            response.content,
            response.headers.get_list("set-cookie"),
        )

    @classmethod
    def from_stream(cls, connection: "StreamConnection") -> "Reply":
        assert connection.status is not None
        return cls(connection.status, connection.headers, connection.body, connection.set_cookies)

    @property
    def text(self) -> str:
        return self.body.decode("utf-8", errors="replace")

    @property
    def json(self) -> Any:
        return json.loads(self.body)

    @property
    def request_id(self) -> str | None:
        """The `X-Request-Id` the server answered with ([API-9])."""
        return self.headers.get("x-request-id")

    @property
    def content_type(self) -> str:
        return self.headers.get("content-type", "").split(";")[0].strip()

    @property
    def error(self) -> str | None:
        try:
            body = self.json
        except ValueError:
            return None
        return body.get("error") if isinstance(body, dict) else None

    @property
    def seq(self) -> int | None:
        body = self.json
        return body.get("seq") if isinstance(body, dict) else None


@dataclass
class StreamEvent:
    name: str
    id: str
    raw: str
    received_at: float

    @property
    def data(self) -> JSON:
        try:
            return json.loads(self.raw)
        except ValueError as error:
            raise AssertionError(f"{self.name} event data is not JSON: {self.raw[:200]!r}") from error


def _decode_chunked(buffer: bytearray) -> tuple[bytes, bool]:
    """Consume complete chunks from `buffer`. Returns their payload and whether the terminal chunk arrived."""
    out = bytearray()
    while True:
        end = buffer.find(b"\r\n")
        if end < 0:
            return bytes(out), False
        size = int(buffer[:end].split(b";")[0] or b"0", 16)
        if size == 0:
            buffer.clear()
            return bytes(out), True
        if len(buffer) < end + 2 + size + 2:
            return bytes(out), False
        out += buffer[end + 2 : end + 2 + size]
        del buffer[: end + 2 + size + 2]


class StreamConnection:
    """One SSE connection read by a background thread, over a raw socket.

    Raw sockets make a reset (`reset()`, SO_LINGER 0) and a stalled reader (`pause_reading()`
    with a small `rcvbuf`) possible. Non-200 responses record `status` and `body`.
    """

    def __init__(
        self,
        base_url: str,
        path: str,
        cookie_header: str,
        headers: dict[str, str] | None = None,
        rcvbuf: int | None = None,
        source_address: str | None = None,
    ) -> None:
        self.path = path
        self.status: int | None = None
        self.headers: dict[str, str] = {}
        self.set_cookies: list[str] = []
        self.body = b""
        self.events: list[StreamEvent] = []
        self.comments: list[tuple[float, str]] = []
        self.closed = False
        self.mark = 0
        self._changed = threading.Condition()
        self._stop = threading.Event()
        self._reset = False
        self._paused = threading.Event()
        self._chunked = False
        self._raw = bytearray()
        self._text = bytearray()

        parts = urlsplit(base_url)
        self._sock = socket.socket()
        try:
            if rcvbuf is not None:
                self._sock.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, rcvbuf)
            if source_address is not None:
                self._sock.bind((source_address, 0))
            self._sock.connect((parts.hostname or HOST, parts.port or 80))

            request_headers = {"Host": f"{parts.hostname}:{parts.port}", "Accept": "text/event-stream"}
            if cookie_header:
                request_headers["Cookie"] = cookie_header
            request_headers.update(headers or {})
            head = f"GET {path} HTTP/1.1\r\n" + "".join(f"{k}: {v}\r\n" for k, v in request_headers.items()) + "\r\n"
            self._sock.sendall(head.encode())
        except OSError:
            self._sock.close()
            raise

        self._thread = threading.Thread(target=self._run, daemon=True)
        self._thread.start()

    def _run(self) -> None:
        try:
            for item in parse_sse_lines(self._lines()):
                self._record(item)
        except OSError:
            pass
        finally:
            self._finish()

    def _finish(self) -> None:
        try:
            if self._reset:
                self._sock.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
            self._sock.close()
        except OSError:
            pass
        with self._changed:
            self.closed = True
            self._changed.notify_all()

    def _record(self, item: SSEEvent | SSEComment) -> None:
        now = time.monotonic()
        with self._changed:
            if isinstance(item, SSEComment):
                self.comments.append((now, item.text))
            else:
                self.events.append(StreamEvent(item.event, item.id, item.data, now))
            self._changed.notify_all()

    def _lines(self) -> Iterator[str]:
        head_done = False
        while not self._stop.is_set():
            if self._paused.is_set():
                time.sleep(POLL_SECONDS)
                continue
            ready, _, _ = select.select([self._sock], [], [], POLL_SECONDS)
            if not ready:
                continue
            chunk = self._sock.recv(READ_CHUNK)
            if not chunk:
                break
            self._raw += chunk

            if not head_done:
                head_done = self._parse_head()
                if not head_done:
                    continue

            if self.status != 200:
                self._collect_body()
                continue

            if self._chunked:
                payload, finished = _decode_chunked(self._raw)
                if finished:
                    self._stop.set()
            else:
                payload = bytes(self._raw)
                self._raw.clear()
            self._text += payload
            while (newline := self._text.find(b"\n")) >= 0:
                line = bytes(self._text[: newline + 1]).decode("utf-8", errors="replace")
                del self._text[: newline + 1]
                yield line

    def _parse_head(self) -> bool:
        end = self._raw.find(b"\r\n\r\n")
        if end < 0:
            return False
        lines = bytes(self._raw[:end]).decode("latin-1").split("\r\n")
        del self._raw[: end + 4]
        status = int(lines[0].split()[1])
        fields = [(k.strip().lower(), v.strip()) for k, _, v in (line.partition(":") for line in lines[1:])]
        self.headers = dict(fields)
        self.set_cookies = [value for key, value in fields if key == "set-cookie"]
        self._chunked = "chunked" in self.headers.get("transfer-encoding", "").lower()
        if status in (204, 304) or self.headers.get("content-length") == "0":
            self._stop.set()
        with self._changed:
            self.status = status
            self._changed.notify_all()
        return True

    def _collect_body(self) -> None:
        if self._chunked:
            payload, finished = _decode_chunked(self._raw)
            self.body += payload
            if finished:
                self._stop.set()
            return
        self.body += bytes(self._raw)
        self._raw.clear()
        length = self.headers.get("content-length")
        if length is not None and len(self.body) >= int(length):
            self._stop.set()

    @property
    def error(self) -> str | None:
        """The `error` code of a JSON error response, if this connection was refused."""
        if self.status in (None, 200) or not self.body:
            return None
        try:
            return json.loads(self.body).get("error")
        except ValueError:
            return None

    def wait_until(self, predicate: Callable[["StreamConnection"], bool], timeout: float, what: str = "stream state") -> None:
        deadline = time.monotonic() + timeout
        with self._changed:
            while not predicate(self):
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise AssertionError(f"{what} not reached within {timeout} seconds")
                self._changed.wait(min(remaining, 0.1))

    def wait_for_head(self, timeout: float = 5.0) -> int:
        self.wait_until(lambda c: c.status is not None, timeout, "response head")
        assert self.status is not None
        return self.status

    def wait_for_event(self, name: str, timeout: float = 5.0, **match: Any) -> StreamEvent:
        def found() -> StreamEvent | None:
            return next((e for e in self.events_named(name) if _matches(e.data, match)), None)

        return eventually(found, timeout, what=f"{name} event {match}")

    def events_named(self, name: str, since_mark: bool = False) -> list[StreamEvent]:
        with self._changed:
            events = self.events[self.mark :] if since_mark else list(self.events)
        return [e for e in events if e.name == name]

    @property
    def snapshot(self) -> JSON:
        """Data of the first event, which must be the snapshot ([SYNC-2])."""
        event = eventually(lambda: self.events[0] if self.events else None, 5.0, what="first event")
        assert event.name == "snapshot", f"first event is {event.name!r}, not a snapshot"
        return event.data

    def limit_receive_buffer(self, size: int) -> None:
        self._sock.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, size)

    def pause_reading(self) -> None:
        self._paused.set()

    def resume_reading(self) -> None:
        self._paused.clear()

    def close(self) -> None:
        """Orderly close from the client side."""
        self._stop.set()
        self._thread.join(timeout=2)

    def reset(self) -> None:
        """Abortive close: the peer sees a connection reset, not a FIN."""
        self._reset = True
        self.close()


def _matches(data: JSON, match: dict[str, Any]) -> bool:
    return all(data.get(key) == value for key, value in match.items())


@dataclass
class Member:
    """One named person: own cookie jar, own client_id per join, any number of event streams."""

    name: str
    base: Callable[[], str]
    on_reply: Callable[[Reply], None] = lambda reply: None
    chamber: ChamberAccess | None = None
    client_id: str | None = None
    joined_as: str | None = None
    connections: list[StreamConnection] = field(default_factory=list)
    last_reply: Reply | None = None
    source_address: str | None = None
    client: httpx2.Client = field(init=False)
    cookies: CookieStore = field(default_factory=CookieStore)

    def __post_init__(self) -> None:
        self.client = self._new_client()

    def _new_client(self) -> httpx2.Client:
        transport = httpx2.HTTPTransport(trust_env=False, local_address=self.source_address)
        client = httpx2.Client(timeout=10, trust_env=False, transport=transport)
        client.cookies.jar.set_policy(DefaultCookiePolicy(allowed_domains=[]))
        return client

    def send_from(self, address: str) -> None:
        """Connect every later request and event stream from the local `address`, such as another loopback address."""
        self.client.close()
        self.source_address = address
        self.client = self._new_client()

    def url(self, path: str) -> str:
        return self.base() + path

    def _record(self, reply: Reply) -> Reply:
        self.last_reply = reply
        self.on_reply(reply)
        return reply

    def request(self, method: str, path: str, **kwargs: Any) -> Reply:
        kwargs.setdefault("follow_redirects", False)
        given = kwargs.pop("headers", None) or {}
        headers = list(given.items()) if isinstance(given, dict) else list(given)
        cookie = self.cookies.header(path)
        if cookie and not any(name.lower() == "cookie" for name, _ in headers):
            headers.append(("Cookie", cookie))
        reply = Reply.from_response(self.client.request(method, self.url(path), headers=headers, **kwargs))
        self.cookies.store(reply.set_cookies, path)
        return self._record(reply)

    def get(self, path: str, **kwargs: Any) -> Reply:
        return self.request("GET", path, **kwargs)

    def post(self, path: str, **kwargs: Any) -> Reply:
        return self.request("POST", path, **kwargs)

    def create_chamber(self, name: str | None = None, raw_body: dict[str, Any] | None = None, headers: list[tuple[str, str]] | None = None) -> Reply:
        """POST /chambers; `headers` may repeat a name, so a step can send one header twice."""
        body = raw_body if raw_body is not None else ({} if name is None else {"name": name})
        return self.post("/chambers", json=body, headers=headers)

    def join(self, chamber: ChamberAccess, name: str | None = None, obol: str | None = None, take_name: bool = True, via_path: bool = False) -> Reply:
        """POST /join, or with `via_path` POST /c/{id}/join, with the obol, then, with `take_name`, POST /c/{id}/name; returns and records the join reply."""
        joined = self.post(f"{chamber.path}/join" if via_path else "/join", json={"obol": chamber.obol if obol is None else obol})
        if joined.status != 200:
            return joined

        self.chamber = chamber
        self.client_id = joined.json["client_id"]
        self.joined_as = joined.json["name"]
        if take_name:
            renamed = self.rename(self.name if name is None else name)
            assert renamed.status == 200, f"{self.name} could not take a name: {renamed.status} {renamed.text}"
            self._record(joined)
        return joined

    def rename(self, name: str) -> Reply:
        assert self.chamber is not None, f"{self.name} has not joined a chamber"
        return self.post(f"{self.chamber.path}/name", json={"name": name})

    def post_op(self, op: JSON | str | bytes, chamber: ChamberAccess | None = None) -> Reply:
        target = chamber or self.chamber
        assert target is not None, f"{self.name} has not joined a chamber"
        if isinstance(op, (str, bytes)):
            return self.post(f"{target.path}/ops", content=op, headers={"Content-Type": "application/json"})
        return self.post(f"{target.path}/ops", json=op)

    def signal(self, signal: JSON | str, chamber: ChamberAccess | None = None) -> Reply:
        """POST one signal envelope; a string is sent as the raw body."""
        destination = chamber or self.chamber
        assert destination is not None, f"{self.name} has not joined a chamber"
        if isinstance(signal, str):
            return self.post(f"{destination.path}/signals", content=signal, headers={"Content-Type": "application/json"})
        return self.post(f"{destination.path}/signals", json=signal)

    def beckon(self, target: JSON | str, chamber: ChamberAccess | None = None) -> Reply:
        """POST one beckon signal carrying `target`; a string target is placed raw in the envelope."""
        if isinstance(target, str):
            return self.signal(f'{{"type": "beckon", "target": {target}}}', chamber)
        return self.signal({"type": "beckon", "target": target}, chamber)

    def upload(self, content: bytes, content_type: str = "application/octet-stream") -> Reply:
        assert self.chamber is not None, f"{self.name} has not joined a chamber"
        return self.post(f"{self.chamber.path}/img", content=content, headers={"Content-Type": content_type})

    def fetch_image(self, file: str, chamber: ChamberAccess | None = None) -> Reply:
        target = chamber or self.chamber
        assert target is not None, f"{self.name} has not joined a chamber"
        return self.get(f"{target.path}/img/{file}")

    def connect(
        self,
        chamber: ChamberAccess | None = None,
        headers: dict[str, str] | None = None,
        rcvbuf: int | None = None,
    ) -> StreamConnection:
        """Open another event stream; the head is awaited, the handshake is not."""
        target = chamber or self.chamber
        assert target is not None, f"{self.name} has not joined a chamber"
        path = f"{target.path}/events"
        connection = StreamConnection(self.base(), path, self.cookies.header(path), headers, rcvbuf, self.source_address)
        self.connections.append(connection)
        if connection.wait_for_head() != 200:
            connection.wait_until(lambda c: c.closed, 2.0, "refused stream closing")
        self.cookies.store(connection.set_cookies, path)
        self._record(Reply.from_stream(connection))
        return connection

    @property
    def stream(self) -> StreamConnection:
        """The most recently opened connection."""
        assert self.connections, f"{self.name} has no event stream"
        return self.connections[-1]

    @property
    def first_stream(self) -> StreamConnection:
        assert self.connections, f"{self.name} has no event stream"
        return self.connections[0]

    @property
    def live_connections(self) -> list[StreamConnection]:
        return [c for c in self.connections if c.status == 200 and not c.closed]

    def disconnect(self, connection: StreamConnection | None = None) -> None:
        (connection or self.stream).close()

    def reconnect(self, headers: dict[str, str] | None = None) -> StreamConnection:
        """Close every stream, then open a fresh one ([SYNC-6])."""
        for connection in self.live_connections:
            connection.close()
        return self.connect(headers=headers)

    @property
    def snapshot(self) -> JSON:
        return self.stream.snapshot

    def op_events(self, since_mark: bool = False) -> list[JSON]:
        return [e.data for e in self.stream.events_named("op", since_mark)]

    def presence_events(self, since_mark: bool = False) -> list[JSON]:
        return [e.data for e in self.stream.events_named("presence", since_mark)]

    def wait_for_seq(self, seq: int, timeout: float = 5.0) -> None:
        """Wait until every live stream has received the op with `seq`."""
        assert self.live_connections, f"{self.name} has no live event stream to receive seq {seq}"
        for connection in self.live_connections:
            connection.wait_until(
                lambda c: any(e.name == "op" and e.data["seq"] >= seq for e in list(c.events)) or _snapshot_seq(c) >= seq,
                timeout,
                f"{self.name} receiving seq {seq}",
            )

    def mark(self) -> None:
        for connection in self.connections:
            connection.mark = len(connection.events)

    def close(self) -> None:
        for connection in self.connections:
            connection.close()
        self.client.close()


def _snapshot_seq(connection: StreamConnection) -> int:
    first = connection.events[0] if connection.events else None
    return first.data["seq"] if first is not None and first.name == "snapshot" else -1
