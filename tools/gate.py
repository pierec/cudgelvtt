#!/usr/bin/env -S uv run
"""Decide whether the working tree may be committed."""

import argparse
import difflib
import json
import os
import re
import subprocess
import sys
import tempfile
from datetime import date
from pathlib import Path
from typing import NamedTuple

import pytest
from bdd_lock import bdd_lock
from spec_coverage import load_scenarios

ROOT =Path(__file__).resolve().parents[1]
ACCEPTANCE = ROOT / "acceptance.md"
RESULTS = ROOT / "out" / "bdd-results.json"
FINAL_RECORD = ROOT / "out" / "gate-final-tree"
LOCK = ROOT / "out" / ".bdd.lock"
DEFECTS = ROOT / "spec" / "vtt-defects.md"
BACKLOG = ROOT / "spec" / "vtt-backlog.md"
FLAKE_ESCALATION = 3

ScenarioKey = tuple[str, str]
Statuses = dict[ScenarioKey, str]
Fingerprint = tuple[int, int, int]

PROTECTED = ("tests/features", "spec/vtt-spec.md", "spec/vtt-decisions.md")
FEATURE_ESCAPE_RE = re.compile(r"(?<!\S)@(wip|skip|xfail)\b")
PYTHON_ESCAPE_RE = re.compile(r"pytest\.(skip|xfail|importorskip)|mark\.(skip|skipif|xfail)|collect_ignore|--deselect|--ignore\b")
SCENARIO_ROW_RE = re.compile(r"^\| (\S+\.feature) \| (.+) \| (PASS|FAIL|NOT RUN) \|$", re.M)
WORKERS = os.environ.get("BDD_WORKERS", "3")

SUITE_FREE_DIRS = (".claude/", ".pi/", ".githooks/", "doc/", "spec/adr/")
SUITE_FREE_FILES = frozenset({
    "spec/vtt-testing.md",
    "spec/vtt-decisions.md",
    "spec/vtt-defects.md",
    "spec/vtt-backlog.md",
    "spec/vtt-visual-design.md",
    "tools/gate.py",
    "tools/bdd_lock.py",
    "tools/test_bdd_lock.py",
    "tools/test_gate.py",
    "tools/spec.py",
    "tools/test_spec.py",
    "tools/retro_digest.py",
    "tools/test_retro_digest.py",
    "tools/release_tag.py",
    "tools/test_release_tag.py",
    "tools/contract_commit.py",
    "tools/test_contract_commit.py",
    "tools/land.py",
    "tools/test_land.py",
    "tools/worktree_guard.py",
    "tools/step_lint.py",
    "tools/lockfile_check.py",
    "tools/perf.py",
    "tools/shots.py",
    "tools/readme_shots.py",
    "tools/readme_shots_img_00.png",
    "VERSION",
})
MATRIX_TOOLING = frozenset({"tools/spec_coverage.py"})
CHEAP_TARGETS = ("check", "vet", "check-arch", "test", "client-check", "lockfile-check", "client-signatures", "step-lint")
TOOL_TARGETS = ("tool-test", "step-lint", "lockfile-check")
RELEASE_TARGETS = ("release-check",)


class GateFailure(Exception):
    pass


class TreeIds(NamedTuple):
    full: str
    suite: str


def git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True).stdout


def require_make(target: str) -> None:
    if subprocess.run(["make", target], cwd=ROOT).returncode != 0:
        raise GateFailure(f"make {target} failed")


def staged_protected_paths() -> list[str]:
    return [path for path in staged_paths() if path.startswith(PROTECTED)]


def staged_paths() -> list[str]:
    return git("diff", "--cached", "--name-only", "--no-renames").splitlines()


def reaches_suite(path: str) -> bool:
    if path.startswith(SUITE_FREE_DIRS) or path in SUITE_FREE_FILES:
        return False
    top_level_doc = "/" not in path and path.endswith(".md") and path != "acceptance.md"
    return not top_level_doc


