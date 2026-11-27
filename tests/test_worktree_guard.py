"""The worktree guard hook: changes happen in a linked worktree on its own branch, never on main.

Not a scenario: this is agent tooling, so no feature file or spec ID covers it.
"""

import importlib.util
import subprocess
from pathlib import Path
from types import ModuleType

import pytest

GUARD_PATH = Path(__file__).parent.parent / "tools" / "worktree_guard.py"


def load_guard() -> ModuleType:
    spec = importlib.util.spec_from_file_location("worktree_guard", GUARD_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


guard = load_guard()


def git(directory: Path, *args: str) -> None:
    subprocess.run(["git", "-C", str(directory), *args], check=True, capture_output=True)


@pytest.fixture
def repo(tmp_path: Path) -> Path:
    primary = tmp_path / "cudgelvtt"
    primary.mkdir()
    git(primary, "init", "-q", "-b", "main")
    git(primary, "config", "user.email", "guard@example.invalid")
    git(primary, "config", "user.name", "guard")
    (primary / ".gitignore").write_text("out/\n")
    (primary / "README.md").write_text("board\n")
    git(primary, "add", ".")
    git(primary, "commit", "-q", "-m", "init")
    git(primary, "worktree", "add", "-q", "-b", "feat/x", str(tmp_path / "cudgelvtt-x"), "main")
    return primary


@pytest.fixture
def feature(repo: Path) -> Path:
    return repo.parent / "cudgelvtt-x"


def edit(path: Path, cwd: Path) -> dict[str, object]:
    return {"tool_name": "Edit", "tool_input": {"file_path": str(path)}, "cwd": str(cwd)}


def bash(command: str, cwd: Path) -> dict[str, object]:
    return {"tool_name": "Bash", "tool_input": {"command": command}, "cwd": str(cwd)}


def test_edit_in_main_checkout_is_blocked(repo: Path) -> None:
    assert guard.blocked(edit(repo / "README.md", repo), repo)


def test_new_file_in_main_checkout_is_blocked(repo: Path) -> None:
    assert guard.blocked(edit(repo / "spec" / "new.md", repo), repo)


def test_ignored_path_in_main_checkout_is_allowed(repo: Path) -> None:
    assert not guard.blocked(edit(repo / "out" / "experiment" / "handover.md", repo), repo)


def test_edit_in_feature_worktree_is_allowed(repo: Path, feature: Path) -> None:
    assert not guard.blocked(edit(feature / "README.md", repo), repo)


def test_relative_edit_resolves_against_cwd(repo: Path, feature: Path) -> None:
    assert not guard.blocked(edit(Path("README.md"), feature), repo)
    assert guard.blocked(edit(Path("README.md"), repo), repo)


def test_linked_worktree_on_main_is_blocked(repo: Path, tmp_path: Path) -> None:
    git(repo, "switch", "-q", "--detach")
    other = tmp_path / "cudgelvtt-main"
    git(repo, "worktree", "add", "-q", str(other), "main")
    assert guard.blocked(edit(other / "README.md", repo), repo)


def test_path_outside_repository_is_allowed(repo: Path, tmp_path: Path) -> None:
    assert not guard.blocked(edit(tmp_path / "plans" / "plan.md", repo), repo)


def test_notebook_edit_in_main_checkout_is_blocked(repo: Path) -> None:
    event = {"tool_name": "NotebookEdit", "tool_input": {"notebook_path": str(repo / "n.ipynb")}, "cwd": str(repo)}
    assert guard.blocked(event, repo)


@pytest.mark.parametrize(
    "command",
    [
        "git commit -m x",
        "git add . && git commit -m x",
        "GIT_EDITOR=true git commit --amend",
        "git cherry-pick abc",
        "git revert HEAD",
        "uv run tools/contract_commit.py --kind spec --message 'doc: x'",
    ],
)
def test_committing_in_main_checkout_is_blocked(repo: Path, command: str) -> None:
    assert guard.blocked(bash(command, repo), repo)


@pytest.mark.parametrize(
    "command",
    [
        "git merge --ff-only feat/x",
        "git pull",
        "git worktree add -b fix/y ../cudgelvtt-y main",
        "git log --oneline -5",
        "make build",
        "echo 'git commit -m x'",
    ],
)
def test_merging_and_reading_in_main_checkout_is_allowed(repo: Path, command: str) -> None:
    assert not guard.blocked(bash(command, repo), repo)


def test_cd_into_feature_worktree_then_commit_is_allowed(repo: Path, feature: Path) -> None:
    assert not guard.blocked(bash(f"cd {feature} && git commit -m x", repo), repo)


def test_cd_into_main_checkout_then_commit_is_blocked(repo: Path, feature: Path) -> None:
    assert guard.blocked(bash(f"cd {repo} && git commit -m x", feature), repo)


def test_git_dash_c_targets_the_named_checkout(repo: Path, feature: Path) -> None:
    assert not guard.blocked(bash(f"git -C {feature} commit -m x", repo), repo)
    assert guard.blocked(bash(f"git -C {repo} commit -m x", feature), repo)


def test_detached_head_is_allowed(repo: Path, feature: Path) -> None:
    git(feature, "switch", "-q", "--detach")
    assert not guard.blocked(bash("git commit -m x", feature), repo)
