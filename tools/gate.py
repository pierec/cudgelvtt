#!/usr/bin/env -S uv run
"""Decide whether the working tree may be committed."""

import argparse
import json
import os
import re
import subprocess
import sys
from datetime import date
from pathlib import Path

import pytest
from _pytest.mark.expression import Expression

from spec_coverage import load_scenarios

ROOT =Path(__file__).resolve().parents[1]
ACCEPTANCE = ROOT / "acceptance.md"
RESULTS = ROOT / "out" / "bdd-results.json"
DEFECTS = ROOT / "spec" / "vtt-defects.md"

ScenarioKey = tuple[str, str]
Statuses = dict[ScenarioKey, str]

ALL_SCENARIOS = None
CUMULATIVE_SELECTORS: dict[str, str | None] = {
    "M1": "http and (conf or cham or api)",
    "M2": "http",
    "M3": "http or (ui and not undo)",
    "M3b": "http or (ui and not undo)",
    "M3c": "http or (ui and not undo)",
    "M4": ALL_SCENARIOS,
    "M5": ALL_SCENARIOS,
    "M6": ALL_SCENARIOS,
}

PROTECTED = ("tests/features", "spec/vtt-spec.md")
FEATURE_ESCAPE_RE = re.compile(r"(?<!\S)@(wip|skip|xfail)\b")
PYTHON_ESCAPE_RE = re.compile(r"pytest\.(skip|xfail|importorskip)|mark\.(skip|skipif|xfail)|collect_ignore|--deselect|--ignore\b")
SCENARIO_ROW_RE = re.compile(r"^\| (\S+\.feature) \| (.+) \| (PASS|FAIL|NOT RUN) \|$", re.M)
RETRY_ENV = "GATE_RETRY_SCENARIOS"
WORKERS = os.environ.get("BDD_WORKERS", "3")


class GateFailure(Exception):
    pass


def pytest_collection_modifyitems(items: list[pytest.Item]) -> None:
    raw = os.environ.get(RETRY_ENV)
    if raw is None:
        return

    wanted = {tuple(key) for key in json.loads(raw)}
    items[:] = [item for item in items if scenario_key(item) in wanted]


def scenario_key(item: pytest.Item) -> ScenarioKey:
    feature_path, _, name = item.obj.__doc__.partition(": ")
    return (Path(feature_path).name, name)


def git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True).stdout


def require_make(target: str) -> None:
    if subprocess.run(["make", target], cwd=ROOT).returncode != 0:
        raise GateFailure(f"make {target} failed")


def staged_protected_paths() -> list[str]:
    return [path for path in staged_paths() if path.startswith(PROTECTED)]


def staged_paths() -> list[str]:
    return git("diff", "--cached", "--name-only", "--no-renames").splitlines()


def changed_protected_paths() -> list[str]:
    status = git("status", "--porcelain", "--untracked-files=all", "--no-renames", "--", *PROTECTED)
    return [line[3:] for line in status.splitlines()]


def escape_hatches() -> list[str]:
    tests = ROOT / "tests"
    found = [f"{path.relative_to(ROOT)}: @{tag}" for path in tests.rglob("*.feature") for tag in FEATURE_ESCAPE_RE.findall(path.read_text())]

    for path in [*tests.rglob("*.py"), ROOT / "pyproject.toml"]:
        found += [f"{path.relative_to(ROOT)}: {match.group()}" for match in PYTHON_ESCAPE_RE.finditer(path.read_text())]
    return found


def require_contract_intact(protected: list[str]) -> None:
    if protected:
        raise GateFailure("protected files changed: " + ", ".join(protected))

    if hatches := escape_hatches():
        raise GateFailure("scenarios are being escaped: " + ", ".join(hatches))


def require_hooks_installed() -> None:
    if git("config", "core.hooksPath").strip() != ".githooks":
        raise GateFailure("git hooks are not installed; run make hooks")


def parse_statuses(acceptance: str) -> Statuses:
    return {(file, name): status for file, name, status in SCENARIO_ROW_RE.findall(acceptance)}


def regressions(baseline: Statuses, current: Statuses) -> list[ScenarioKey]:
    return [key for key, status in baseline.items() if status == "PASS" and current.get(key, "PASS") != "PASS"]


def baseline_statuses() -> Statuses:
    baseline = parse_statuses(git("show", "HEAD:acceptance.md"))
    if not baseline:
        raise GateFailure("HEAD has no scenario table in acceptance.md, so there is no baseline")
    return baseline


def describe(keys: list[ScenarioKey]) -> str:
    return "; ".join(f"{file}: {name}" for file, name in keys)


def require_staged_acceptance_keeps_passes() -> None:
    if "acceptance.md" not in staged_paths():
        return

    staged = parse_statuses(git("show", ":acceptance.md"))
    if not staged:
        raise GateFailure("the staged acceptance.md has no scenario table")

    if lost := regressions(baseline_statuses(), staged):
        raise GateFailure("the staged acceptance.md loses passing scenarios; run make gate first: " + describe(lost))


