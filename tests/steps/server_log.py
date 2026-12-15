"""Reading the server's log: logfmt lines ([CONF-4], [CONF-4b]) searched for logged events.

Event names live here and in step code only; scenario text names the behavior a line reveals.
"""

import re
import time
from collections.abc import Callable

from steps.harness import LogBuffer, line_with
from steps.members import Member

LEVELS = ("debug", "info", "warn", "error")
LOG_WAIT_SECONDS = 5.0
ABSENCE_SECONDS = 1.0
POLL_SECONDS = 0.05
HARNESS_MARK = "--- "
REQUEST_ID = "request_id"

CHAMBER_CREATED = "event=chamber_created"
CHAMBER_FLUSHED = "event=chamber_flushed"
CHAMBER_OPS_LOST = "event=chamber_ops_lost"
CHAMBER_STATE_WRITE_FAILED = "event=chamber_state_write_failed"
CHAMBER_UPGRADED = "event=chamber_upgraded"
CHAMBER_UPGRADE_FAILED = "event=chamber_upgrade_failed"
OP_LOG_TRUNCATED = "event=op_log_truncated"
OBOL_REJECTED = "event=obol_rejected"
MEMBER_PRESENT = "event=member_present"
MEMBER_ABSENT = "event=member_absent"
STATIC_ASSET_SERVED = "event=static_asset_served"
UPLOAD_SERVED = "event=upload_served"

HEAD = re.compile(r"ts=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z level=(?:debug|info|warn|error) event=[^\s=\"\\]+(?: |$)")
FIELD = re.compile(r'([^\s=\"\\]+)=("(?:[^"\\]|\\.)*"|[^\s"=\\]+)(?: |$)')

Fields = dict[str, str]
Matcher = Callable[[Fields], bool]


def server_lines(log: LogBuffer, since: int = 0) -> list[str]:
    """The server's own lines, without the harness's `---` start and exit markers."""
    return [line for line in log.lines(since) if not line.startswith(HARNESS_MARK)]


def parse_fields(line: str) -> Fields | None:
    """The fields of a logfmt line, values as written (a quoted value keeps its quotes); None if the line is not logfmt."""
    fields: Fields = {}
    position = 0

    while position < len(line):
        found = FIELD.match(line, position)
        if found is None:
            return None
        fields.setdefault(found.group(1), found.group(2))
        position = found.end()

    return fields or None




def is_logfmt_line(line: str) -> bool:
    return HEAD.match(line) is not None and parse_fields(line) is not None


def event_of(event: str) -> str:
    """`event=chamber_created` as written in a scenario, reduced to `chamber_created`."""
    key, equals, name = event.partition("=")
    assert key == "event" and equals and name, f"{event!r} does not name an event as event=<name>"
    return name


def logged(log: LogBuffer, event: str, matches: Matcher, since: int = 0) -> list[Fields]:
    """The parsed fields of every logfmt line ([CONF-4]) logging `event` that `matches` accepts."""
    name = event_of(event)
    found = []

    for line in server_lines(log, since):
        fields = parse_fields(line) if is_logfmt_line(line) else None
        if fields is not None and fields.get("event") == name and matches(fields):
            found.append(fields)

    return found


def with_fields(expected: Fields) -> Matcher:
    return lambda fields: all(fields.get(key) == value for key, value in expected.items())


def wait_for_logged(log: LogBuffer, event: str, matches: Matcher, seconds: float = LOG_WAIT_SECONDS, since: int = 0) -> Fields | None:
    deadline = time.monotonic() + seconds

    while True:
        found = logged(log, event, matches, since)
        if found:
            return found[0]
        if time.monotonic() >= deadline:
            return None
        time.sleep(POLL_SECONDS)


def expect_logged_entry(log: LogBuffer, event: str, level: str | None, since: int, **expected: str) -> Fields:
    """Wait for a logfmt line logging `event` with `expected` fields, at `level` unless None; returns its fields."""
    fields = wait_for_logged(log, event, with_fields(expected), LOG_WAIT_SECONDS, since)
    assert fields is not None, f"no logfmt {event!r} line with {expected} within {LOG_WAIT_SECONDS} seconds:\n{log.text()}"
    assert level is None or fields.get("level") == level, f"the {event!r} line is logged at {fields.get('level')!r}, expected {level!r}: {fields}"
    return fields




def member_identity(member: Member) -> Fields:
    assert member.chamber is not None and member.client_id, f"{member.name} has not joined a chamber"
    return {"id": member.chamber.id, "client_id": member.client_id}




def expect_logged(log: LogBuffer, event: str, chamber_id: str, seconds: float, since: int) -> None:
    line = log.wait_for(line_with(event, f"id={chamber_id}"), seconds, since=since)
    assert line is not None, f"no {event!r} line for chamber {chamber_id} within {seconds} seconds:\n{log.text()}"


def expect_not_logged(log: LogBuffer, event: str, chamber_id: str, since: int) -> None:
    line = log.wait_for(line_with(event, f"id={chamber_id}"), ABSENCE_SECONDS, since=since)
    assert line is None, f"unexpected log line: {line}"


def lines_at(log: LogBuffer, level: str, since: int = 0) -> list[str]:
    return [line for line in server_lines(log, since) if is_logfmt_line(line) and (parse_fields(line) or {}).get("level") == level]


def expect_level_logged(log: LogBuffer, level: str, since: int) -> None:
    deadline = time.monotonic() + LOG_WAIT_SECONDS
    while not lines_at(log, level, since):
        assert time.monotonic() < deadline, f"no {level} line within {LOG_WAIT_SECONDS} seconds:\n{log.text()}"
        time.sleep(POLL_SECONDS)


def expect_level_absent(log: LogBuffer, level: str) -> None:
    """After ABSENCE_SECONDS, no server line, since the server started, is at `level`."""
    time.sleep(ABSENCE_SECONDS)
    found = lines_at(log, level)
    assert not found, f"{len(found)} {level} lines were written: {found}"
