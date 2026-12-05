"""Reading the server's metrics endpoint ([CONF-5b], [CONF-6]) in the Prometheus text format.

Steps observe what the server keeps invisible (unloads, evictions, loads, writes) through these
server-wide aggregates; one server runs per scenario, so an aggregate speaks for its chambers.
"""

import re
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from http.client import HTTPConnection, HTTPException

from steps.harness import HOST, ServerProcess, expect_eventually

METRICS_PATH = "/metrics"
METRICS_WAIT_SECONDS = 5.0
ABSENCE_SECONDS = 1.0
REQUEST_SECONDS = 5.0

CHAMBERS_LOADED = "cudgelvtt_chambers_loaded"
CHAMBER_LOADS = "cudgelvtt_chamber_loads_total"
CHAMBER_UNLOADS = "cudgelvtt_chamber_unloads_total"
CHAMBER_EVICTIONS = "cudgelvtt_chamber_evictions_total"
LOADED_BYTES = "cudgelvtt_loaded_bytes"
OPS_APPLIED = "cudgelvtt_ops_applied_total"
OPS_WRITTEN = "cudgelvtt_ops_written_total"
OPS_LOST = "cudgelvtt_ops_lost_total"
BUILD_INFO = "cudgelvtt_build_info"
BUILD_INFO_LABEL = "version"

COMMENT = re.compile(r"# (HELP|TYPE) ([a-zA-Z_:][a-zA-Z0-9_:]*) (.*)")
SAMPLE = re.compile(r"([a-zA-Z_:][a-zA-Z0-9_:]*)(\{.*\})? (\S+)(?: \S+)?")
LABEL = re.compile(r'([a-zA-Z_][a-zA-Z0-9_]*)="((?:[^"\\\n]|\\[\\"n])*)"')
LABEL_ESCAPES = {"\\\\": "\\", '\\"': '"', "\\n": "\n"}


@dataclass
class Exposition:
    """A parsed exposition: one value, help and type per metric, the labels of any labelled sample,
    plus whatever broke the format. Only the build info metric may carry a label ([CONF-5e])."""

    samples: dict[str, float] = field(default_factory=dict)
    labels: dict[str, dict[str, str]] = field(default_factory=dict)
    helps: dict[str, str] = field(default_factory=dict)
    types: dict[str, str] = field(default_factory=dict)
    problems: list[str] = field(default_factory=list)

    def value(self, name: str) -> float:
        assert name in self.samples, f"the metrics have no sample of {name}: {sorted(self.samples)}"
        return self.samples[name]


@dataclass
class MetricsReply:
    """What `GET /metrics` answered with, or why it could not be read."""

    status: int | None = None
    content_type: str = ""
    body: str = ""
    error: str | None = None

    def describe(self) -> str:
        if self.error is not None:
            return f"the metrics could not be read: {self.error}"
        return f"the metrics answered {self.status} ({self.content_type!r}): {self.body[:500]!r}"


def parse_exposition(text: str) -> Exposition:
    parsed = Exposition()

    for line in text.splitlines():
        if not line.strip():
            continue

        comment = COMMENT.fullmatch(line)
        if comment is not None:
            kind, name, rest = comment.groups()
            seen = parsed.helps if kind == "HELP" else parsed.types
            if name in seen:
                parsed.problems.append(f"a second # {kind} line for {name}")
            seen[name] = rest
            continue

        if line.startswith("#"):
            continue

        sample = SAMPLE.fullmatch(line)
        if sample is None:
            parsed.problems.append(f"an unreadable line: {line!r}")
            continue

        name, labels, value = sample.groups()
        if labels is not None:
            parsed.labels[name] = parse_labels(labels, line, parsed.problems)
            if name != BUILD_INFO or set(parsed.labels[name]) != {BUILD_INFO_LABEL}:
                parsed.problems.append(f"a labelled sample other than {BUILD_INFO}{{{BUILD_INFO_LABEL}}}: {line!r}")
        if name in parsed.samples:
            parsed.problems.append(f"a second sample of {name}")

        try:
            parsed.samples[name] = float(value)
        except ValueError:
            parsed.problems.append(f"a sample that is not a number: {line!r}")

    return parsed


