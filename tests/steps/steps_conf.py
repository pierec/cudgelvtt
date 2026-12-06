"""Step definitions: conf."""

import shlex
import socket
from html.parser import HTMLParser
from http.client import HTTPConnection

from pytest_bdd import given, then, when

from steps.harness import HOST, binary_version, expect_version_line, listening_ports, listening_sockets
from steps.metrics import BUILD_INFO, BUILD_INFO_LABEL, Exposition, MetricsReply, expect_exposition, expect_metrics_reach, read_metrics
from steps.rx import ENUM, QUOTED, WHO, rx
from steps.server_log import (
    CHAMBER_CREATED,
    CHAMBER_FLUSHED,
    LEVELS,
    MEMBER_ABSENT,
    MEMBER_PRESENT,
    OBOL_REJECTED,
    REQUEST_ID,
    Fields,
    expect_level_absent,
    expect_level_logged,
    expect_logged_entry,
    is_logfmt_line,
    member_identity,
    parse_fields,
    server_lines,
)
from steps.vtt import Vtt


def write_working_file(vtt: Vtt, name: str, content: str) -> None:
    vtt.server.write_file(name, content.strip("\n") + "\n")


def start_expecting_serving(vtt: Vtt) -> None:
    vtt.server.start()


def start_expecting_exit(vtt: Vtt) -> None:
    vtt.server.start(free_port_env=False, wait_ready=False)


@given(rx("a working directory with {name} containing:", name=QUOTED("name")))
@given(rx("a config file {name} containing:", name=QUOTED("name")))
def _(vtt: Vtt, name: str, docstring: str):
    write_working_file(vtt, name, docstring)


@when("the server is started in an empty directory on a free port")
def _(vtt: Vtt):
    vtt.server.forced_metrics = False
    start_expecting_serving(vtt)


@when("the server is started in that directory on a free port")
def _(vtt: Vtt):
    start_expecting_serving(vtt)


@when("the server is started with metrics enabled on a port already in use")
def _(vtt: Vtt):
    vtt.server.configure("metrics.enable", "true")
    vtt.server.configure("metrics.port", vtt.server.occupy_port())
    vtt.server.start(wait_ready=False)


@when("the operator reads the metrics")
def _(vtt: Vtt):
    vtt.server.ensure_started()
    vtt.metrics_reply = read_metrics(vtt.server)


@when(rx("a visitor requests the path {path}", path=QUOTED("path")))
def _(vtt: Vtt, path: str):
    vtt.server.ensure_started()
    vtt.visitor.get(path)


@when(rx("the server is started with --config {name} on a free port", name=QUOTED("name")))
def _(vtt: Vtt, name: str):
    vtt.server.args = ["--config", name]
    start_expecting_serving(vtt)


@when(rx("the server is started with environment {name} set to {value} on a free port", name=QUOTED("name"), value=QUOTED("value")))
def _(vtt: Vtt, name: str, value: str):
    vtt.server.set_env(name, value)
    start_expecting_serving(vtt)


@when(rx("the server is started with environment {name} set to {value}", name=QUOTED("name"), value=QUOTED("value")))
def _(vtt: Vtt, name: str, value: str):
    vtt.server.set_env(name, value)
    vtt.server.start(wait_ready=False)


@when(rx("the server is run with {args}", args=QUOTED("args")))
def _(vtt: Vtt, args: str):
    vtt.server.args = shlex.split(args)
    start_expecting_exit(vtt)


@when("the server is run with the argument:")
def _(vtt: Vtt, docstring: str):
    vtt.server.args = [docstring.strip("\n")]
    start_expecting_exit(vtt)


@when("the server is started in that directory")
def _(vtt: Vtt):
    start_expecting_exit(vtt)


@then("the server accepts requests")
def _(vtt: Vtt):
    reply = vtt.visitor.get("/")
    assert reply.status == 200, f"landing page answered {reply.status}"