def run_scenarios(args: list[str], env: dict[str, str] | None = None) -> int:
    return subprocess.run([sys.executable, "-m", "pytest", *args], cwd=ROOT, env=env).returncode


def run_selector(selector: str | None) -> None:
    RESULTS.unlink(missing_ok=True)
    returncode = run_scenarios(["-n", WORKERS, "--dist", "worksteal", *(["-m", selector] if selector else [])])

    if returncode not in (pytest.ExitCode.OK, pytest.ExitCode.TESTS_FAILED) or not RESULTS.exists():
        raise GateFailure(f"the acceptance suite did not complete (pytest exit code {returncode})")


def retry_scenarios(keys: list[ScenarioKey]) -> set[ScenarioKey]:
    first_run = json.loads(RESULTS.read_text())
    env = {**os.environ, RETRY_ENV: json.dumps(keys), "PYTHONPATH": str(ROOT / "tools")}
    returncode = run_scenarios(["-p", "gate"], env)

    if returncode not in (pytest.ExitCode.OK, pytest.ExitCode.TESTS_FAILED):
        raise GateFailure(f"the flake retry did not complete (pytest exit code {returncode})")

    passed = {(row["file"], row["scenario"]) for row in json.loads(RESULTS.read_text()) if row["status"] == "PASS"} & set(keys)
    for row in first_run:
        if (row["file"], row["scenario"]) in passed:
            row["status"] = "PASS"

    RESULTS.write_text(json.dumps(first_run, indent=1))
    return passed


def open_defects() -> list[str]:
    if not DEFECTS.exists():
        return []
    return [line for line in DEFECTS.read_text().splitlines() if line.startswith("- ") and line.rstrip().endswith("| open")]


def record_flake(key: ScenarioKey) -> None:
    file, name = key
    label = f"`{file}`: {name}"

    if not any(label in entry for entry in open_defects()):
        with DEFECTS.open("a") as queue:
            queue.write(f"\n- {date.today()} | flake | {label} | failed, then passed on retry | open\n")


def require_no_regressions(selector: str | None) -> None:
    selected = set(selected_scenarios(selector))
    baseline = {key: status for key, status in baseline_statuses().items() if key in selected}
    current = parse_statuses(ACCEPTANCE.read_text())
    lost = regressions(baseline, current)

    if retryable := [key for key in lost if current[key] == "FAIL"]:
        flakes = retry_scenarios(retryable)
        for key in sorted(flakes):
            record_flake(key)

        require_make("spec-coverage")
        lost = regressions(baseline, parse_statuses(ACCEPTANCE.read_text()))

    if lost:
        raise GateFailure("regressions: " + describe(lost))


def selected_scenarios(selector: str | None) -> list[ScenarioKey]:
    expression = None if selector is None else Expression.compile(selector)
    return [(s.file, s.name) for s in load_scenarios() if expression is None or expression.evaluate(s.tags.__contains__)]


def require_all_green(selector: str | None) -> None:
    statuses = parse_statuses(ACCEPTANCE.read_text())
    not_green = [key for key in selected_scenarios(selector) if statuses.get(key) != "PASS"]

    if not_green:
        raise GateFailure(f"{len(not_green)} scenarios are not green: " + describe(not_green[:10]))

    if entries := open_defects():
        raise GateFailure(f"{len(entries)} entries in spec/vtt-defects.md are still open")


def fast_gate() -> None:
    require_contract_intact(staged_protected_paths())
    require_staged_acceptance_keeps_passes()
    require_make("step-lint")


def full_gate(milestone: str, final: bool) -> None:
    require_hooks_installed()
    require_contract_intact(changed_protected_paths())

    for target in ("check", "check-arch", "test", "client-check", "lockfile-check", "client-signatures", "step-lint", "build", "test-transport"):
        require_make(target)

    if final:
        require_make("client-audit")

    selector = CUMULATIVE_SELECTORS[milestone]
    run_selector(selector)
    require_make("spec-coverage")
    require_no_regressions(selector)

    if final:
        require_all_green(selector)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--milestone", choices=sorted(CUMULATIVE_SELECTORS))
    parser.add_argument("--final", action="store_true", help="also require every selected scenario to pass")
    parser.add_argument("--fast", action="store_true", help="run only the pre-commit checks on staged files")
    args = parser.parse_args()

    if not args.fast and not args.milestone:
        parser.error("--milestone is required unless --fast is given")

    try:
        fast_gate() if args.fast else full_gate(args.milestone, args.final)
    except GateFailure as failure:
        print(f"gate: FAIL: {failure}", file=sys.stderr)
        return 1

    print("gate: PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
