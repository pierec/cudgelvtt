"""Step definitions: conf."""

from http.client import HTTPConnection

from pytest_bdd import given, then, when

from steps.harness import HOST
from steps.rx import QUOTED, rx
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
