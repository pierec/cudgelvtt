"""Shared pytest fixtures and hooks: the lazy server, the scenario context, result recording."""

import json
import os
import sys
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest
from pytest_bdd.parser import Feature, Scenario, Step

from steps.harness import ServerProcess, binary_path
from steps.vtt import Vtt


@pytest.fixture(scope="session")
def vtt_binary() -> str:
    path = binary_path()
    if not os.path.exists(path):
        pytest.fail(f"VTT binary not found at {path}; run `make build`", pytrace=False)
    return path


_servers: dict[str, ServerProcess] = {}


@pytest.fixture
def server(request: pytest.FixtureRequest, vtt_binary: str, tmp_path: Path) -> Iterator[ServerProcess]:
    process = ServerProcess(vtt_binary, tmp_path / "work")
    _servers[request.node.nodeid] = process
    yield process
    process.close()
    _servers.pop(request.node.nodeid, None)


@pytest.fixture
def vtt(server: ServerProcess) -> Iterator[Vtt]:
    context = Vtt(server)
    yield context
    context.close()


def pytest_bdd_before_step_call(
    request: pytest.FixtureRequest, feature: Feature, scenario: Scenario, step: Step, step_func: Callable, step_func_args: dict
) -> None:
    if step.type == "when":
        request.getfixturevalue("vtt").begin_when()


_results: dict[tuple[str, str], str] = {}


_scenario_keys: dict[str, tuple[str, str]] = {}


def pytest_bdd_before_scenario(request: pytest.FixtureRequest, feature: Feature, scenario: Scenario) -> None:
    _scenario_keys[request.node.nodeid] = (Path(feature.filename).name, scenario.name)


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(item: pytest.Item, call: pytest.CallInfo):
    outcome = yield
    report = outcome.get_result()
    attach_server_log(item, report)
    key = _scenario_keys.get(item.nodeid)
    if key is None or (report.when != "call" and report.passed):
        return

    status = "PASS" if report.passed else "FAIL"
    if _results.get(key) != "FAIL":
        _results[key] = status


def pytest_sessionfinish(session: pytest.Session) -> None:
    if "steps.chamber" in sys.modules:
        sys.modules["steps.chamber"].shutdown_browser()
    if not _results:
        return

    path = Path(session.config.rootpath) / "out" / "bdd-results.json"
    path.parent.mkdir(exist_ok=True)
    rows = [{"file": f, "scenario": s, "status": st} for (f, s), st in _results.items()]
    path.write_text(json.dumps(rows, indent=1))


def attach_server_log(item: pytest.Item, report: pytest.TestReport) -> None:
    context = _servers.get(item.nodeid)
    if report.failed and context is not None and context.ever_started:
        report.sections.append(("Server log", context.output))
    attach_page_errors(item, report)


def attach_page_errors(item: pytest.Item, report: pytest.TestReport) -> None:
    scenario = getattr(item, "funcargs", {}).get("vtt")
    if not report.failed or scenario is None:
        return

    for who, page in scenario.chamber_pages.items():
        errors = page.collected_page_errors()
        if errors:
            report.sections.append((f"Page errors ({who})", "\n".join(errors)))