@then("the server accepts requests on that port")
def _(vtt: Vtt):
    port = vtt.server.port
    assert port is not None, "the server was never given a port"

    connection = HTTPConnection(HOST, port, timeout=5)
    try:
        connection.request("GET", "/")
        status = connection.getresponse().status
    finally:
        connection.close()

    assert status == 200, f"landing page on port {port} answered {status}"


@then(rx("a {name} directory exists in the working directory", name=QUOTED("name")))
def _(vtt: Vtt, name: str):
    assert (vtt.workdir / name).is_dir(), f"no directory {name!r} in {sorted(p.name for p in vtt.workdir.iterdir())}"


@then(rx("the server exits non-zero naming {key}", key=QUOTED("key")))
def _(vtt: Vtt, key: str):
    code = vtt.server.wait_for_exit(5.0)
    assert code is not None, f"the server kept running:\n{vtt.server.output}"
    assert code != 0, f"the server exited with status 0:\n{vtt.server.output}"
    assert key in vtt.server.output, f"the output does not name {key!r}:\n{vtt.server.output}"


@then("the server prints its version and exits 0")
def _(vtt: Vtt):
    code = vtt.server.wait_for_exit(5.0)
    assert code is not None, f"the server kept running:\n{vtt.server.output}"
    assert code == 0, f"the server exited with status {code}:\n{vtt.server.output}"
    expect_version_line(vtt.server.stdout.lines())


@then(rx("no {name} directory exists in the working directory", name=QUOTED("name")))
def _(vtt: Vtt, name: str):
    assert not (vtt.workdir / name).exists(), f"{name!r} exists in {sorted(p.name for p in vtt.workdir.iterdir())}"


@then("the server exits non-zero")
def _(vtt: Vtt):
    code = vtt.server.wait_for_exit(5.0)
    assert code is not None, f"the server kept running:\n{vtt.server.output}"
    assert code != 0, f"the server exited with status 0:\n{vtt.server.output}"


@then("the server listens on that port alone")
def _(vtt: Vtt):
    assert vtt.server.proc is not None and vtt.server.running, f"the server is not running:\n{vtt.server.output}"
    ports = listening_ports(vtt.server.proc.pid)
    assert ports == {vtt.server.port}, f"the server listens on {sorted(ports)}, expected only {vtt.server.port}"


def metrics_read(vtt: Vtt) -> MetricsReply:
    assert vtt.metrics_reply is not None, "the operator has not read the metrics"
    return vtt.metrics_reply


@then("the metrics are served as Prometheus text")
def _(vtt: Vtt):
    reply = metrics_read(vtt)
    expect_exposition(reply)

    media_type, *parameters = [part.strip().lower() for part in reply.content_type.split(";")]
    assert media_type == "text/plain", f"the metrics are served as {reply.content_type!r}, not text/plain"
    assert "version=0.0.4" in parameters, f"the metrics' Content-Type {reply.content_type!r} names no version=0.0.4"
    assert "charset=utf-8" in parameters, f"the metrics' Content-Type {reply.content_type!r} names no charset=utf-8"


@then("the metrics port is bound to loopback only")
def _(vtt: Vtt):
    assert vtt.server.proc is not None and vtt.server.running, f"the server is not running:\n{vtt.server.output}"
    port = vtt.server.metrics_port
    addresses = sorted(address for address, bound in listening_sockets(vtt.server.proc.pid) if bound == port)
    assert addresses, f"nothing of the server listens on metrics port {port}:\n{vtt.server.output}"
    assert addresses == ["127.0.0.1"], f"metrics port {port} is bound to {addresses}, expected 127.0.0.1 only"


@then("the metrics name no chamber id, obol, client id or display name")
def _(vtt: Vtt):
    reply = metrics_read(vtt)
    expect_exposition(reply)

    secrets: dict[str, str] = {}
    for chamber in vtt.chambers:
        secrets[f"chamber id {chamber.id}"] = chamber.id
        secrets[f"obol {chamber.obol}"] = chamber.obol
        secrets[f"obol secret of {chamber.id}"] = chamber.obol.rsplit("-", 1)[-1]
    for member in vtt.members.values():
        if member.client_id:
            secrets[f"{member.name}'s client id"] = member.client_id
            secrets[f"{member.name}'s display name"] = member.name
    assert secrets, "the scenario has no chamber or member to look for"

    leaked = [what for what, text in secrets.items() if text in reply.body]
    assert not leaked, f"the metrics contain {leaked}:\n{reply.body}"


