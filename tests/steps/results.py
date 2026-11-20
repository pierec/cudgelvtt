"""Records each scenario's outcome, and the pytest node IDs that ran it, in out/bdd-results.json.

Registered from tests/conftest.py rather than a nested conftest: under xdist the controller does not
collect, so only plugins loaded at startup see the reports that workers send back.
"""

import json
from pathlib import Path

import pytest
from pytest_bdd.parser import Feature, Scenario

SCENARIO_KEY = "scenario_key"

_results: dict[tuple[str, str], str] = {}
_nodeids: dict[tuple[str, str], set[str]] = {}


def pytest_bdd_before_scenario(request: pytest.FixtureRequest, feature: Feature, scenario: Scenario) -> None:
    request.node.user_properties.append((SCENARIO_KEY, (Path(feature.filename).name, scenario.name)))


def pytest_runtest_logreport(report: pytest.TestReport) -> None:
    key = dict(report.user_properties).get(SCENARIO_KEY)
    if key is None or (report.when != "call" and report.passed):
        return

    key = tuple(key)
    _nodeids.setdefault(key, set()).add(report.nodeid)

    status = "PASS" if report.passed else "FAIL"
    if _results.get(key) != "FAIL":
        _results[key] = status


def pytest_sessionfinish(session: pytest.Session) -> None:
    if is_xdist_worker(session.config) or not _results:
        return

    path = Path(session.config.rootpath) / "out" / "bdd-results.json"
    path.parent.mkdir(exist_ok=True)
    rows = [
        {"file": f, "scenario": s, "status": st, "nodeids": sorted(_nodeids[(f, s)])} for (f, s), st in _results.items()
    ]
    path.write_text(json.dumps(rows, indent=1))


def is_xdist_worker(config: pytest.Config) -> bool:
    return hasattr(config, "workerinput")