def changed_paths(base: str) -> set[str]:
    listings = (
        git("diff", "--name-only", "-z", "--no-renames", base),
        git("diff", "--cached", "--name-only", "-z", "--no-renames", base),
        git("ls-files", "-z", "--others", "--exclude-standard"),
    )
    return {path for listing in listings for path in listing.split("\0") if path}


def merge_base() -> str | None:
    return git("merge-base", "HEAD", "main").strip() or None


def changes_since(base: str | None) -> set[str] | None:
    return None if base is None else changed_paths(base)


def suite_relevant(changed: set[str] | None) -> list[str]:
    if changed is None:
        return ["(no merge-base with main)"]
    return sorted(path for path in changed if reaches_suite(path))


def cheap_targets(changed: set[str] | None) -> tuple[str, ...]:
    release = RELEASE_TARGETS if changed is not None and "VERSION" in changed else ()

    if changed is None or any(reaches_suite(path) for path in changed):
        return CHEAP_TARGETS + release

    tools = TOOL_TARGETS if any(path.startswith("tools/") for path in changed) else ()
    return tools + release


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


def binary_path() -> Path:
    return Path(os.environ.get("VTT_BINARY", ROOT / "out" / "cudgelvtt"))


def binary_fingerprint() -> Fingerprint:
    stat = binary_path().stat()
    return stat.st_ino, stat.st_size, stat.st_mtime_ns


def require_binary_unchanged(built: Fingerprint) -> None:
    try:
        unchanged = binary_fingerprint() == built
    except FileNotFoundError:
        unchanged = False

    if not unchanged:
        raise GateFailure(
            f"{binary_path()} was rewritten during the run, likely by a build outside the gate; "
            "its scenario results are not evidence and no flakes were recorded; rerun the gate"
        )


def run_scenarios(args: list[str]) -> int:
    return subprocess.run([sys.executable, "-m", "pytest", *args], cwd=ROOT).returncode


def run_suite() -> None:
    RESULTS.unlink(missing_ok=True)
    returncode = run_scenarios(["-n", WORKERS, "--dist", "worksteal"])

    if returncode not in (pytest.ExitCode.OK, pytest.ExitCode.TESTS_FAILED) or not RESULTS.exists():
        raise GateFailure(f"the acceptance suite did not complete (pytest exit code {returncode})")


def retry_scenarios(keys: list[ScenarioKey]) -> set[ScenarioKey]:
    first_run = json.loads(RESULTS.read_text())
    wanted = set(keys)
    nodeids = [nodeid for row in first_run if (row["file"], row["scenario"]) in wanted for nodeid in row["nodeids"]]
    RESULTS.unlink()
    returncode = run_scenarios(nodeids)
    retried = json.loads(RESULTS.read_text()) if RESULTS.exists() else None

    if returncode not in (pytest.ExitCode.OK, pytest.ExitCode.TESTS_FAILED) or retried is None:
        RESULTS.write_text(json.dumps(first_run, indent=1))
        raise GateFailure(f"the flake retry did not complete (pytest exit code {returncode})")

    passed = {(row["file"], row["scenario"]) for row in retried if row["status"] == "PASS"} & wanted
    for row in first_run:
        if (row["file"], row["scenario"]) in passed:
            row["status"] = "PASS"

    RESULTS.write_text(json.dumps(first_run, indent=1))
    return passed


def open_defects() -> list[str]:
    if not DEFECTS.exists():
        return []
    return [line for line in DEFECTS.read_text().splitlines() if line.startswith("- ") and line.rstrip().endswith("| open")]


def flake_sightings(label: str) -> int:
    if not BACKLOG.exists():
        return 0
    return sum(1 for line in BACKLOG.read_text().splitlines() if line.startswith("- ") and "| flake |" in line and label in line)


def append_entry(path: Path, entry: str) -> None:
    text = path.read_text() if path.exists() else ""
    separator = "" if text.endswith("\n") or not text else "\n"
    path.write_text(f"{text}{separator}{entry}\n")


