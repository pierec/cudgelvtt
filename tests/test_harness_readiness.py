"""Harness regressions: readiness proves the public listener, and one start never shares a port.

Not a scenario: this is the acceptance harness itself, so no feature file or spec ID covers it.
"""

from collections.abc import Iterator
from pathlib import Path

import pytest

from steps.harness import ServerProcess, ServerStartError, binary_path, free_port, listening_ports

START_TIMEOUT = "1.0"


def make_server(tmp_path: Path) -> ServerProcess:
    return ServerProcess(binary_path(), tmp_path / "work")


@pytest.fixture
def server(tmp_path: Path) -> Iterator[ServerProcess]:
    process = make_server(tmp_path)
    yield process
    process.close()


def test_metrics_port_equal_to_listen_port_fails_start(server: ServerProcess) -> None:
    port = free_port()
    server.port = port
    server.configure("metrics.port", port)

    with pytest.raises(ServerStartError):
        server.start()

    assert not server.running


def test_metrics_port_from_config_equal_to_listen_port_fails_readiness(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("VTT_START_TIMEOUT", START_TIMEOUT)
    server = make_server(tmp_path)
    port = free_port()
    server.port = port
    server.args = ["--config", "cudgelvtt.conf"]
    server.write_file("cudgelvtt.conf", f"metrics.enable = true\nmetrics.port = {port}\n")

    try:
        with pytest.raises(ServerStartError):
            server.start()
        assert not server.running
    finally:
        server.close()


def test_harness_allocates_distinct_ports(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    server = make_server(tmp_path)
    first = free_port()
    second = free_port()
    while second == first:
        second = free_port()
    candidates = iter((first, first, second))
    monkeypatch.setattr("steps.harness.free_port", lambda: next(candidates, second))

    try:
        server.start()
        assert server.port is not None and server.metrics_port is not None
        assert server.port != server.metrics_port
        assert server.proc is not None
        assert {server.port, server.metrics_port} <= listening_ports(server.proc.pid)
    finally:
        server.close()