def parse_labels(braced: str, line: str, problems: list[str]) -> dict[str, str]:
    """The `{name="value",...}` label set of a sample, unescaped as the text format requires."""
    inner = braced[1:-1].rstrip(",")
    pairs = [part for part in re.split(r',(?=[a-zA-Z_][a-zA-Z0-9_]*=")', inner) if part]
    labels: dict[str, str] = {}

    for pair in pairs:
        label = LABEL.fullmatch(pair)
        if label is None:
            problems.append(f"an unreadable label {pair!r}: {line!r}")
            continue

        name, raw = label.groups()
        labels[name] = re.sub(r'\\[\\"n]', lambda escape: LABEL_ESCAPES[escape.group(0)], raw)

    return labels


def read_metrics(server: ServerProcess) -> MetricsReply:
    """`GET /metrics` on the metrics listener; a refused or broken connection is reported, not raised."""
    if server.metrics_port is None:
        return MetricsReply(error="the server was given no metrics port")

    try:
        connection = HTTPConnection(HOST, server.metrics_port, timeout=REQUEST_SECONDS)
        try:
            connection.request("GET", METRICS_PATH)
            response = connection.getresponse()
            body = response.read().decode("utf-8", errors="replace")
            return MetricsReply(response.status, response.getheader("Content-Type", ""), body)
        finally:
            connection.close()
    except (OSError, HTTPException) as error:
        return MetricsReply(error=f"{type(error).__name__}: {error} on port {server.metrics_port}")


def expect_exposition(reply: MetricsReply) -> Exposition:
    """The parsed metrics of a 200 reply that breaks no rule of the format and holds samples."""
    assert reply.status == 200, reply.describe()

    parsed = parse_exposition(reply.body)
    assert not parsed.problems, f"the metrics break the exposition format: {parsed.problems}\n{reply.body}"
    assert parsed.samples, f"the metrics hold no sample:\n{reply.body}"
    return parsed


def current_metrics(server: ServerProcess) -> Exposition:
    return expect_exposition(read_metrics(server))


def snapshot(server: ServerProcess) -> tuple[Exposition | None, str]:
    """The metrics now, or None and why not, for a baseline taken without failing the step."""
    reply = read_metrics(server)
    try:
        return expect_exposition(reply), ""
    except AssertionError as error:
        return None, str(error)


def expect_metrics_reach(server: ServerProcess, reached: Callable[[Exposition], bool], what: str, seconds: float = METRICS_WAIT_SECONDS) -> Exposition:
    def attempt() -> Exposition | None:
        parsed = current_metrics(server)
        return parsed if reached(parsed) else None

    try:
        return expect_eventually(attempt, seconds, what)
    except AssertionError as error:
        raise AssertionError(f"{what} within {seconds} seconds: {error}\n{server.output}") from error


def expect_metric_rises(server: ServerProcess, baseline: Exposition, name: str, seconds: float) -> None:
    before = baseline.value(name)
    expect_metrics_reach(server, lambda parsed: parsed.value(name) > before, f"{name} rising above {before:g}", seconds)


def expect_metric_stays(server: ServerProcess, baseline: Exposition, name: str, gauge: str, gauge_value: float) -> None:
    """After ABSENCE_SECONDS, `name` still holds its baseline and `gauge` reads `gauge_value`."""
    time.sleep(ABSENCE_SECONDS)
    parsed = current_metrics(server)
    assert parsed.value(name) == baseline.value(name), f"{name} moved from {baseline.value(name):g} to {parsed.value(name):g}"
    assert parsed.value(gauge) == gauge_value, f"{gauge} reads {parsed.value(gauge):g}, expected {gauge_value:g}"

