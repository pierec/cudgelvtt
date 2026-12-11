import shutil
import subprocess
import sys
from pathlib import Path

import pytest

import gate
import spec_coverage


@pytest.mark.parametrize("path", [
    "README.md",
    "CHANGELOG.md",
    "CLAUDE.md",
    ".claude/skills/change/SKILL.md",
    ".pi/skills/change/SKILL.md",
    ".githooks/pre-commit",
    "doc/screenshots/board.png",
    "spec/adr/0060-version-names-the-release-and-the-build-stamps-its-commit.md",
    "spec/vtt-testing.md",
    "spec/vtt-defects.md",
    "spec/vtt-backlog.md",
    "tools/gate.py",
    "tools/test_gate.py",
    "tools/release_tag.py",
    "VERSION",
])
def test_docs_skills_and_standalone_tools_do_not_reach_the_suite(path: str) -> None:
    assert not gate.reaches_suite(path)


@pytest.mark.parametrize("path", [
    "acceptance.md",
    "server/src/main.odin",
    "client/src/domain/board.ts",
    "client/package-lock.json",
    "tests/features/ops.feature",
    "tests/steps/chamber.py",
    "spec/vtt-spec.md",
    "Makefile",
    "server/Makefile",
    "tools/build_version.sh",
    "tools/spec_coverage.py",
    "tools/a_new_tool.py",
    "pyproject.toml",
    "uv.lock",
    "server/README.md",
    "LICENSE",
])
def test_product_tests_build_and_unknown_paths_reach_the_suite(path: str) -> None:
    assert gate.reaches_suite(path)


def run(repo: Path, *args: str) -> None:
    subprocess.run(args, cwd=repo, check=True, capture_output=True)


