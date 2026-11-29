import subprocess
from pathlib import Path

import pytest

import land
from land import LandState, Worktree


def state(**overrides: object) -> LandState:
    fields: dict[str, object] = dict(
        branch="feat/x",
        branch_exists=True,
        branch_worktree=Worktree(Path("/w/cudgelvtt-x"), "abc", "feat/x"),
        worktree_dirty=[],
        main_branch="main",
        main_dirty=[],
        incoming={"a.txt"},
    )
    return LandState(**{**fields, **overrides})  # type: ignore[arg-type]


def test_a_clean_branch_has_no_refusals() -> None:
    assert land.refusals(state()) == []


@pytest.mark.parametrize("overrides, fragment", [
    ({"branch": "main"}, "where branches land"),
    ({"branch_exists": False}, "does not exist"),
    ({"branch_worktree": None}, "not checked out"),
    ({"worktree_dirty": ["x.py"]}, "uncommitted changes: x.py"),
    ({"main_branch": "feat/y"}, "is on feat/y"),
    ({"main_branch": None}, "detached HEAD"),
    ({"main_dirty": ["a.txt"]}, "files this branch changes: a.txt"),
])
def test_refusals(overrides: dict[str, object], fragment: str) -> None:
    assert any(fragment in reason for reason in land.refusals(state(**overrides)))


def test_unrelated_dirty_files_in_main_do_not_refuse() -> None:
    assert land.refusals(state(main_dirty=["doc/screenshots/board.png"])) == []


@pytest.mark.parametrize("contains_main, forced, expected", [
    (True, False, False),
    (False, False, True),
    (True, True, True),
])
def test_gate_runs_when_rebased_or_forced(contains_main: bool, forced: bool, expected: bool) -> None:
    assert land.needs_gate(contains_main, forced) is expected


def test_parse_worktrees() -> None:
    porcelain = (
        "worktree /r/cudgelvtt\nHEAD aaa\nbranch refs/heads/main\n\n"
        "worktree /r/cudgelvtt-x\nHEAD bbb\nbranch refs/heads/feat/x\n\n"
        "worktree /r/cudgelvtt-d\nHEAD ccc\ndetached\n"
    )
    assert land.parse_worktrees(porcelain) == [
        Worktree(Path("/r/cudgelvtt"), "aaa", "main"),
        Worktree(Path("/r/cudgelvtt-x"), "bbb", "feat/x"),
        Worktree(Path("/r/cudgelvtt-d"), "ccc", None),
    ]


def test_prune_selection() -> None:
    worktrees = [
        Worktree(Path("/r/cudgelvtt"), "m", "main"),
        Worktree(Path("/r/cudgelvtt-done"), "d1", "chore/done"),
        Worktree(Path("/r/cudgelvtt-open"), "o1", "feat/open"),
        Worktree(Path("/r/cudgelvtt-fresh"), "m", "feat/fresh"),
        Worktree(Path("/r/cudgelvtt-old"), "d2", None),
        Worktree(Path("/r/cudgelvtt-unmerged"), "u1", None),
        Worktree(Path("/elsewhere/scratch"), "d3", None),
        Worktree(Path("/r/cudgelvtt-deploy/out/build/v1"), "d4", None),
    ]
    selected, skipped = land.prune_candidates(
        worktrees, {"main", "chore/done", "feat/fresh"}, {"d2", "d3", "d4"}, "m"
    )

    assert [w.path.name for w in selected] == ["cudgelvtt-done", "cudgelvtt-old"]
    assert [w.path.name for w, _ in skipped] == ["cudgelvtt-fresh"]


def sh(directory: Path, *command: str) -> str:
    return subprocess.run(command, cwd=directory, capture_output=True, text=True, check=True).stdout.strip()


@pytest.fixture
def repo(tmp_path: Path) -> Path:
    main = tmp_path / "cudgelvtt"
    main.mkdir()
    sh(main, "git", "init", "-q", "-b", "main")
    sh(main, "git", "config", "user.email", "t@example.com")
    sh(main, "git", "config", "user.name", "t")
    (main / "base.txt").write_text("base\n")
    (main / "acceptance.md").write_text("v0\n")
    sh(main, "git", "add", ".")
    sh(main, "git", "commit", "-q", "-m", "base")
    return main