def record_flake(key: ScenarioKey) -> None:
    file, name = key
    label = f"`{file}`: {name}"
    append_entry(BACKLOG, f"- {date.today()} | flake | {label} | failed, then passed on retry | todo")

    sightings = flake_sightings(label)
    if sightings >= FLAKE_ESCALATION and not any(label in entry for entry in open_defects()):
        append_entry(DEFECTS, f"\n- {date.today()} | defect | {label} | flaked {sightings} times, see spec/vtt-backlog.md; find the cause | open")


def require_no_regressions(built: Fingerprint) -> None:
    baseline = baseline_statuses()
    current = parse_statuses(ACCEPTANCE.read_text())
    lost = regressions(baseline, current)

    if retryable := [key for key in lost if current[key] == "FAIL"]:
        flakes = retry_scenarios(retryable)
        require_binary_unchanged(built)
        for key in sorted(flakes):
            record_flake(key)

        require_make("spec-coverage")
        lost = regressions(baseline, parse_statuses(ACCEPTANCE.read_text()))

    if lost:
        raise GateFailure("regressions: " + describe(lost))


def results_from_matrix(acceptance: str) -> list[dict[str, object]]:
    statuses = parse_statuses(acceptance)
    return [{"file": file, "scenario": name, "status": status, "nodeids": []} for (file, name), status in statuses.items() if status != "NOT RUN"]


def first_difference(expected: str, actual: str) -> str:
    diff = difflib.unified_diff(expected.splitlines(), actual.splitlines(), "committed", "regenerated", n=0, lineterm="")
    return "\n".join(list(diff)[2:8])


def require_matrix_regenerates(base: str) -> None:
    committed = git("show", f"{base}:acceptance.md")
    if not parse_statuses(committed):
        raise GateFailure(f"{base} has no scenario table in acceptance.md to check the matrix tooling against")

    with tempfile.TemporaryDirectory() as scratch:
        results = Path(scratch) / "bdd-results.json"
        regenerated = Path(scratch) / "acceptance.md"
        results.write_text(json.dumps(results_from_matrix(committed)))
        command = [sys.executable, str(ROOT / "tools" / "spec_coverage.py"), "--results", str(results), "--out", str(regenerated)]
        run = subprocess.run(command, cwd=ROOT, capture_output=True, text=True)

        if run.returncode != 0:
            raise GateFailure("spec_coverage.py failed on the committed matrix's results:\n" + (run.stdout + run.stderr).strip())

        if (actual := regenerated.read_text()) != committed:
            raise GateFailure(
                "spec_coverage.py no longer reproduces the committed acceptance.md from its own results:\n"
                + first_difference(committed, actual)
                + "\nif the format change is deliberate, run make gate FULL=1 to regenerate the matrix from a full run"
            )


def require_all_green() -> None:
    statuses = parse_statuses(ACCEPTANCE.read_text())
    not_green = [(s.file, s.name) for s in load_scenarios() if statuses.get((s.file, s.name)) != "PASS"]

    if not_green:
        raise GateFailure(f"{len(not_green)} scenarios are not green: " + describe(not_green[:10]))

    if entries := open_defects():
        raise GateFailure(f"{len(entries)} entries in spec/vtt-defects.md are still open")


def fast_gate(contract_allowed: bool = False) -> None:
    require_contract_intact([] if contract_allowed else staged_protected_paths())
    require_staged_acceptance_keeps_passes()
    require_make("step-lint")


def build_and_run_suite() -> None:
    for target in ("build", "test-transport"):
        require_make(target)

    built = binary_fingerprint()
    run_suite()
    require_binary_unchanged(built)
    require_make("spec-coverage")
    require_no_regressions(built)