@then("the metrics list, each with help and type:")
def _(vtt: Vtt, datatable: list[list[str]]):
    parsed = expect_exposition(metrics_read(vtt))

    for name, kind in datatable:
        assert parsed.helps.get(name, "").strip(), f"{name} has no # HELP text: {parsed.helps}"
        assert parsed.types.get(name) == kind, f"{name} is typed {parsed.types.get(name)!r}, expected {kind!r}"
        assert name in parsed.samples, f"{name} has no sample: {sorted(parsed.samples)}"


@then("the build info metric reads 1 labelled with the server's version")
def _(vtt: Vtt):
    parsed = expect_exposition(metrics_read(vtt))
    assert parsed.value(BUILD_INFO) == 1, f"{BUILD_INFO} reads {parsed.value(BUILD_INFO)}, expected 1"

    labels = parsed.labels.get(BUILD_INFO, {})
    expected = {BUILD_INFO_LABEL: binary_version()}
    assert labels == expected, f"{BUILD_INFO} is labelled {labels}, expected {expected}"


@then("only the build info metric carries a label")
def _(vtt: Vtt):
    parsed = expect_exposition(metrics_read(vtt))
    assert set(parsed.labels) == {BUILD_INFO}, f"the labelled metrics are {sorted(parsed.labels)}, expected only {BUILD_INFO}"
    assert set(parsed.labels[BUILD_INFO]) == {BUILD_INFO_LABEL}, f"{BUILD_INFO} carries labels {sorted(parsed.labels[BUILD_INFO])}, expected only {BUILD_INFO_LABEL}"


@then("the metrics read:")
def _(vtt: Vtt, datatable: list[list[str]]):
    expected = {name: float(value) for name, value in datatable}

    def matches(parsed: Exposition) -> bool:
        return all(parsed.value(name) == value for name, value in expected.items())

    parsed = expect_metrics_reach(vtt.server, matches, f"the metrics reading {expected}")
    actual = {name: parsed.value(name) for name in expected}
    assert actual == expected, f"the metrics read {actual}, expected {expected}"


def expect_request_id(fields: Fields, event: str, request_id: str | None) -> None:
    assert request_id, "the request answered with no X-Request-Id to look for"
    assert fields.get(REQUEST_ID) == request_id, f"the {event!r} line carries {REQUEST_ID}={fields.get(REQUEST_ID)}, expected {request_id}: {fields}"


@given("a server left at the default log level")
def _(vtt: Vtt):
    assert not vtt.server.running, "the log level must be chosen before the server starts"
    vtt.server.forced_log_level = None


@given(rx("{who} changed the display name to:", who=WHO()))
def _(vtt: Vtt, who: str, docstring: str):
    reply = vtt.member(who).rename(docstring.strip("\n"))
    assert reply.status == 200, f"{who} could not take the name {docstring!r}: {reply.status} {reply.text}"


@then("every server log line starts with a timestamp, a level and an event")
def _(vtt: Vtt):
    lines = server_lines(vtt.server.log)
    assert lines, "the server logged nothing"

    malformed = [line for line in lines if not is_logfmt_line(line)]
    assert not malformed, f"{len(malformed)} of {len(lines)} server log lines are not logfmt lines starting with ts, level and event: {malformed}"


@then("a server log line carries the value:")
def _(vtt: Vtt, docstring: str):
    """The value as written in the line, quotes and escapes included ([CONF-4b])."""
    expected = docstring.strip("\n")
    values = [value for line in server_lines(vtt.server.log) for value in (parse_fields(line) or {}).values()]
    assert expected in values, f"no server log line carries the value {expected}:\n{vtt.server.output}"


