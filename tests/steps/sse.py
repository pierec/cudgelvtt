"""Hand-rolled SSE parser exposing keepalive comments."""

from collections.abc import Iterable, Iterator
from dataclasses import dataclass


@dataclass
class SSEEvent:
    event: str = "message"
    id: str = ""
    data: str = ""


@dataclass
class SSEComment:
    text: str


def parse_sse_lines(lines: Iterable[str]) -> Iterator[SSEEvent | SSEComment]:
    """Yield SSEEvent and SSEComment objects from an iterable of raw lines."""
    ev = SSEEvent()
    data_parts: list[str] = []
    for raw in lines:
        line = raw.rstrip("\n").rstrip("\r")
        if line == "":
            if data_parts or ev.event != "message" or ev.id:
                ev.data = "\n".join(data_parts)
                yield ev
            ev = SSEEvent()
            data_parts = []
            continue
        if line.startswith(":"):
            yield SSEComment(line)
            continue
        if ":" in line:
            field, _, value = line.partition(":")
            if value.startswith(" "):
                value = value[1:]
            if field == "event":
                ev.event = value
            elif field == "id":
                ev.id = value
            elif field == "data":
                data_parts.append(value)