def full_gate(final: bool, force: bool = False, recorded_pass_holds: bool = False) -> None:
    require_hooks_installed()
    require_contract_intact(changed_protected_paths())

    base = merge_base() if final else "HEAD"
    since = "the merge-base with main" if final else "HEAD"
    changed = changes_since(base)
    relevant = suite_relevant(changed)
    targets = CHEAP_TARGETS if force else cheap_targets(changed)

    if not targets:
        print(f"gate: checks skipped: only docs and harness changed since {since}")
    for target in targets:
        require_make(target)

    if final and set(CHEAP_TARGETS) <= set(targets):
        require_make("client-audit")
    if not force and not relevant:
        print(f"gate: suite skipped: nothing changed since {since} reaches the build or the suite; acceptance.md left as it is")
        if final:
            require_all_green()
        return

    if not force and final and recorded_pass_holds:
        print("gate: suite skipped: nothing that reaches the suite changed since the last passing FINAL run; acceptance.md left as it is")
        require_all_green()
        return

    if not force and base is not None and set(relevant) <= MATRIX_TOOLING:
        print(f"gate: suite skipped: only matrix tooling changed since {since}; checking it against the committed acceptance.md")
        require_matrix_regenerates(base)
        if final:
            require_all_green()
        return

    with bdd_lock(LOCK):
        build_and_run_suite()

    if final:
        require_all_green()


def working_tree_ids() -> TreeIds:
    with tempfile.TemporaryDirectory() as scratch:
        env = {**os.environ, "GIT_INDEX_FILE": str(Path(scratch) / "index")}

        def index_git(*args: str, stdin: str | None = None) -> str:
            return subprocess.run(["git", *args], cwd=ROOT, env=env, input=stdin, capture_output=True, text=True, check=True).stdout

        index_git("read-tree", "HEAD")
        index_git("add", "-A")
        full = index_git("write-tree").strip()

        suite_free = [path for path in index_git("ls-files", "-z").split("\0") if path and not reaches_suite(path)]
        index_git("update-index", "--force-remove", "-z", "--stdin", stdin="\0".join(suite_free))
        return TreeIds(full, index_git("write-tree").strip())


def recorded_suite_tree() -> str | None:
    if not FINAL_RECORD.exists():
        return None

    ids = FINAL_RECORD.read_text().split()
    return ids[1] if len(ids) == 2 else None


def take_recorded_suite_tree() -> str | None:
    recorded = recorded_suite_tree()
    FINAL_RECORD.unlink(missing_ok=True)
    return recorded


def changed_between(start: str, end: str) -> set[str]:
    return set(git("diff-tree", "-r", "--name-only", start, end).split())


def record_final_pass(start: TreeIds) -> bool:
    end = working_tree_ids()
    if not changed_between(start.full, end.full) <= {"acceptance.md"}:
        print("gate: files changed during the run; no final pass recorded")
        return False

    FINAL_RECORD.parent.mkdir(parents=True, exist_ok=True)
    FINAL_RECORD.write_text(f"{end.full}\n{end.suite}\n")
    return True


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--final", action="store_true", help="also require every scenario to pass and no parked work to be open")
    parser.add_argument("--fast", action="store_true", help="run only the pre-commit checks on staged files")
    parser.add_argument("--contract", action="store_true", help="allow staged contract files in the fast gate (used by the commit marker)")
    parser.add_argument("--full", action="store_true", help="run the build and the suite even when no changed path reaches them")
    args = parser.parse_args()
    if args.contract and not args.fast:
        parser.error("--contract requires --fast")
    if args.full and args.fast:
        parser.error("--full cannot be combined with --fast")

    recording = args.final and not args.fast
    start = working_tree_ids() if recording else None
    recorded_pass_holds = start is not None and start.suite == take_recorded_suite_tree()

    try:
        fast_gate(args.contract) if args.fast else full_gate(args.final, args.full, recorded_pass_holds)
    except GateFailure as failure:
        print(f"gate: FAIL: {failure}", file=sys.stderr)
        return 1

    if start is not None:
        record_final_pass(start)

    print("gate: PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
