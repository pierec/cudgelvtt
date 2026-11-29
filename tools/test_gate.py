import subprocess
from pathlib import Path

import pytest

import gate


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
    "tools/gate.py",
    "tools/test_gate.py",
    "tools/release_tag.py",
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
    "VERSION",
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
    assert gate.suite_relevant_changes(base) == []


def test_without_a_merge_base_everything_is_relevant(repo: Path) -> None:
    run(repo, "git", "branch", "-m", "main", "trunk")

    assert gate.merge_base() is None
    assert gate.suite_relevant_changes(None)


class Recorder:
    def __init__(self, relevant: list[str]) -> None:
        self.made: list[str] = []
        self.calls: list[str] = []
        self.bases: list[str | None] = []
        self.relevant = relevant

    def suite_relevant_changes(self, base: str | None) -> list[str]:
        self.bases.append(base)
        return self.relevant


@pytest.fixture
def recorder(monkeypatch: pytest.MonkeyPatch) -> Recorder:
    recorder = Recorder([])

    monkeypatch.setattr(gate, "require_hooks_installed", lambda: None)
    monkeypatch.setattr(gate, "changed_protected_paths", lambda: [])
    monkeypatch.setattr(gate, "require_contract_intact", lambda protected: None)
    monkeypatch.setattr(gate, "require_make", recorder.made.append)
    monkeypatch.setattr(gate, "merge_base", lambda: "base-commit")
    monkeypatch.setattr(gate, "suite_relevant_changes", recorder.suite_relevant_changes)
    monkeypatch.setattr(gate, "binary_fingerprint", lambda: (1, 2, 3))
    monkeypatch.setattr(gate, "run_suite", lambda: recorder.calls.append("suite"))
    monkeypatch.setattr(gate, "require_binary_unchanged", lambda built: None)
    monkeypatch.setattr(gate, "require_no_regressions", lambda built: recorder.calls.append("regressions"))
    monkeypatch.setattr(gate, "require_all_green", lambda: recorder.calls.append("all green"))
    return recorder


def test_a_suite_free_commit_runs_only_the_cheap_tier(recorder: Recorder, capsys: pytest.CaptureFixture[str]) -> None:
    gate.full_gate(final=False)

    assert recorder.made == list(gate.CHEAP_TARGETS)
    assert recorder.calls == []
    assert recorder.bases == ["HEAD"]
    assert "suite skipped" in capsys.readouterr().out


def test_a_suite_free_branch_is_judged_by_its_committed_matrix(recorder: Recorder) -> None:
    gate.full_gate(final=True)

    assert recorder.made == [*gate.CHEAP_TARGETS, "client-audit"]
    assert recorder.calls == ["all green"]
    assert recorder.bases == ["base-commit"]


def test_a_relevant_change_runs_the_build_and_the_suite(recorder: Recorder) -> None:
    recorder.relevant = ["server/src/main.odin"]

    gate.full_gate(final=False)

    assert recorder.made == [*gate.CHEAP_TARGETS, "build", "test-transport", "spec-coverage"]
    assert recorder.calls == ["suite", "regressions"]


def test_a_relevant_branch_runs_everything_before_merging(recorder: Recorder) -> None:
    recorder.relevant = ["client/src/domain/board.ts"]

    gate.full_gate(final=True)

    assert recorder.made == [*gate.CHEAP_TARGETS, "client-audit", "build", "test-transport", "spec-coverage"]
    assert recorder.calls == ["suite", "regressions", "all green"]


def test_full_runs_the_suite_with_nothing_relevant_changed(recorder: Recorder) -> None:
    gate.full_gate(final=False, force=True)

    assert "build" in recorder.made
    assert recorder.calls == ["suite", "regressions"]


def final_pass_repo(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    repo = tmp_path / "repo"
    repo.mkdir()
    for args in (["init", "-q"], ["config", "user.email", "t@e.x"], ["config", "user.name", "t"]):
        subprocess.run(["git", *args], cwd=repo, check=True)
    (repo / "a.txt").write_text("a\n")
    (repo / "acceptance.md").write_text("v0\n")
    subprocess.run(["git", "add", "."], cwd=repo, check=True)
    subprocess.run(["git", "commit", "-q", "-m", "a"], cwd=repo, check=True)
    monkeypatch.setattr(gate, "ROOT", repo)
    monkeypatch.setattr(gate, "FINAL_RECORD", repo / "out" / "gate-final-tree")
    return repo


def test_a_final_pass_records_the_tree_it_judged(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    repo = final_pass_repo(tmp_path, monkeypatch)
    start = gate.working_tree_id()
    (repo / "acceptance.md").write_text("v1\n")

    assert gate.record_final_pass(start)
    subprocess.run(["git", "commit", "-q", "-am", "b"], cwd=repo, check=True)
    committed = subprocess.run(["git", "rev-parse", "HEAD^{tree}"], cwd=repo, capture_output=True, text=True, check=True).stdout.strip()

    assert (repo / "out" / "gate-final-tree").read_text().strip() == committed


def test_edits_during_the_run_leave_no_final_pass_recorded(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    repo = final_pass_repo(tmp_path, monkeypatch)
    start = gate.working_tree_id()
    (repo / "a.txt").write_text("edited mid-run\n")

    assert not gate.record_final_pass(start)
    assert not (repo / "out" / "gate-final-tree").exists()