@then(rx("the line logged for {who}'s connection carries the display name:", who=WHO()))
def _(vtt: Vtt, who: str, docstring: str):
    expected = docstring.strip("\n")
    fields = expect_logged_entry(vtt.server.log, MEMBER_PRESENT, None, vtt.log_mark, **member_identity(vtt.member(who)))
    assert fields.get("name") == expected, f"the line logged for {who}'s connection carries the name {fields.get('name')}, expected {expected}: {fields}"


@then(rx("the server log has no {level} line", level=ENUM("level", *LEVELS)))
def _(vtt: Vtt, level: str):
    expect_level_absent(vtt.server.log, level)


@then(rx("the server log has a {level} line", level=ENUM("level", *LEVELS)))
def _(vtt: Vtt, level: str):
    expect_level_logged(vtt.server.log, level, vtt.log_mark)


@then("the server has written nothing to standard output")
def _(vtt: Vtt):
    assert server_lines(vtt.server.log), "the server logged nothing at all"
    written = vtt.server.stdout.lines()
    assert not written, f"the server wrote {len(written)} lines to standard output: {written}"


@then("the line logged for the refused join carries the response's request id")
def _(vtt: Vtt):
    request_id = vtt.reply.request_id
    fields = expect_logged_entry(vtt.server.log, OBOL_REJECTED, None, vtt.log_mark, id=vtt.current_chamber.id)
    expect_request_id(fields, OBOL_REJECTED, request_id)


@then(rx("the line logged for the chamber's creation carries the request id {request_id}", request_id=QUOTED("request_id")))
def _(vtt: Vtt, request_id: str):
    fields = expect_logged_entry(vtt.server.log, CHAMBER_CREATED, None, vtt.log_mark, id=vtt.current_chamber.id)
    expect_request_id(fields, CHAMBER_CREATED, request_id)


@then(rx("the line logged for {who}'s {moment} carries the request id of {owner}'s stream", who=WHO(), moment=ENUM("moment", "first connection", "last disconnection"), owner=WHO("owner")))
def _(vtt: Vtt, who: str, moment: str, owner: str):
    event = MEMBER_PRESENT if moment == "first connection" else MEMBER_ABSENT
    request_id = vtt.member(owner).stream.headers.get("x-request-id")
    fields = expect_logged_entry(vtt.server.log, event, None, vtt.log_mark, **member_identity(vtt.member(who)))
    expect_request_id(fields, event, request_id)


@then("the line logged for the chamber's storage write carries no request id")
def _(vtt: Vtt):
    fields = expect_logged_entry(vtt.server.log, CHAMBER_FLUSHED, None, 0, id=vtt.current_chamber.id)
    assert REQUEST_ID not in fields, f"the line logged for the chamber's storage write carries a request id: {fields}"


class LinkTargets(HTMLParser):
    """The `href` of every link in a page."""

    def __init__(self) -> None:
        super().__init__()
        self.hrefs: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        href = dict(attrs).get("href")
        if tag == "a" and href is not None:
            self.hrefs.append(href)


@then(rx("the landing page response links to {url}", url=QUOTED("url")))
def _(vtt: Vtt, url: str):
    reply = vtt.reply
    assert reply.status == 200, f"the landing page answered {reply.status} {reply.text}"
    links = LinkTargets()
    links.feed(reply.text)
    assert url in links.hrefs, f"the landing page links to {links.hrefs}, not {url!r}"


def peer_seen_from(address: str) -> str:
    """The address a listener on HOST sees for a connection made from the local `address`."""
    with socket.socket() as listener, socket.socket() as client:
        listener.bind((HOST, 0))
        listener.listen(1)
        client.bind((address, 0))
        client.connect(listener.getsockname())
        accepted, peer = listener.accept()
        accepted.close()
        return peer[0]


@given(rx("{who}'s requests come from the address {address}", who=WHO(), address=QUOTED("address")))
def _(vtt: Vtt, who: str, address: str):
    seen = peer_seen_from(address)
    assert seen == address, f"a connection from {address} arrives from {seen}"
    vtt.member(who).send_from(address)
