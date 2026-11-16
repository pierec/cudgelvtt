"""Step definitions: conf."""

from http.client import HTTPConnection

from pytest_bdd import given, then, when

from steps.harness import HOST
from steps.rx import QUOTED, WHO, rx
from steps.server_log import REQUEST_ID, Fields, expect_logged_entry, is_logfmt_line, member_identity, server_lines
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
@when("the server is started in that directory on a free port")
def _(vtt: Vtt):
    start_expecting_serving(vtt)


@when(rx("the server is started with --config {name} on a free port", name=QUOTED("name")))
def _(vtt: Vtt, name: str):
    vtt.server.args = ["--config", name]
    start_expecting_serving(vtt)


@when(rx("the server is started with environment {name} set to {value} on a free port", name=QUOTED("name"), value=QUOTED("value")))
def _(vtt: Vtt, name: str, value: str):
    vtt.server.set_env(name, value)
    start_expecting_serving(vtt)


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


@then(rx("the server log records {event} for {who} with:", event=QUOTED("event"), who=WHO()))
def _(vtt: Vtt, event: str, who: str, docstring: str):
    key, _, value = docstring.strip("\n").partition("=")
    fields = expect_logged_entry(vtt.server.log, event, None, vtt.log_mark, **member_identity(vtt.member(who)))
    assert fields.get(key) == value, f"the {event!r} line has {key}={fields.get(key)}, expected {key}={value}"


@then("the server has written nothing to standard output")
def _(vtt: Vtt):
    assert server_lines(vtt.server.log), "the server logged nothing at all"
    written = vtt.server.stdout.lines()
    assert not written, f"the server wrote {len(written)} lines to standard output: {written}"


@then(rx("the {event} line carries the response's request id", event=QUOTED("event")))
def _(vtt: Vtt, event: str):
    request_id = vtt.reply.request_id
    fields = expect_logged_entry(vtt.server.log, event, None, vtt.log_mark, id=vtt.current_chamber.id)
    expect_request_id(fields, event, request_id)


@then(rx("the {event} line carries the request id {request_id}", event=QUOTED("event"), request_id=QUOTED("request_id")))
def _(vtt: Vtt, event: str, request_id: str):
    fields = expect_logged_entry(vtt.server.log, event, None, vtt.log_mark, id=vtt.current_chamber.id)
    expect_request_id(fields, event, request_id)


@then(rx("the {event} line for {who} carries the request id of {owner}'s stream", event=QUOTED("event"), who=WHO(), owner=WHO("owner")))
def _(vtt: Vtt, event: str, who: str, owner: str):
    request_id = vtt.member(owner).stream.headers.get("x-request-id")
    fields = expect_logged_entry(vtt.server.log, event, None, vtt.log_mark, **member_identity(vtt.member(who)))
    expect_request_id(fields, event, request_id)


@then(rx("the {event} line for the chamber carries no request id", event=QUOTED("event")))
def _(vtt: Vtt, event: str):
    fields = expect_logged_entry(vtt.server.log, event, None, 0, id=vtt.current_chamber.id)
    assert REQUEST_ID not in fields, f"the {event!r} line carries a request id: {fields}"