def add_branch(main: Path, name: str, filename: str) -> Path:
    worktree = main.parent / f"cudgelvtt-{name}"
    sh(main, "git", "worktree", "add", "-q", "-b", f"feat/{name}", str(worktree), "main")
    (worktree / filename).write_text(name + "\n")
    sh(worktree, "git", "add", ".")
    sh(worktree, "git", "commit", "-q", "-m", f"feat: {name}")
    return worktree


def test_landing_rebases_gates_fast_forwards_and_cleans_up(repo: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    first = add_branch(repo, "one", "one.txt")
    second = add_branch(repo, "two", "two.txt")
    monkeypatch.setenv("LAND_GATE_CMD", "sh -c 'echo v1 > acceptance.md'")

    land.land(repo, "feat/one", force_gate=False, keep=False, dry_run=False)
    land.land(repo, "feat/two", force_gate=False, keep=False, dry_run=False)

    assert not first.exists() and not second.exists()
    assert sh(repo, "git", "branch", "--list", "feat/*") == ""
    assert (repo / "one.txt").exists() and (repo / "two.txt").exists()
    assert (repo / "acceptance.md").read_text() == "v1\n"
    assert sh(repo, "git", "log", "--format=%s").splitlines()[0] == "doc: regenerate acceptance for feat/two"
    assert sh(repo, "git", "rev-list", "--merges", "--count", "main") == "0"


def test_a_failing_gate_leaves_main_untouched(repo: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    worktree = add_branch(repo, "one", "one.txt")
    monkeypatch.setenv("LAND_GATE_CMD", "false")
    before = sh(repo, "git", "rev-parse", "main")

    with pytest.raises(land.LandError, match="gate failed"):
        land.land(repo, "feat/one", force_gate=True, keep=False, dry_run=False)

    assert sh(repo, "git", "rev-parse", "main") == before and worktree.exists()


def test_a_rebase_conflict_stops_and_leaves_it_for_a_human(repo: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    worktree = add_branch(repo, "one", "clash.txt")
    (repo / "clash.txt").write_text("other\n")
    sh(repo, "git", "add", ".")
    sh(repo, "git", "commit", "-q", "-m", "main moves")
    monkeypatch.setenv("LAND_GATE_CMD", "true")

    with pytest.raises(land.LandError, match="conflict"):
        land.land(repo, "feat/one", force_gate=False, keep=False, dry_run=False)

    assert worktree.exists()


def test_dry_run_changes_nothing(repo: Path, capsys: pytest.CaptureFixture[str]) -> None:
    worktree = add_branch(repo, "one", "one.txt")

    land.land(repo, "feat/one", force_gate=False, keep=False, dry_run=True)

    assert worktree.exists() and not (repo / "one.txt").exists()
    assert "plan for feat/one" in capsys.readouterr().out


def test_dirty_main_overlapping_the_branch_refuses(repo: Path) -> None:
    add_branch(repo, "one", "base.txt")
    (repo / "base.txt").write_text("dirty\n")

    with pytest.raises(land.LandError, match="uncommitted changes to files this branch changes"):
        land.land(repo, "feat/one", force_gate=False, keep=False, dry_run=False)


def test_prune_removes_merged_worktrees_only_with_yes(repo: Path) -> None:
    merged = add_branch(repo, "done", "done.txt")
    open_ = add_branch(repo, "open", "open.txt")
    sh(repo, "git", "merge", "-q", "--ff-only", "feat/done")
    (repo / "later.txt").write_text("later\n")
    sh(repo, "git", "add", ".")
    sh(repo, "git", "commit", "-q", "-m", "later")

    land.prune(repo, act=False)
    assert merged.exists()

    land.prune(repo, act=True)
    assert not merged.exists() and open_.exists()
    assert sh(repo, "git", "branch", "--list", "feat/done") == ""
