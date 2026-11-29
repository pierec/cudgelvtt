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


@pytest.mark.parametrize("contains_main, tip, recorded, forced, gated", [
    (True, "t1", "t1", False, False),
    (True, "t1", "t1", True, True),
    (False, "t1", "t1", False, True),
    (True, "t1", None, False, True),
    (True, "t2", "t1", False, True),
])
def test_gate_is_skipped_only_for_a_recorded_pass_on_this_tree(contains_main: bool, tip: str, recorded: str | None, forced: bool, gated: bool) -> None:
    assert (land.gate_reason(contains_main, tip, recorded, forced) is not None) is gated


def test_a_rebase_in_progress_is_named() -> None:
    reasons = land.refusals(state(branch_worktree=None, rebase_in_progress=True, rebase_path=Path("/w/x")))

    assert any("rebase is in progress in /w/x" in reason for reason in reasons)
    assert not any("not checked out" in reason for reason in reasons)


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
    (main / ".gitignore").write_text("out/\n")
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
    monkeypatch.setenv("LAND_TEST_HOOKS", "1")
    monkeypatch.setenv("LAND_TEST_GATE_CMD", "sh -c 'echo v1 > acceptance.md'")

    land.land(repo, "feat/one", force_gate=False, keep=False, dry_run=False)
    land.land(repo, "feat/two", force_gate=False, keep=False, dry_run=False)

    assert not first.exists() and not second.exists()
    assert sh(repo, "git", "branch", "--list", "feat/*") == ""
    assert (repo / "one.txt").exists() and (repo / "two.txt").exists()
    assert (repo / "acceptance.md").read_text() == "v1\n"
    assert "doc: regenerate acceptance for feat/one" in sh(repo, "git", "log", "--format=%s").splitlines()
    assert sh(repo, "git", "rev-list", "--merges", "--count", "main") == "0"


RECORDING_GATE = (
    "sh -c 'echo v1 > acceptance.md; d=$(mktemp -d); export GIT_INDEX_FILE=$d/i; "
    "git read-tree HEAD; git add -A; mkdir -p out; (git write-tree; echo suite-tree) > out/gate-final-tree'"
)


@pytest.mark.parametrize("record, tree", [
    ("abc\n", "abc"),
    ("abc\nsuite\n", "abc"),
    ("", None),
    (None, None),
])
def test_the_recorded_tree_is_the_record_first_line(tmp_path: Path, record: str | None, tree: str | None) -> None:
    if record is not None:
        (tmp_path / "out").mkdir()
        (tmp_path / land.FINAL_RECORD).write_text(record)

    assert land.recorded_tree(tmp_path) == tree


def test_a_recorded_pass_on_the_tip_skips_the_gate(repo: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    worktree = add_branch(repo, "one", "one.txt")
    monkeypatch.setenv("LAND_TEST_HOOKS", "1")
    monkeypatch.setenv("LAND_TEST_GATE_CMD", RECORDING_GATE)
    land.land(repo, "feat/one", force_gate=True, keep=True, dry_run=False)
    assert land.recorded_tree(worktree) == sh(worktree, "git", "rev-parse", "HEAD^{tree}")

    monkeypatch.setenv("LAND_TEST_GATE_CMD", "false")
    land.land(repo, "feat/one", force_gate=False, keep=False, dry_run=False)

    assert not worktree.exists()


def test_a_failed_gate_run_is_gated_again_on_the_next_land(repo: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    add_branch(repo, "one", "one.txt")
    monkeypatch.setenv("LAND_TEST_HOOKS", "1")
    monkeypatch.setenv("LAND_TEST_GATE_CMD", "false")

    for _ in range(2):
        with pytest.raises(land.LandError, match="gate failed"):
            land.land(repo, "feat/one", force_gate=False, keep=False, dry_run=False)


def test_a_hand_resolved_rebase_is_gated(repo: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    worktree = add_branch(repo, "one", "clash.txt")
    (repo / "clash.txt").write_text("other\n")
    sh(repo, "git", "add", ".")
    sh(repo, "git", "commit", "-q", "-m", "main moves")
    monkeypatch.setenv("LAND_TEST_HOOKS", "1")
    monkeypatch.setenv("LAND_TEST_GATE_CMD", "false")
    with pytest.raises(land.LandError, match="conflict"):
        land.land(repo, "feat/one", force_gate=False, keep=False, dry_run=False)

    (worktree / "clash.txt").write_text("resolved\n")
    sh(worktree, "git", "add", ".")
    subprocess.run(["git", "-c", "core.editor=true", "rebase", "--continue"], cwd=worktree, check=True, capture_output=True)

    with pytest.raises(land.LandError, match="gate failed"):
        land.land(repo, "feat/one", force_gate=False, keep=False, dry_run=False)


def test_a_failing_gate_leaves_main_untouched(repo: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    worktree = add_branch(repo, "one", "one.txt")
    monkeypatch.setenv("LAND_TEST_HOOKS", "1")
    monkeypatch.setenv("LAND_TEST_GATE_CMD", "false")
    before = sh(repo, "git", "rev-parse", "main")

    with pytest.raises(land.LandError, match="gate failed"):
        land.land(repo, "feat/one", force_gate=True, keep=False, dry_run=False)

    assert sh(repo, "git", "rev-parse", "main") == before and worktree.exists()


def test_a_rebase_conflict_stops_and_leaves_it_for_a_human(repo: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    worktree = add_branch(repo, "one", "clash.txt")
    (repo / "clash.txt").write_text("other\n")
    sh(repo, "git", "add", ".")
    sh(repo, "git", "commit", "-q", "-m", "main moves")
    monkeypatch.setenv("LAND_TEST_HOOKS", "1")
    monkeypatch.setenv("LAND_TEST_GATE_CMD", "true")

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


def test_a_failed_cleanup_says_the_branch_landed(repo: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    worktree = add_branch(repo, "one", "one.txt")
    (worktree / "x").mkdir()
    monkeypatch.setenv("LAND_TEST_HOOKS", "1")
    monkeypatch.setenv("LAND_TEST_GATE_CMD", RECORDING_GATE)
    monkeypatch.setattr(land, "remove_worktree", lambda *_: (_ for _ in ()).throw(land.LandError("boom")))

    with pytest.raises(land.LandError, match="landed on main, but cleanup failed"):
        land.land(repo, "feat/one", force_gate=False, keep=False, dry_run=False)

    assert (repo / "one.txt").exists()


def test_only_a_rebase_of_this_branch_counts_as_in_progress(repo: Path) -> None:
    mine = add_branch(repo, "one", "clash.txt")
    other = add_branch(repo, "two", "clash.txt")
    (repo / "clash.txt").write_text("main\n")
    sh(repo, "git", "add", ".")
    sh(repo, "git", "commit", "-q", "-m", "main moves")
    subprocess.run(["git", "rebase", "main"], cwd=other, capture_output=True, check=False)

    assert land.rebase_stopped_in(land.list_worktrees(repo), "feat/two") == other
    assert land.rebase_stopped_in(land.list_worktrees(repo), "feat/one") is None
    assert mine.exists()