@pytest.fixture
def repo(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    run(tmp_path, "git", "init", "-q", "-b", "main")
    run(tmp_path, "git", "config", "user.email", "gate@example.com")
    run(tmp_path, "git", "config", "user.name", "gate")
    (tmp_path / "README.md").write_text("readme\n")
    (tmp_path / "Makefile").write_text("all:\n")
    (tmp_path / "gone.txt").write_text("gone\n")
    run(tmp_path, "git", "add", ".")
    run(tmp_path, "git", "commit", "-q", "-m", "base")
    monkeypatch.setattr(gate, "ROOT", tmp_path)
    return tmp_path


def test_a_clean_tree_has_no_changes(repo: Path) -> None:
    assert gate.changed_paths("HEAD") == set()


def test_changes_include_staged_unstaged_untracked_and_deleted_paths(repo: Path) -> None:
    (repo / "README.md").write_text("edited\n")
    (repo / "staged file.txt").write_text("staged\n")
    run(repo, "git", "add", "staged file.txt")
    (repo / "untracked.txt").write_text("new\n")
    (repo / "gone.txt").unlink()

    assert gate.changed_paths("HEAD") == {"README.md", "staged file.txt", "untracked.txt", "gone.txt"}


def test_a_path_staged_then_reverted_in_the_tree_still_counts(repo: Path) -> None:
    (repo / "Makefile").write_text("all: build\n")
    run(repo, "git", "add", "Makefile")
    (repo / "Makefile").write_text("all:\n")

    assert "Makefile" in gate.changed_paths("HEAD")


def test_a_branch_is_compared_with_its_merge_base(repo: Path) -> None:
    run(repo, "git", "switch", "-q", "-c", "chore/docs")
    (repo / "README.md").write_text("branch\n")
    run(repo, "git", "commit", "-q", "-am", "docs")

    base = gate.merge_base()

    assert base is not None
    assert gate.changed_paths(base) == {"README.md"}
    assert gate.suite_relevant(gate.changes_since(base)) == []


def test_without_a_merge_base_everything_is_relevant(repo: Path) -> None:
    run(repo, "git", "branch", "-m", "main", "trunk")

    assert gate.merge_base() is None
    assert gate.suite_relevant(gate.changes_since(None))
    assert gate.cheap_targets(gate.changes_since(None)) == gate.CHEAP_TARGETS


@pytest.mark.parametrize("changed", [
    set(),
    {"README.md"},
    {"CLAUDE.md", ".claude/skills/change/SKILL.md", ".pi/skills/change/SKILL.md"},
    {"spec/adr/0060-version-names-the-release-and-the-build-stamps-its-commit.md", "spec/vtt-defects.md"},
    {".githooks/pre-commit", "doc/screenshots/board.png"},
])
def test_docs_and_harness_need_no_checks(changed: set[str]) -> None:
    assert gate.cheap_targets(changed) == ()


@pytest.mark.parametrize("changed", [
    {"tools/gate.py"},
    {"tools/land.py", "tools/test_land.py", "CLAUDE.md"},
])
def test_standalone_tools_need_only_their_tests_and_step_lint(changed: set[str]) -> None:
    assert gate.cheap_targets(changed) == gate.TOOL_TARGETS


def test_a_release_needs_only_the_release_check() -> None:
    assert gate.cheap_targets({"VERSION", "CHANGELOG.md", "doc/screenshots/board.png"}) == gate.RELEASE_TARGETS


def test_a_release_with_a_tool_change_needs_both() -> None:
    assert gate.cheap_targets({"VERSION", "tools/land.py"}) == (*gate.TOOL_TARGETS, *gate.RELEASE_TARGETS)


def test_a_release_with_a_product_change_needs_every_check_and_the_release_check() -> None:
    assert gate.cheap_targets({"VERSION", "server/src/main.odin"}) == (*gate.CHEAP_TARGETS, *gate.RELEASE_TARGETS)


@pytest.mark.parametrize("changed", [
    {"server/src/main.odin"},
    {"client/src/domain/board.ts", "README.md"},
    {"tools/gate.py", "tests/steps/chamber.py"},
    {"tools/spec_coverage.py"},
    {"Makefile"},
    {"a_new_file"},
])
def test_a_path_that_reaches_the_suite_needs_every_check(changed: set[str]) -> None:
    assert gate.cheap_targets(changed) == gate.CHEAP_TARGETS


class Recorder:
    def __init__(self, changed: set[str]) -> None:
        self.made: list[str] = []
        self.calls: list[str] = []
        self.bases: list[str | None] = []
        self.changed = changed

    def changes_since(self, base: str | None) -> set[str]:
        self.bases.append(base)
        return self.changed


@pytest.fixture
def recorder(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Recorder:
    recorder = Recorder(set())

    monkeypatch.setattr(gate, "LOCK", tmp_path / ".bdd.lock")
    monkeypatch.setattr(gate, "require_hooks_installed", lambda: None)
    monkeypatch.setattr(gate, "changed_protected_paths", lambda: [])
    monkeypatch.setattr(gate, "require_contract_intact", lambda protected: None)
    monkeypatch.setattr(gate, "require_make", recorder.made.append)
    monkeypatch.setattr(gate, "merge_base", lambda: "base-commit")
    monkeypatch.setattr(gate, "changes_since", recorder.changes_since)
    monkeypatch.setattr(gate, "binary_fingerprint", lambda: (1, 2, 3))
    monkeypatch.setattr(gate, "run_suite", lambda: recorder.calls.append("suite"))
    monkeypatch.setattr(gate, "require_binary_unchanged", lambda built: None)
    monkeypatch.setattr(gate, "require_no_regressions", lambda built: recorder.calls.append("regressions"))
    monkeypatch.setattr(gate, "require_all_green", lambda: recorder.calls.append("all green"))
    monkeypatch.setattr(gate, "require_matrix_regenerates", lambda base: recorder.calls.append(f"matrix from {base}"))
    return recorder


def test_a_docs_commit_runs_no_checks(recorder: Recorder, capsys: pytest.CaptureFixture[str]) -> None:
    recorder.changed = {".claude/skills/change/SKILL.md"}

    gate.full_gate(final=False)

    assert recorder.made == []
    assert recorder.calls == []
    assert recorder.bases == ["HEAD"]
    out = capsys.readouterr().out
    assert "checks skipped" in out
    assert "suite skipped" in out


def test_a_docs_branch_is_judged_by_its_committed_matrix(recorder: Recorder) -> None:
    recorder.changed = {"CLAUDE.md"}

    gate.full_gate(final=True)

    assert recorder.made == []
    assert recorder.calls == ["all green"]
    assert recorder.bases == ["base-commit"]


def test_a_standalone_tool_commit_runs_only_the_tool_checks(recorder: Recorder) -> None:
    recorder.changed = {"tools/land.py"}

    gate.full_gate(final=False)

    assert recorder.made == list(gate.TOOL_TARGETS)
    assert recorder.calls == []


def test_a_standalone_tool_branch_skips_the_audit(recorder: Recorder) -> None:
    recorder.changed = {"tools/land.py"}

    gate.full_gate(final=True)

    assert recorder.made == list(gate.TOOL_TARGETS)
    assert recorder.calls == ["all green"]


def test_a_release_branch_runs_the_release_check_without_the_suite(recorder: Recorder) -> None:
    recorder.changed = {"VERSION", "CHANGELOG.md"}

    gate.full_gate(final=True)

    assert recorder.made == list(gate.RELEASE_TARGETS)
    assert recorder.calls == ["all green"]


def test_a_version_change_is_checked_even_when_a_recorded_pass_skips_the_suite(recorder: Recorder) -> None:
    recorder.changed = {"VERSION", "server/src/main.odin"}

    gate.full_gate(final=True, recorded_pass_holds=True)

    assert recorder.made == [*gate.CHEAP_TARGETS, *gate.RELEASE_TARGETS, "client-audit"]
    assert recorder.calls == ["all green"]


def test_without_a_merge_base_every_check_runs(recorder: Recorder, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(gate, "merge_base", lambda: None)
    monkeypatch.setattr(gate, "changes_since", lambda base: None)

    gate.full_gate(final=True)

    assert recorder.made == [*gate.CHEAP_TARGETS, "client-audit", "build", "test-transport", "spec-coverage"]
    assert recorder.calls == ["suite", "regressions", "all green"]


def test_full_runs_every_check_and_the_audit_for_a_docs_branch(recorder: Recorder) -> None:
    recorder.changed = {"CHANGELOG.md", "README.md"}

    gate.full_gate(final=True, force=True)

    assert recorder.made == [*gate.CHEAP_TARGETS, "client-audit", "build", "test-transport", "spec-coverage"]
    assert recorder.calls == ["suite", "regressions", "all green"]


def test_a_relevant_change_runs_the_build_and_the_suite(recorder: Recorder) -> None:
    recorder.changed = {"server/src/main.odin"}

    gate.full_gate(final=False)

    assert recorder.made == [*gate.CHEAP_TARGETS, "build", "test-transport", "spec-coverage"]
    assert recorder.calls == ["suite", "regressions"]


def test_a_relevant_branch_runs_everything_before_merging(recorder: Recorder) -> None:
    recorder.changed = {"client/src/domain/board.ts"}

    gate.full_gate(final=True)

    assert recorder.made == [*gate.CHEAP_TARGETS, "client-audit", "build", "test-transport", "spec-coverage"]
    assert recorder.calls == ["suite", "regressions", "all green"]


def test_full_runs_the_suite_with_nothing_relevant_changed(recorder: Recorder) -> None:
    gate.full_gate(final=False, force=True)

    assert recorder.made[:len(gate.CHEAP_TARGETS)] == list(gate.CHEAP_TARGETS)
    assert "build" in recorder.made
    assert recorder.calls == ["suite", "regressions"]


def test_a_matrix_tooling_change_is_checked_against_the_committed_matrix(recorder: Recorder, capsys: pytest.CaptureFixture[str]) -> None:
    recorder.changed = {"tools/spec_coverage.py"}

    gate.full_gate(final=False)

    assert recorder.made == list(gate.CHEAP_TARGETS)
    assert recorder.calls == ["matrix from HEAD"]
    assert "only matrix tooling changed" in capsys.readouterr().out


def test_a_matrix_tooling_branch_is_checked_against_its_merge_base(recorder: Recorder) -> None:
    recorder.changed = {"tools/spec_coverage.py"}

    gate.full_gate(final=True)

    assert recorder.made == [*gate.CHEAP_TARGETS, "client-audit"]
    assert recorder.calls == ["matrix from base-commit", "all green"]


def test_matrix_tooling_with_another_relevant_change_runs_the_suite(recorder: Recorder) -> None:
    recorder.changed = {"tools/spec_coverage.py", "tests/steps/chamber.py"}

    gate.full_gate(final=False)

    assert "build" in recorder.made
    assert recorder.calls == ["suite", "regressions"]


def test_full_runs_the_suite_for_a_matrix_tooling_change(recorder: Recorder) -> None:
    recorder.changed = {"tools/spec_coverage.py"}

    gate.full_gate(final=False, force=True)

    assert recorder.calls == ["suite", "regressions"]


SPEC_TEXT = "# Spec\n\n## GOAL\n\n- [ONE-1] A thing MUST happen.\n- [ONE-2] Another thing MUST happen.\n- [ONE-3] A third thing MUST happen.\n"
FEATURE_TEXT = """Feature: One

  @ONE-1 @http
  Scenario: A thing | with a pipe
    Given a thing

  @ONE-2 @ui
  Scenario: Another thing
    Given another thing

  @ONE-3 @http
  Scenario: A third thing
    Given a third thing
"""


def matrix_repo(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    repo = tmp_path / "repo"
    (repo / "tools").mkdir(parents=True)
    (repo / "spec").mkdir()
    (repo / "tests" / "features").mkdir(parents=True)
    shutil.copy(Path(spec_coverage.__file__), repo / "tools" / "spec_coverage.py")
    (repo / "spec" / "vtt-spec.md").write_text(SPEC_TEXT)
    (repo / "tests" / "features" / "one.feature").write_text(FEATURE_TEXT)

    monkeypatch.setattr(spec_coverage, "SPEC", repo / "spec" / "vtt-spec.md")
    monkeypatch.setattr(spec_coverage, "FEATURES", repo / "tests" / "features")
    results = {("one.feature", "A thing | with a pipe"): "PASS", ("one.feature", "Another thing"): "FAIL"}
    (repo / "acceptance.md").write_text(spec_coverage.render(spec_coverage.spec_ids(), spec_coverage.load_scenarios(), results))

    for args in (["init", "-q"], ["config", "user.email", "t@e.x"], ["config", "user.name", "t"], ["add", "."], ["commit", "-q", "-m", "a"]):
        subprocess.run(["git", *args], cwd=repo, check=True)
    monkeypatch.setattr(gate, "ROOT", repo)
    return repo


def test_results_rebuilt_from_a_matrix_render_the_same_matrix(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    repo = matrix_repo(tmp_path, monkeypatch)
    committed = (repo / "acceptance.md").read_text()
    rebuilt = {(row["file"], row["scenario"]): row["status"] for row in gate.results_from_matrix(committed)}

    assert rebuilt == {("one.feature", "A thing | with a pipe"): "PASS", ("one.feature", "Another thing"): "FAIL"}
    assert spec_coverage.render(spec_coverage.spec_ids(), spec_coverage.load_scenarios(), rebuilt) == committed


def test_unchanged_matrix_tooling_reproduces_the_committed_matrix(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    repo = matrix_repo(tmp_path, monkeypatch)

    gate.require_matrix_regenerates("HEAD")

    assert not (repo / "out").exists()
    assert subprocess.run(["git", "status", "--porcelain"], cwd=repo, capture_output=True, text=True).stdout == ""


def test_a_format_change_fails_and_points_at_a_full_run(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    repo = matrix_repo(tmp_path, monkeypatch)
    tool = repo / "tools" / "spec_coverage.py"
    reworded = "_render = render\n\n\ndef render(*args):\n    return _render(*args).replace(\"# Acceptance\", \"# Reworded acceptance\")\n\n\ndef main() -> int:"
    tool.write_text(tool.read_text().replace("def main() -> int:", reworded))

    with pytest.raises(gate.GateFailure, match="make gate FULL=1") as failure:
        gate.require_matrix_regenerates("HEAD")

    assert "+# Reworded acceptance" in str(failure.value)
    assert not (repo / "out").exists()
    assert subprocess.run(["git", "status", "--porcelain", "acceptance.md"], cwd=repo, capture_output=True, text=True).stdout == ""


def test_a_traceability_error_fails_the_matrix_check(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    repo = matrix_repo(tmp_path, monkeypatch)
    tool = repo / "tools" / "spec_coverage.py"
    tool.write_text(tool.read_text().replace('LAYERS = {"http", "ui"}', 'LAYERS = {"http"}'))

    with pytest.raises(gate.GateFailure, match="TRACE-2"):
        gate.require_matrix_regenerates("HEAD")


def final_pass_repo(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    repo = tmp_path / "repo"
    repo.mkdir()
    for args in (["init", "-q"], ["config", "user.email", "t@e.x"], ["config", "user.name", "t"]):
        subprocess.run(["git", *args], cwd=repo, check=True)
    (repo / "a.txt").write_text("a\n")
    (repo / "acceptance.md").write_text("v0\n")
    (repo / "README.md").write_text("readme\n")
    (repo / "doc").mkdir()
    (repo / "doc" / "guide.md").write_text("guide\n")
    (repo / ".gitignore").write_text("out/\n")
    subprocess.run(["git", "add", "."], cwd=repo, check=True)
    subprocess.run(["git", "commit", "-q", "-m", "a"], cwd=repo, check=True)
    monkeypatch.setattr(gate, "ROOT", repo)
    monkeypatch.setattr(gate, "FINAL_RECORD", repo / "out" / "gate-final-tree")
    return repo


def head_tree(repo: Path) -> str:
    return subprocess.run(["git", "rev-parse", "HEAD^{tree}"], cwd=repo, capture_output=True, text=True, check=True).stdout.strip()


def test_a_final_pass_records_the_tree_it_judged(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    repo = final_pass_repo(tmp_path, monkeypatch)
    start = gate.working_tree_ids()
    (repo / "acceptance.md").write_text("v1\n")

    assert gate.record_final_pass(start)
    subprocess.run(["git", "commit", "-q", "-am", "b"], cwd=repo, check=True)

    full, suite = (repo / "out" / "gate-final-tree").read_text().split()
    assert full == head_tree(repo)
    assert suite == gate.working_tree_ids().suite == gate.recorded_suite_tree()


def test_edits_during_the_run_leave_no_final_pass_recorded(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    repo = final_pass_repo(tmp_path, monkeypatch)
    start = gate.working_tree_ids()
    (repo / "a.txt").write_text("edited mid-run\n")

    assert not gate.record_final_pass(start)
    assert not (repo / "out" / "gate-final-tree").exists()
    assert gate.recorded_suite_tree() is None


def test_suite_free_edits_during_the_run_also_leave_no_final_pass_recorded(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    repo = final_pass_repo(tmp_path, monkeypatch)
    start = gate.working_tree_ids()
    (repo / "README.md").write_text("edited mid-run\n")

    assert not gate.record_final_pass(start)
    assert gate.recorded_suite_tree() is None


def test_the_suite_tree_ignores_suite_free_changes(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    repo = final_pass_repo(tmp_path, monkeypatch)
    before = gate.working_tree_ids()
    (repo / "README.md").write_text("edited\n")
    (repo / "doc" / "guide.md").unlink()
    (repo / "doc" / "new.md").write_text("new\n")
    subprocess.run(["git", "add", "doc"], cwd=repo, check=True)
    after = gate.working_tree_ids()

    assert after.full != before.full
    assert after.suite == before.suite
    assert subprocess.run(["git", "diff", "--cached", "--name-only"], cwd=repo, capture_output=True, text=True).stdout.split() == ["doc/guide.md", "doc/new.md"]


@pytest.mark.parametrize("path", ["a.txt", "acceptance.md", "new.txt"])
def test_the_suite_tree_follows_suite_reaching_changes(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, path: str) -> None:
    repo = final_pass_repo(tmp_path, monkeypatch)
    before = gate.working_tree_ids()
    (repo / path).write_text("changed\n")

    assert gate.working_tree_ids().suite != before.suite


def test_suite_free_commits_after_a_recorded_pass_keep_its_suite_tree(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    repo = final_pass_repo(tmp_path, monkeypatch)
    assert gate.record_final_pass(gate.working_tree_ids())
    (repo / "README.md").write_text("docs after the pass\n")
    subprocess.run(["git", "commit", "-q", "-am", "docs"], cwd=repo, check=True)

    assert gate.working_tree_ids().suite == gate.recorded_suite_tree()

    (repo / "a.txt").write_text("code after the pass\n")
    subprocess.run(["git", "commit", "-q", "-am", "code"], cwd=repo, check=True)

    assert gate.working_tree_ids().suite != gate.recorded_suite_tree()


def test_an_old_one_line_record_has_no_suite_tree(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    repo = final_pass_repo(tmp_path, monkeypatch)
    (repo / "out").mkdir()
    (repo / "out" / "gate-final-tree").write_text(head_tree(repo) + "\n")

    assert gate.recorded_suite_tree() is None


def test_a_holding_recorded_pass_skips_the_suite_before_merging(recorder: Recorder, capsys: pytest.CaptureFixture[str]) -> None:
    recorder.changed = {"server/src/main.odin"}

    gate.full_gate(final=True, recorded_pass_holds=True)

    assert recorder.made == [*gate.CHEAP_TARGETS, "client-audit"]
    assert recorder.calls == ["all green"]
    assert "since the last passing FINAL run" in capsys.readouterr().out


def test_without_a_holding_recorded_pass_the_suite_runs(recorder: Recorder) -> None:
    recorder.changed = {"server/src/main.odin"}

    gate.full_gate(final=True, recorded_pass_holds=False)

    assert recorder.calls == ["suite", "regressions", "all green"]


def test_a_plain_gate_ignores_the_recorded_pass(recorder: Recorder) -> None:
    recorder.changed = {"server/src/main.odin"}

    gate.full_gate(final=False, recorded_pass_holds=True)

    assert recorder.calls == ["suite", "regressions"]


def test_full_ignores_the_recorded_pass(recorder: Recorder) -> None:
    gate.full_gate(final=True, force=True, recorded_pass_holds=True)

    assert recorder.calls == ["suite", "regressions", "all green"]


def run_final(monkeypatch: pytest.MonkeyPatch, judged: list[bool], outcome: BaseException | None) -> int:
    def fake_full_gate(final: bool, force: bool, recorded_pass_holds: bool) -> None:
        judged.append(recorded_pass_holds)
        assert not gate.FINAL_RECORD.exists()
        if outcome is not None:
            raise outcome

    monkeypatch.setattr(gate, "full_gate", fake_full_gate)
    monkeypatch.setattr(sys, "argv", ["gate.py", "--final"])
    return gate.main()


def test_a_passing_final_run_judges_by_the_record_and_writes_it_again(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    final_pass_repo(tmp_path, monkeypatch)
    assert gate.record_final_pass(gate.working_tree_ids())
    judged: list[bool] = []

    assert run_final(monkeypatch, judged, None) == 0
    assert judged == [True]
    assert gate.recorded_suite_tree() == gate.working_tree_ids().suite


@pytest.mark.parametrize("outcome", [gate.GateFailure("make build failed"), KeyboardInterrupt(), RuntimeError("crash")])
def test_a_final_run_that_does_not_pass_forgets_the_recorded_pass(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, outcome: BaseException) -> None:
    final_pass_repo(tmp_path, monkeypatch)
    assert gate.record_final_pass(gate.working_tree_ids())
    judged: list[bool] = []

    if isinstance(outcome, gate.GateFailure):
        assert run_final(monkeypatch, judged, outcome) == 1
    else:
        with pytest.raises(type(outcome)):
            run_final(monkeypatch, judged, outcome)

    assert judged == [True]
    assert not gate.FINAL_RECORD.exists()


@pytest.fixture
def queues(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[Path, Path]:
    backlog, defects = tmp_path / "vtt-backlog.md", tmp_path / "vtt-defects.md"
    backlog.write_text("# Backlog\n\n## Entries\n\n")
    defects.write_text("# Parked\n\n## Entries\n")
    monkeypatch.setattr(gate, "BACKLOG", backlog)
    monkeypatch.setattr(gate, "DEFECTS", defects)
    return backlog, defects


def test_a_first_and_second_flake_go_to_the_backlog_and_do_not_block(queues: tuple[Path, Path]) -> None:
    backlog, defects = queues

    gate.record_flake(("sync.feature", "The echo applies the op"))
    gate.record_flake(("sync.feature", "The echo applies the op"))

    assert backlog.read_text().count("| flake |") == 2
    assert gate.open_defects() == []
    assert "open" not in defects.read_text()


def test_the_third_flake_of_a_scenario_opens_a_defect_once(queues: tuple[Path, Path]) -> None:
    _, defects = queues

    for _ in range(4):
        gate.record_flake(("sync.feature", "The echo applies the op"))

    assert len(gate.open_defects()) == 1
    assert "flaked 3 times" in defects.read_text()


def test_flakes_of_different_scenarios_are_counted_apart(queues: tuple[Path, Path]) -> None:
    for name in ("One", "Two", "Three"):
        gate.record_flake(("sync.feature", name))

    assert gate.open_defects() == []
