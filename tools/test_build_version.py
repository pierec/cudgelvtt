import shutil
import subprocess
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parent / "build_version.sh"


@pytest.fixture
def tree(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """A checkout holding the script and VERSION 1.0.0, not yet under git."""
    empty_config = tmp_path / "gitconfig"
    empty_config.write_text("")
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", str(empty_config))
    monkeypatch.setenv("GIT_CONFIG_NOSYSTEM", "1")
    monkeypatch.setenv("GIT_CEILING_DIRECTORIES", str(tmp_path))

    for role in ("AUTHOR", "COMMITTER"):
        monkeypatch.setenv(f"GIT_{role}_NAME", "Build Test")
        monkeypatch.setenv(f"GIT_{role}_EMAIL", "build@example.com")

    root = tmp_path / "repo"
    (root / "tools").mkdir(parents=True)
    shutil.copy2(SCRIPT, root / "tools" / SCRIPT.name)
    (root / "VERSION").write_text("1.0.0\n")
    return root


@pytest.fixture
def repo(tree: Path) -> Path:
    """The same checkout committed to git, untagged and clean."""
    git(tree, "init", "--quiet")
    commit(tree, "chore: release 1.0.0")
    return tree


def git(root: Path, *args: str) -> str:
    return subprocess.run(["git", *args], cwd=root, check=True, capture_output=True, text=True).stdout.strip()


def commit(root: Path, message: str) -> None:
    git(root, "add", "--all")
    git(root, "commit", "--quiet", "--allow-empty", "--message", message)


def short_head(root: Path) -> str:
    return git(root, "rev-parse", "--short", "HEAD")


def build_version(root: Path) -> str:
    ran = subprocess.run([str(root / "tools" / SCRIPT.name)], cwd=root.parent, check=True, capture_output=True, text=True)
    return ran.stdout.strip()


def test_a_tree_without_version_builds_as_dev(tree: Path) -> None:
    (tree / "VERSION").unlink()

    assert build_version(tree) == "dev"


def test_a_tree_without_git_builds_as_the_version(tree: Path) -> None:
    assert build_version(tree) == "1.0.0"


def test_a_clean_tree_at_its_release_tag_builds_as_the_version(repo: Path) -> None:
    git(repo, "tag", "--annotate", "--message", "cudgelvtt 1.0.0", "v1.0.0")

    assert build_version(repo) == "1.0.0"


def test_a_lightweight_release_tag_counts_too(repo: Path) -> None:
    git(repo, "tag", "v1.0.0")

    assert build_version(repo) == "1.0.0"


def test_a_clean_untagged_tree_adds_the_commit(repo: Path) -> None:
    assert build_version(repo) == f"1.0.0+{short_head(repo)}"


def test_a_tag_for_another_version_does_not_count(repo: Path) -> None:
    git(repo, "tag", "v0.9.0")

    assert build_version(repo) == f"1.0.0+{short_head(repo)}"


def test_a_release_tag_on_an_older_commit_does_not_count(repo: Path) -> None:
    git(repo, "tag", "v1.0.0")
    commit(repo, "feat: more")

    assert build_version(repo) == f"1.0.0+{short_head(repo)}"


def test_an_uncommitted_change_marks_the_build_dirty(repo: Path) -> None:
    (repo / "VERSION").write_text("1.0.0\n\n")

    assert build_version(repo) == f"1.0.0+{short_head(repo)}.dirty"


def test_an_untracked_file_marks_the_build_dirty(repo: Path) -> None:
    (repo / "stray.txt").write_text("unsaved")

    assert build_version(repo) == f"1.0.0+{short_head(repo)}.dirty"


def test_a_dirty_tree_at_its_release_tag_adds_the_commit(repo: Path) -> None:
    git(repo, "tag", "v1.0.0")
    (repo / "stray.txt").write_text("unsaved")

    assert build_version(repo) == f"1.0.0+{short_head(repo)}.dirty"
